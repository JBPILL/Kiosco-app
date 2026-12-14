import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Button } from '../ui/Button'
import { Modal } from '../ui/Modal'
import { TicketReceiptModal, type TicketData } from './TicketReceiptModal'
import { notasCreditoFiscalProduccionActivas } from '../../lib/pilotExpansion'
import { leerFichaFiscalProduccionDueno } from '../../lib/fiscalProductionProfileClient'
import {
  buildCanonicalFromProductionCreditNote,
  buildCanonicalFromProductionInvoice,
  canonicalDocumentToTicketData,
  esComprobanteProduccionAutorizadoConCae,
} from '../../lib/fiscalProductionRepresentation'
import { imprimirTicketEscPosDirecto, isWebSerialSupported } from '../../lib/escposPrinter'
import { getAnchoTicketGuardado } from '../../lib/ticketPreferences'
import { useAuthStore } from '../../stores/authStore'
import { useCajaStore } from '../../stores/cajaStore'
import {
  createFiscalProductionClient,
  type AplicarNotaCreditoProduccionInput,
  type EmitirFacturaProduccionInput,
  type FiscalProductionClient,
  type FiscalProductionCreditNoteState,
  type FiscalProductionFacturaState,
  type FiscalProductionSaleState,
  type FiscalProductionScope,
} from '../../lib/fiscalProductionClient'
import {
  formatCentavosArs,
  parseExactArsToCentavos,
  resolveConsumidorFinalThresholdCentavos,
  validateConsumidorFinalIdentification,
} from '../../../supabase/functions/_shared/fiscalConsumerThreshold'
import toast from 'react-hot-toast'

interface FiscalProductionDocumentPanelProps {
  onClose: () => void
  scope: FiscalProductionScope
  productionClient?: FiscalProductionClient
  onCommercialRecorded?: () => void
}

function hoyYyyyMmDd(): string {
  const now = new Date()
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  return `${y}${m}${d}`
}

function nombreComprobante(tipo: number): string {
  if (tipo === 1) return 'Factura A'
  if (tipo === 6) return 'Factura B'
  if (tipo === 11) return 'Factura C'
  if (tipo === 3) return 'Nota de Crédito A'
  if (tipo === 8) return 'Nota de Crédito B'
  if (tipo === 13) return 'Nota de Crédito C'
  return `Comprobante ${tipo}`
}

function calcularDesglosePorDefecto(
  totalStr: string,
  tipoComprobante: 1 | 6 | 11,
): Pick<EmitirFacturaProduccionInput, 'importes' | 'iva'> {
  if (tipoComprobante === 11) {
    return {
      importes: {
        neto: totalStr,
        iva: '0.00',
        noGravado: '0.00',
        exento: '0.00',
        tributos: '0.00',
      },
      iva: [],
    }
  }
  // Para Responsable Inscripto (A/B) desglose estándar 21% exacto al centavo
  const totalCents = parseExactArsToCentavos(totalStr)
  const netoCents = (totalCents * 100n + 60n) / 121n
  const ivaCents = totalCents - netoCents
  const fmt = (c: bigint) => `${(c / 100n).toString()}.${(c % 100n).toString().padStart(2, '0')}`
  const neto = fmt(netoCents)
  const iva = fmt(ivaCents)
  return {
    importes: {
      neto,
      iva,
      noGravado: '0.00',
      exento: '0.00',
      tributos: '0.00',
    },
    iva: [{ id: 5, base: neto, importe: iva }],
  }
}

function traducirErrorProduccion(err: unknown, umbralTexto: string): string {
  const msg = err instanceof Error ? err.message : String(err)
  if (msg.includes('FISCAL_CONSUMIDOR_FINAL_REQUIERE_IDENTIFICACION')) {
    return `Para Consumidor Final desde ${umbralTexto} es obligatorio identificar al receptor con DNI (96) o CUIT válido (80).`
  }
  if (msg.includes('FISCAL_CUIT_RECEPTOR_INVALIDO')) {
    return 'El CUIT del receptor no es válido según el algoritmo Módulo 11 de ARCA.'
  }
  if (msg.includes('FISCAL_DNI_RECEPTOR_INVALIDO')) {
    return 'El DNI del receptor debe tener 7 u 8 dígitos numéricos válidos sin ceros iniciales.'
  }
  if (msg.includes('FISCAL_ENVASES_REQUIERE_CRITERIO_CONFIRMADO')) {
    return 'Esta venta incluye recepción de envases retornables y permanece bloqueada hasta definición contable.'
  }
  if (msg.includes('FISCAL_VENTA_CON_DEVOLUCION_COMERCIAL')) {
    return 'Esta venta ya registra una devolución comercial y no puede facturarse por su importe original completo.'
  }
  if (msg.includes('FISCAL_PROD_NC_REQUIERE_CAJA_ABIERTA')) {
    return 'Abrí una sesión de caja en este comercio antes de aplicar la Nota de Crédito en caja y stock.'
  }
  if (msg.includes('FISCAL_PROD_NC_PARCIAL_NO_ADMITE_REINGRESO_AUTOMATICO')) {
    return 'Las Notas de Crédito parciales no admiten reingreso automático de stock; desmarcá el reingreso o ajustá el inventario manualmente.'
  }
  if (msg.includes('FISCAL_PROD_NC_NO_AUTORIZADA_PARA_APLICAR')) {
    return 'Solo se puede aplicar comercialmente una Nota de Crédito autorizada con CAE confirmado.'
  }
  if (msg.includes('EMISOR_FISCAL_NO_HABILITADO') || msg.includes('FISCAL_PROD_EMISOR_NO_HABILITADO')) {
    return 'La ficha fiscal del comercio no está habilitada por SuperAdmin o falta vincular el certificado SaaS delegado.'
  }
  if (msg.includes('EMISION_PRODUCCION_NO_HABILITADA')) {
    return 'El backend de emisión ARCA Producción aún está desactivado por gate operativo.'
  }
  if (msg.includes('CONCILIACION_PRODUCCION_NO_HABILITADA')) {
    return 'La conciliación ARCA Producción está desactivada por gate operativo.'
  }
  if (msg.includes('NOTAS_CREDITO_PRODUCCION_NO_HABILITADAS')) {
    return 'La emisión de Notas de Crédito en Producción está desactivada por gate operativo.'
  }
  if (msg.includes('FISCAL_PDF_FUENTE_NO_COMPATIBLE')) {
    return 'Alguno de los textos del comprobante contiene caracteres fuera del repertorio soportado por el PDF fiscal.'
  }
  if (msg.includes('FISCAL_CBTE_ASOC_REQUERIDO')) {
    return 'No se puede representar la Nota de Crédito porque falta el comprobante asociado obligatorio (CbteAsoc).'
  }
  return 'No se pudo confirmar la operación con ARCA. Conservá la venta y revisá el estado del comprobante.'
}

export function FiscalProductionDocumentPanel({
  onClose,
  scope,
  productionClient: providedClient,
  onCommercialRecorded,
}: FiscalProductionDocumentPanelProps) {
  const [state, setState] = useState<FiscalProductionSaleState | null>(null)
  const [cargando, setCargando] = useState(true)
  const [procesando, setProcesando] = useState(false)
  const [exportandoPdf, setExportandoPdf] = useState(false)
  const [imprimiendoEscPos, setImprimiendoEscPos] = useState(false)
  const [ticketTermicoActivo, setTicketTermicoActivo] = useState<TicketData | null>(null)
  const [error, setError] = useState('')
  const inFlightRef = useRef(false)

  // Selector de receptor
  const [condicionReceptor, setCondicionReceptor] = useState<number>(5)
  const [docTipo, setDocTipo] = useState<80 | 96 | 99>(99)
  const [docNro, setDocNro] = useState<string>('0')
  const [motivoNc, setMotivoNc] = useState<string>('Anulación / devolución fiscal')
  const [reingresaStockNc, setReingresaStockNc] = useState<boolean>(true)
  const [motivoAplicacionNc, setMotivoAplicacionNc] = useState<NonNullable<AplicarNotaCreditoProduccionInput['motivo']>>('OTRO')
  const usuarioRol = useAuthStore((s) => s.usuario?.rol)
  const sesionCajaActiva = useCajaStore((s) => s.sesionActiva)

  const client = useMemo(() => {
    if (providedClient) return providedClient
    try {
      return createFiscalProductionClient(scope)
    } catch {
      return null
    }
  }, [providedClient, scope])

  const umbralInfo = useMemo(() => {
    try {
      const centavos = resolveConsumidorFinalThresholdCentavos(
        import.meta.env.VITE_KIOSKO_ARCA_CF_UMBRAL_ARS,
      )
      return { valido: true, centavos, texto: formatCentavosArs(centavos) }
    } catch {
      return { valido: false, centavos: 0n, texto: '$10.000.000' }
    }
  }, [])

  const cargarEstado = useCallback(async () => {
    if (!client) {
      setError('El cliente fiscal de ARCA Producción no está habilitado para este entorno.')
      setCargando(false)
      return
    }
    setCargando(true)
    setError('')
    try {
      const [ventaState, fichaDueno] = await Promise.all([
        client.consultarEstadoVenta(),
        leerFichaFiscalProduccionDueno().catch(() => null),
      ])
      const merged: FiscalProductionSaleState = fichaDueno?.disponible && fichaDueno.ficha
        ? {
            ...ventaState,
            emisor: {
              existe: fichaDueno.ficha.existe,
              habilitado: fichaDueno.ficha.habilitado,
              cuit_emisor: fichaDueno.ficha.cuit_emisor,
              punto_venta: fichaDueno.ficha.punto_venta,
              razon_social: fichaDueno.ficha.razon_social,
              domicilio_comercial: fichaDueno.ficha.domicilio_comercial,
              condicion_iva: fichaDueno.ficha.condicion_iva,
              ingresos_brutos: fichaDueno.ficha.ingresos_brutos,
              inicio_actividades: fichaDueno.ficha.inicio_actividades,
              certificado_delegado_vinculado: fichaDueno.ficha.certificado_delegado_vinculado,
            },
          }
        : ventaState
      setState(merged)
    } catch (err) {
      setError(traducirErrorProduccion(err, umbralInfo.texto))
    } finally {
      setCargando(false)
    }
  }, [client, umbralInfo.texto])

  useEffect(() => {
    let activo = true
    if (!client) {
      Promise.resolve().then(() => {
        if (!activo) return
        setError('El cliente fiscal de ARCA Producción no está habilitado para este entorno.')
        setCargando(false)
      })
      return () => {
        activo = false
      }
    }
    Promise.all([
      client.consultarEstadoVenta(),
      leerFichaFiscalProduccionDueno().catch(() => null),
    ])
      .then(([ventaState, fichaDueno]) => {
        if (!activo) return
        const merged: FiscalProductionSaleState = fichaDueno?.disponible && fichaDueno.ficha
          ? {
              ...ventaState,
              emisor: {
                existe: fichaDueno.ficha.existe,
                habilitado: fichaDueno.ficha.habilitado,
                cuit_emisor: fichaDueno.ficha.cuit_emisor,
                punto_venta: fichaDueno.ficha.punto_venta,
                razon_social: fichaDueno.ficha.razon_social,
                domicilio_comercial: fichaDueno.ficha.domicilio_comercial,
                condicion_iva: fichaDueno.ficha.condicion_iva,
                ingresos_brutos: fichaDueno.ficha.ingresos_brutos,
                inicio_actividades: fichaDueno.ficha.inicio_actividades,
                certificado_delegado_vinculado: fichaDueno.ficha.certificado_delegado_vinculado,
              },
            }
          : ventaState
        setState(merged)
        setError('')
      })
      .catch((err) => {
        if (!activo) return
        setError(traducirErrorProduccion(err, umbralInfo.texto))
      })
      .finally(() => {
        if (activo) setCargando(false)
      })
    return () => {
      activo = false
    }
  }, [client, umbralInfo.texto])

  const tipoComprobanteSugerido: 1 | 6 | 11 = useMemo(() => {
    if (state?.emisor.condicion_iva === 'RESPONSABLE_INSCRIPTO') {
      return condicionReceptor === 1 ? 1 : 6
    }
    return 11
  }, [state?.emisor.condicion_iva, condicionReceptor])

  const validacionReceptorVivo = useMemo(() => {
    if (!state) return null
    if (!umbralInfo.valido) {
      return 'La configuración de umbral de Consumidor Final es inválida (fail-closed).'
    }
    if (tipoComprobanteSugerido === 1 && docTipo !== 80) {
      return 'Factura A requiere identificar al receptor con CUIT válido (DocTipo 80).'
    }
    try {
      validateConsumidorFinalIdentification({
        condicionIvaReceptor: condicionReceptor,
        tipoDocumento: docTipo,
        numeroDocumento: docTipo === 99 ? '0' : docNro.replace(/\D/g, ''),
        importeTotalCentavos: state.total_venta,
        rawThresholdArs: import.meta.env.VITE_KIOSKO_ARCA_CF_UMBRAL_ARS,
      })
      return null
    } catch (err) {
      return traducirErrorProduccion(err, umbralInfo.texto)
    }
  }, [state, umbralInfo, tipoComprobanteSugerido, condicionReceptor, docTipo, docNro])

  const handleEmitirFactura = async () => {
    if (!client || !state || inFlightRef.current || procesando) return
    if (validacionReceptorVivo) {
      setError(validacionReceptorVivo)
      return
    }
    inFlightRef.current = true
    setProcesando(true)
    setError('')
    try {
      const desglose = calcularDesglosePorDefecto(state.total_venta, tipoComprobanteSugerido)
      await client.emitirFactura(
        {
          tipoComprobante: tipoComprobanteSugerido,
          concepto: 1,
          tipoDocumento: docTipo,
          numeroDocumento: docTipo === 99 ? '0' : docNro.replace(/\D/g, ''),
          condicionIvaReceptor: condicionReceptor,
          fecha: hoyYyyyMmDd(),
          importes: desglose.importes,
          iva: desglose.iva,
          tributos: [],
        },
        state.total_venta,
      )
      await cargarEstado()
      onCommercialRecorded?.()
    } catch (err) {
      setError(traducirErrorProduccion(err, umbralInfo.texto))
      await cargarEstado().catch(() => {})
    } finally {
      inFlightRef.current = false
      setProcesando(false)
    }
  }

  const handleConciliarFactura = async (operacionId: string) => {
    if (!client || inFlightRef.current || procesando) return
    inFlightRef.current = true
    setProcesando(true)
    setError('')
    try {
      await client.conciliarFactura(operacionId)
      await cargarEstado()
      onCommercialRecorded?.()
    } catch (err) {
      setError(traducirErrorProduccion(err, umbralInfo.texto))
    } finally {
      inFlightRef.current = false
      setProcesando(false)
    }
  }

  const handleEmitirNc = async (operacionOrigenId: string) => {
    if (!client || inFlightRef.current || procesando) return
    inFlightRef.current = true
    setProcesando(true)
    setError('')
    try {
      await client.emitirNotaCredito({
        operacionOrigenId,
        fecha: hoyYyyyMmDd(),
        motivo: motivoNc.trim() || 'Anulación / devolución fiscal',
      })
      await cargarEstado()
      onCommercialRecorded?.()
    } catch (err) {
      setError(traducirErrorProduccion(err, umbralInfo.texto))
      await cargarEstado().catch(() => {})
    } finally {
      inFlightRef.current = false
      setProcesando(false)
    }
  }

  const handleConciliarNc = async (solicitudId: string) => {
    if (!client || inFlightRef.current || procesando) return
    inFlightRef.current = true
    setProcesando(true)
    setError('')
    try {
      await client.conciliarNotaCredito(solicitudId)
      await cargarEstado()
      onCommercialRecorded?.()
    } catch (err) {
      setError(traducirErrorProduccion(err, umbralInfo.texto))
    } finally {
      inFlightRef.current = false
      setProcesando(false)
    }
  }

  const handleAplicarNc = async (solicitudId: string) => {
    if (!client?.aplicarNotaCredito || inFlightRef.current || procesando) return
    inFlightRef.current = true
    setProcesando(true)
    setError('')
    try {
      const sesionId =
        sesionCajaActiva && sesionCajaActiva.kiosco_id === scope.kioskId
          ? sesionCajaActiva.id
          : null
      await client.aplicarNotaCredito({
        solicitudId,
        sesionCajaId: sesionId,
        reingresaStock: reingresaStockNc,
        motivo: motivoAplicacionNc,
        notas: motivoNc.trim() || null,
      })
      toast.success('Nota de Crédito aplicada en caja y stock.')
      await cargarEstado()
      onCommercialRecorded?.()
    } catch (err) {
      setError(traducirErrorProduccion(err, umbralInfo.texto))
      await cargarEstado().catch(() => {})
    } finally {
      inFlightRef.current = false
      setProcesando(false)
    }
  }

  const ejecutarPdfA4 = async (
    target: { clase: 'FACTURA'; factura: FiscalProductionFacturaState } | { clase: 'NC'; nc: FiscalProductionCreditNoteState },
    modoSalida: 'DESCARGAR' | 'IMPRIMIR',
  ) => {
    if (!state || exportandoPdf) return
    setExportandoPdf(true)
    setError('')
    try {
      const canonical = target.clase === 'FACTURA'
        ? buildCanonicalFromProductionInvoice(state, target.factura)
        : buildCanonicalFromProductionCreditNote(state, target.nc)
      const { createCanonicalFiscalPdf } = await import('../../lib/fiscalRepresentationPdf')
      const pdf = await createCanonicalFiscalPdf(canonical)
      if (modoSalida === 'DESCARGAR') {
        pdf.doc.save(pdf.fileName)
        toast.success(`PDF A4 descargado (${pdf.fileName})`)
      } else {
        const blob = pdf.doc.output('blob')
        const blobUrl = URL.createObjectURL(blob)
        const win = window.open(blobUrl, '_blank', 'noopener')
        if (!win) {
          pdf.doc.save(pdf.fileName)
          toast.success(`Ventana emergente bloqueada: se descargó ${pdf.fileName}`)
          URL.revokeObjectURL(blobUrl)
        } else {
          setTimeout(() => URL.revokeObjectURL(blobUrl), 60000)
        }
      }
    } catch (err) {
      setError(traducirErrorProduccion(err, umbralInfo.texto))
    } finally {
      setExportandoPdf(false)
    }
  }

  const abrirTicketTermico = (
    target: { clase: 'FACTURA'; factura: FiscalProductionFacturaState } | { clase: 'NC'; nc: FiscalProductionCreditNoteState },
  ) => {
    if (!state) return
    setError('')
    try {
      const canonical = target.clase === 'FACTURA'
        ? buildCanonicalFromProductionInvoice(state, target.factura)
        : buildCanonicalFromProductionCreditNote(state, target.nc)
      setTicketTermicoActivo(canonicalDocumentToTicketData(canonical, state))
    } catch (err) {
      setError(traducirErrorProduccion(err, umbralInfo.texto))
    }
  }

  const ejecutarImpresionEscPos = async (
    target: { clase: 'FACTURA'; factura: FiscalProductionFacturaState } | { clase: 'NC'; nc: FiscalProductionCreditNoteState },
  ) => {
    if (!state || imprimiendoEscPos) return
    setImprimiendoEscPos(true)
    setError('')
    try {
      const canonical = target.clase === 'FACTURA'
        ? buildCanonicalFromProductionInvoice(state, target.factura)
        : buildCanonicalFromProductionCreditNote(state, target.nc)
      const ticketData = canonicalDocumentToTicketData(canonical, state)
      const res = await imprimirTicketEscPosDirecto(ticketData, getAnchoTicketGuardado())
      if (res.ok) {
        toast.success(res.mensaje)
      } else {
        toast.error(res.mensaje)
      }
    } catch (err) {
      setError(traducirErrorProduccion(err, umbralInfo.texto))
    } finally {
      setImprimiendoEscPos(false)
    }
  }

  const factura = state?.factura ?? null
  const facturaListaParaImprimir = esComprobanteProduccionAutorizadoConCae(factura)
  const ncActivasFlag = notasCreditoFiscalProduccionActivas()
  const ncEnCursoOAutorizada = state?.notas_credito.find((n) =>
    ['ENVIO_INCIERTO', 'AUTORIZADA', 'RESERVADA'].includes(n.estado),
  )
  const ncListaParaImprimir = esComprobanteProduccionAutorizadoConCae(ncEnCursoOAutorizada)
  const serialDisponible = isWebSerialSupported()
  const tieneDevolucionComercial = Boolean(state?.tiene_devolucion_comercial)
  const esDuenoEfectivo = (state?.actor_rol ?? usuarioRol) === 'DUEÑO'

  return (
    <>
      <Modal
        isOpen
        onClose={onClose}
        title="Facturación Electrónica ARCA · Producción"
        size="xl"
        footer={
          <Button variant="secondary" onClick={onClose} disabled={procesando}>
            Cerrar
          </Button>
        }
      >
        <div className="space-y-4 text-sm">
          {cargando && <p role="status">Consultando ficha fiscal y estado de la venta…</p>}

          {error && (
            <div
              role="alert"
              className="p-3.5 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800/60 text-xs text-red-800 dark:text-red-200 font-medium"
            >
              {error}
            </div>
          )}

          {!cargando && state && (
            <>
              {/* Resumen de Ficha Persistente del Emisor */}
              <div className="p-3.5 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50/70 dark:bg-gray-900/40 grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                <div>
                  <span className="text-gray-500 dark:text-gray-400 block">Emisor (Ficha Persistente)</span>
                  <strong className="text-gray-900 dark:text-white">
                    {state.emisor.razon_social || 'Sin razón social'}
                  </strong>
                  <span className="block text-[11px] text-gray-500">
                    CUIT: {state.emisor.cuit_emisor || '—'} · PV: {state.emisor.punto_venta ?? '—'}
                  </span>
                </div>
                <div>
                  <span className="text-gray-500 dark:text-gray-400 block">Condición IVA Emisor</span>
                  <strong className="text-gray-900 dark:text-white">
                    {state.emisor.condicion_iva || 'No configurada'}
                  </strong>
                </div>
                <div>
                  <span className="text-gray-500 dark:text-gray-400 block">Total Venta Comercial</span>
                  <strong className="text-base text-indigo-700 dark:text-indigo-300">
                    ${state.total_venta}
                  </strong>
                </div>
              </div>

              {/* Avisos de bloqueo fail-closed */}
              {!state.emisor.habilitado && (
                <div
                  role="alert"
                  className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 text-xs text-amber-900 dark:text-amber-200"
                >
                  <strong>Ficha fiscal no habilitada:</strong> Tu comercio aún no está habilitado por SuperAdmin o falta vincular el certificado SaaS delegado (<code className="font-mono">wsfe</code>). Completá tus datos en Configuración y solicitá la activación.
                </div>
              )}

              {state.incluye_recepcion_envases && (
                <div
                  role="alert"
                  className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 text-xs text-amber-900 dark:text-amber-200"
                >
                  <strong>Venta con envases retornables bloqueada:</strong> Esta venta incluye recepción de envases retornables y no puede facturarse electrónicamente hasta confirmación del criterio contable. La venta comercial permanece intacta.
                </div>
              )}

              {tieneDevolucionComercial && (!factura || factura.estado === 'RECHAZO_CORREGIDO') && (
                <div
                  role="alert"
                  className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 text-xs text-amber-900 dark:text-amber-200"
                >
                  <strong>Venta con devolución comercial previa bloqueada:</strong> Este ticket ya registra una devolución comercial en efectivo y no puede facturarse por su importe original completo.
                </div>
              )}

              {/* Estado ENVIO_INCIERTO de Factura -> Botón explícito Conciliar con ARCA (FECompConsultar); acciones PDF/ticket bloqueadas */}
              {factura && factura.estado === 'ENVIO_INCIERTO' && (
                <section
                  aria-label="Conciliación de envío incierto"
                  className="p-4 rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-50/70 dark:bg-amber-950/30 space-y-3"
                >
                  <h3 className="font-bold text-amber-900 dark:text-amber-200">
                    Comprobante en estado ENVIO_INCIERTO ({nombreComprobante(factura.tipo_comprobante)} #{factura.numero})
                  </h3>
                  <p className="text-xs text-amber-800 dark:text-amber-300">
                    La intención de envío quedó registrada antes de la llamada de red, pero la respuesta de ARCA no se confirmó. <strong>La reemisión y la impresión fiscal están bloqueadas</strong> hasta confirmar el CAE con <code className="font-mono">FECompConsultar</code>.
                  </p>
                  <Button
                    type="button"
                    variant="primary"
                    loading={procesando}
                    disabled={procesando}
                    onClick={() => void handleConciliarFactura(factura.operacion_id)}
                  >
                    Conciliar con ARCA (FECompConsultar)
                  </Button>
                </section>
              )}

              {/* Factura AUTORIZADA + Acciones PDF A4 / Ticket Térmico / ESC-POS + Nota de Crédito */}
              {factura && factura.estado === 'AUTORIZADA' && (
                <section
                  aria-label="Comprobante fiscal autorizado"
                  className="p-4 rounded-xl border border-emerald-200 dark:border-emerald-800/60 bg-emerald-50/60 dark:bg-emerald-950/25 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-bold text-emerald-900 dark:text-emerald-200">
                      {nombreComprobante(factura.tipo_comprobante)} Autorizada — PV {String(factura.punto_venta).padStart(5, '0')} #{String(factura.numero).padStart(8, '0')}
                    </h3>
                    <span className="px-2.5 py-0.5 rounded-full bg-emerald-600 text-white text-xs font-bold">
                      CAE: {factura.cae}
                    </span>
                  </div>
                  <p className="text-xs text-emerald-800 dark:text-emerald-300">
                    Vencimiento CAE: <strong>{factura.cae_vencimiento}</strong>
                  </p>

                  {facturaListaParaImprimir && (
                    <div
                      aria-label="Acciones de representación de factura"
                      className="flex flex-wrap items-center gap-2 pt-1"
                    >
                      <Button
                        type="button"
                        size="sm"
                        variant="primary"
                        loading={exportandoPdf}
                        disabled={exportandoPdf || procesando}
                        onClick={() => void ejecutarPdfA4({ clase: 'FACTURA', factura }, 'DESCARGAR')}
                      >
                        Descargar PDF A4
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        disabled={exportandoPdf || procesando}
                        onClick={() => void ejecutarPdfA4({ clase: 'FACTURA', factura }, 'IMPRIMIR')}
                      >
                        Imprimir PDF A4
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        disabled={procesando}
                        onClick={() => abrirTicketTermico({ clase: 'FACTURA', factura })}
                      >
                        Ticket Térmico (58mm / 80mm)
                      </Button>
                      {serialDisponible && (
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          loading={imprimiendoEscPos}
                          disabled={imprimiendoEscPos || procesando}
                          onClick={() => void ejecutarImpresionEscPos({ clase: 'FACTURA', factura })}
                        >
                          Imprimir ESC/POS
                        </Button>
                      )}
                    </div>
                  )}

                  {ncActivasFlag && (
                    <div className="pt-3 border-t border-emerald-200 dark:border-emerald-800/60 space-y-3">
                      <h4 className="text-xs font-bold uppercase tracking-wider text-gray-800 dark:text-gray-200">
                        Nota de Crédito Asociada (CbteAsoc inmutable)
                      </h4>

                      {!ncEnCursoOAutorizada && (
                        <div className="space-y-2.5">
                          <label className="block text-xs font-medium text-gray-700 dark:text-gray-300">
                            Motivo de Nota de Crédito
                            <input
                              type="text"
                              value={motivoNc}
                              onChange={(e) => setMotivoNc(e.target.value)}
                              disabled={procesando}
                              className="mt-1 w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-xs"
                            />
                          </label>
                          <Button
                            type="button"
                            variant="secondary"
                            loading={procesando}
                            disabled={procesando}
                            onClick={() => void handleEmitirNc(factura.operacion_id)}
                          >
                            Emitir Nota de Crédito ({factura.tipo_comprobante === 1 ? 'NC A' : factura.tipo_comprobante === 6 ? 'NC B' : 'NC C'})
                          </Button>
                        </div>
                      )}

                      {ncEnCursoOAutorizada && ncEnCursoOAutorizada.estado === 'ENVIO_INCIERTO' && (
                        <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 space-y-2">
                          <p className="text-xs text-amber-900 dark:text-amber-200">
                            Nota de Crédito #{ncEnCursoOAutorizada.numero} en estado <strong>ENVIO_INCIERTO</strong>. Reemisión e impresión bloqueadas hasta conciliar.
                          </p>
                          <Button
                            type="button"
                            variant="primary"
                            loading={procesando}
                            disabled={procesando}
                            onClick={() => void handleConciliarNc(ncEnCursoOAutorizada.solicitud_id)}
                          >
                            Conciliar Nota de Crédito (FECompConsultar)
                          </Button>
                        </div>
                      )}

                      {ncEnCursoOAutorizada && ncEnCursoOAutorizada.estado === 'AUTORIZADA' && (
                        <div className="p-3 rounded-lg bg-white/80 dark:bg-gray-800/80 border border-emerald-200 dark:border-emerald-800 text-xs space-y-2.5">
                          <div>
                            <strong>{nombreComprobante(ncEnCursoOAutorizada.tipo_comprobante)} #{String(ncEnCursoOAutorizada.numero).padStart(8, '0')}</strong> autorizada — CAE: <strong>{ncEnCursoOAutorizada.cae}</strong> (Vto: {ncEnCursoOAutorizada.cae_vencimiento})
                          </div>

                          {ncListaParaImprimir && (
                            <div
                              aria-label="Acciones de representación de nota de crédito"
                              className="flex flex-wrap items-center gap-2"
                            >
                              <Button
                                type="button"
                                size="sm"
                                variant="primary"
                                loading={exportandoPdf}
                                disabled={exportandoPdf || procesando}
                                onClick={() =>
                                  void ejecutarPdfA4({ clase: 'NC', nc: ncEnCursoOAutorizada }, 'DESCARGAR')
                                }
                              >
                                Descargar PDF A4 (NC)
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="secondary"
                                disabled={exportandoPdf || procesando}
                                onClick={() =>
                                  void ejecutarPdfA4({ clase: 'NC', nc: ncEnCursoOAutorizada }, 'IMPRIMIR')
                                }
                              >
                                Imprimir PDF A4 (NC)
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="secondary"
                                disabled={procesando}
                                onClick={() => abrirTicketTermico({ clase: 'NC', nc: ncEnCursoOAutorizada })}
                              >
                                Ticket Térmico NC (58mm / 80mm)
                              </Button>
                              {serialDisponible && (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="secondary"
                                  loading={imprimiendoEscPos}
                                  disabled={imprimiendoEscPos || procesando}
                                  onClick={() =>
                                    void ejecutarImpresionEscPos({ clase: 'NC', nc: ncEnCursoOAutorizada })
                                  }
                                >
                                  Imprimir ESC/POS (NC)
                                </Button>
                              )}
                            </div>
                          )}

                          {/* Aplicación comercial atómica en Caja y Stock (Brecha C) */}
                          {ncEnCursoOAutorizada.aplicada_comercialmente || ncEnCursoOAutorizada.aplicacion_comercial ? (
                            <div
                              role="status"
                              className="p-2.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200 space-y-0.5"
                            >
                              <p className="font-bold">
                                Aplicada comercialmente en Caja y Stock
                              </p>
                              <p className="text-[11px]">
                                Importe aplicado: ${ncEnCursoOAutorizada.aplicacion_comercial?.importe ?? ncEnCursoOAutorizada.importe}
                                {' · '}
                                {ncEnCursoOAutorizada.aplicacion_comercial?.reingresa_stock
                                  ? 'Stock repuesto'
                                  : 'Sin reingreso de stock'}
                                {' · '}
                                {ncEnCursoOAutorizada.aplicacion_comercial?.egreso_caja_registrado
                                  ? 'Egreso registrado en caja'
                                  : 'Sin movimiento de efectivo'}
                              </p>
                            </div>
                          ) : (
                            ncActivasFlag && client?.aplicarNotaCredito && (
                              <div className="pt-2.5 border-t border-gray-200 dark:border-gray-700 space-y-2.5">
                                <p className="font-semibold text-gray-800 dark:text-gray-100">
                                  Aplicación comercial pendiente (Caja y Stock)
                                </p>
                                {!esDuenoEfectivo ? (
                                  <p className="text-[11px] text-amber-700 dark:text-amber-300">
                                    Solo el usuario con rol Dueño puede aplicar comercialmente esta Nota de Crédito en caja y stock.
                                  </p>
                                ) : (
                                  <div className="space-y-2">
                                    <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                                      <label className="inline-flex items-center gap-2 cursor-pointer">
                                        <input
                                          type="checkbox"
                                          checked={reingresaStockNc}
                                          onChange={(e) => setReingresaStockNc(e.target.checked)}
                                          disabled={procesando}
                                          className="h-4 w-4 accent-indigo-600"
                                        />
                                        <span>Reingresar unidades al stock disponible</span>
                                      </label>
                                      <select
                                        aria-label="Motivo comercial de Nota de Crédito"
                                        value={motivoAplicacionNc}
                                        onChange={(e) =>
                                          setMotivoAplicacionNc(
                                            e.target.value as NonNullable<AplicarNotaCreditoProduccionInput['motivo']>,
                                          )
                                        }
                                        disabled={procesando}
                                        className="px-2.5 py-1.5 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-xs"
                                      >
                                        <option value="OTRO">Anulación / devolución fiscal</option>
                                        <option value="CAMBIO_PRODUCTO">Cambio de producto</option>
                                        <option value="FALLA_ROTURA">Falla o rotura</option>
                                        <option value="VENCIDO">Vencido</option>
                                        <option value="ERROR_COBRO">Error de cobro</option>
                                      </select>
                                    </div>
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant="primary"
                                      loading={procesando}
                                      disabled={procesando}
                                      onClick={() => void handleAplicarNc(ncEnCursoOAutorizada.solicitud_id)}
                                    >
                                      Aplicar NC en Caja y Stock
                                    </Button>
                                  </div>
                                )}
                              </div>
                            )
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </section>
              )}

              {/* Formulario de emisión de Factura (solo si no existe operación activa/incierta/autorizada) */}
              {(!factura || factura.estado === 'RECHAZO_CORREGIDO') && (
                <section
                  aria-label="Emisión de factura electrónica"
                  className="p-4 rounded-xl border border-gray-200 dark:border-gray-700 space-y-3.5"
                >
                  <div className="flex items-center justify-between">
                    <h3 className="font-bold text-gray-900 dark:text-white">
                      Datos del Receptor · {nombreComprobante(tipoComprobanteSugerido)}
                    </h3>
                    <span className="text-[11px] text-gray-500">
                      Umbral CF identificación: {umbralInfo.texto}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                    <label className="block font-medium text-gray-700 dark:text-gray-300">
                      Condición IVA Receptor
                      <select
                        aria-label="Condición IVA Receptor"
                        value={condicionReceptor}
                        onChange={(e) => {
                          const next = Number(e.target.value)
                          setCondicionReceptor(next)
                          if (next === 1) {
                            setDocTipo(80)
                            if (docNro === '0') setDocNro('')
                          }
                        }}
                        disabled={!state.emisor.habilitado || state.incluye_recepcion_envases || tieneDevolucionComercial || procesando}
                        className="mt-1 w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800"
                      >
                        <option value={5}>Consumidor Final (5)</option>
                        <option value={6}>Responsable Monotributo (6)</option>
                        <option value={4}>IVA Sujeto Exento (4)</option>
                        {state.emisor.condicion_iva === 'RESPONSABLE_INSCRIPTO' && (
                          <option value={1}>IVA Responsable Inscripto (1)</option>
                        )}
                      </select>
                    </label>

                    <label className="block font-medium text-gray-700 dark:text-gray-300">
                      Tipo de Documento
                      <select
                        aria-label="Tipo de Documento Receptor"
                        value={docTipo}
                        onChange={(e) => {
                          const next = Number(e.target.value) as 80 | 96 | 99
                          setDocTipo(next)
                          setDocNro(next === 99 ? '0' : '')
                        }}
                        disabled={!state.emisor.habilitado || state.incluye_recepcion_envases || tieneDevolucionComercial || procesando}
                        className="mt-1 w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800"
                      >
                        <option value={99}>Sin identificar (99)</option>
                        <option value={96}>DNI (96)</option>
                        <option value={80}>CUIT (80)</option>
                      </select>
                    </label>

                    <label className="block font-medium text-gray-700 dark:text-gray-300">
                      Número de Documento
                      <input
                        aria-label="Número de Documento Receptor"
                        type="text"
                        inputMode="numeric"
                        value={docTipo === 99 ? '0' : docNro}
                        onChange={(e) => setDocNro(e.target.value.replace(/\D/g, '').slice(0, 11))}
                        disabled={docTipo === 99 || !state.emisor.habilitado || state.incluye_recepcion_envases || tieneDevolucionComercial || procesando}
                        placeholder={docTipo === 80 ? '11 dígitos CUIT' : docTipo === 96 ? '7 u 8 dígitos DNI' : '0'}
                        className="mt-1 w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800"
                      />
                    </label>
                  </div>

                  {validacionReceptorVivo && (
                    <p role="alert" className="text-xs text-amber-800 dark:text-amber-300 font-medium">
                      {validacionReceptorVivo}
                    </p>
                  )}

                  <div className="flex justify-end pt-2">
                    <Button
                      type="button"
                      variant="primary"
                      loading={procesando}
                      disabled={
                        procesando
                        || !state.emisor.habilitado
                        || state.incluye_recepcion_envases
                        || tieneDevolucionComercial
                        || Boolean(validacionReceptorVivo)
                      }
                      onClick={() => void handleEmitirFactura()}
                    >
                      Emitir {nombreComprobante(tipoComprobanteSugerido)}
                    </Button>
                  </div>
                </section>
              )}
            </>
          )}
        </div>
      </Modal>

      {ticketTermicoActivo && (
        <TicketReceiptModal
          isOpen={Boolean(ticketTermicoActivo)}
          onClose={() => setTicketTermicoActivo(null)}
          ticket={ticketTermicoActivo}
        />
      )}
    </>
  )
}
