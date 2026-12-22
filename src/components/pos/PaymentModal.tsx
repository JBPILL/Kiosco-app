import { useState, useEffect, useRef } from 'react'
import { v4 as uuidv4 } from 'uuid'
import { supabase } from '../../lib/supabase'
import { auditoriaMotivoPrecioActiva } from '../../lib/priceChangeAudit'
import { verificarArticulosLibres } from '../../lib/freeArticleIdentity'
import { useCartStore } from '../../stores/cartStore'
import { useCajaStore } from '../../stores/cajaStore'
import { useAuthStore } from '../../stores/authStore'
import { useClienteStore } from '../../stores/clienteStore'
import { formatPrecio, getCachedProductos, saveCachedProductos, formatearPromoTicket } from '../../lib/utils'
import { Button } from '../ui/Button'
import { Input } from '../ui/Input'
import { Modal } from '../ui/Modal'
import type { MedioPago } from '../../types/database'
import type { TicketData } from './TicketReceiptModal'
import { useAFIPStore } from '../../stores/afipStore'
import { validarCUIT, validarDocumentoArgentino } from '../../lib/cuitUtils'
import { useLoteStore } from '../../stores/loteStore'
import { useComboStore } from '../../stores/comboStore'
import { useOfflineSyncStore } from '../../stores/offlineSyncStore'
import type { TipoDocumentoAFIP } from '../../types/afip'
import toast from 'react-hot-toast'
import { distribuirTotalVenta } from '../../lib/distribuirTotalVenta'
import { checkoutManualTransaccionalActivo } from '../../lib/manualCheckoutCart'
import { ejecutarCobroManual, recuperarFlujoCobroManual } from '../../lib/manualCheckoutFlow'
import { ajusteCarrito } from '../../lib/carritoImportes'
import { SupervisorPinBloqueado } from '../../lib/supervisorPinBlocked'
import { useSupervisorPinWait } from '../../hooks/useSupervisorPinWait'
import { useSupervisorPolicy } from '../../hooks/useSupervisorPolicy'
import { RefreshButton } from '../ui/RefreshButton'
import { ejecutarCheckoutConAlcanceFiscal, errorCheckoutFueraDeAlcance, kioskoPilotStrictScopeActivo } from '../../lib/kioskPilotScope'

export interface LineaPagoMixto {
  id: string
  medio_pago: MedioPago
  monto: number
}

interface PaymentModalProps {
  isOpen: boolean
  onClose: () => void
  onVentaCompletada: (ticket?: TicketData) => void
}

const MEDIOS_PAGO: { valor: MedioPago; label: string }[] = [
  { valor: 'EFECTIVO', label: 'Efectivo' },
  { valor: 'MERCADOPAGO', label: 'Mercado Pago' },
  { valor: 'TRANSFERENCIA', label: 'Transferencia' },
  { valor: 'TARJETA', label: 'Tarjeta' },
  { valor: 'CUENTA_CORRIENTE', label: 'Fiar / Cuenta' },
]

export function PaymentModal({ isOpen, onClose, onVentaCompletada }: PaymentModalProps) {
  const {
    items,
    totalMonto,
    subtotalMonto,
    montoAjuste,
    tipoAjuste,
    valorAjuste,
    descripcionAjuste,
    completarVentaTabActiva,
    cobrosBloqueados,
    tabActivaId,
  } = useCartStore()
  const cobroGuardado = checkoutManualTransaccionalActivo() && Boolean(cobrosBloqueados[tabActivaId])

  const {
    clientes,
    cargarClientes,
    imputarCargoVenta,
  } = useClienteStore()
  const { config: afipConfig, emitirFacturaVenta, cargarConfiguracion } = useAFIPStore()
  const [clienteSeleccionadoId, setClienteSeleccionadoId] = useState<string>('')
  const [busquedaCliente, setBusquedaCliente] = useState<string>('')
  const [emitirFiscal, setEmitirFiscal] = useState(false)
  const [tipoDocReceptor, setTipoDocReceptor] = useState<TipoDocumentoAFIP>(99)
  const [nroDocReceptor, setNroDocReceptor] = useState<string>('')

  const totalBase = totalMonto()
  const subtotal = subtotalMonto()
  const ajuste = montoAjuste()
  const tieneAjuste = tipoAjuste !== 'NINGUNO'

  const clienteSeleccionado = clientes.find((c) => c.id === clienteSeleccionadoId)
  const total = totalBase

  const [medioPago, setMedioPago] = useState<MedioPago>('EFECTIVO')
  const [pagaCon, setPagaCon] = useState<string>('')
  const [referencia, setReferencia] = useState('')
  const [procesando, setProcesando] = useState(false)
  const procesandoRef = useRef(false)
  const [pinSupervisor, setPinSupervisor] = useState('')
  const [reintentarPinEn, setReintentarPinEn] = useState<string | null>(null)
  const esperaPin = useSupervisorPinWait(reintentarPinEn)
  const operador = useAuthStore(state => state.usuario)
  useEffect(() => { setReintentarPinEn(null) }, [operador?.id, operador?.auth_user_id, operador?.kiosco_id])
  const necesitaPolitica = isOpen && !cobroGuardado && operador?.rol === 'CAJERO'
    && tipoAjuste.startsWith('DESCUENTO') && valorAjuste > 0
  const politicaSupervisor = useSupervisorPolicy(necesitaPolitica, JSON.stringify([operador?.id, operador?.auth_user_id, operador?.kiosco_id, operador?.rol, operador?.activo, tabActivaId]))
  const politicaNoDisponible = necesitaPolitica && !politicaSupervisor.politica
  const umbralSupervisor = politicaSupervisor.politica?.umbralPorcentaje
  const requierePinSupervisor = necesitaPolitica && umbralSupervisor !== undefined
    && ((tipoAjuste === 'DESCUENTO_PORCENTAJE' && valorAjuste > umbralSupervisor)
      || (tipoAjuste === 'DESCUENTO_FIJO' && ajusteCarrito(items, tipoAjuste, valorAjuste) > ajusteCarrito(items, 'DESCUENTO_PORCENTAJE', 100) * umbralSupervisor / 100))
  const faltaCheckoutSeguro = requierePinSupervisor && !checkoutManualTransaccionalActivo()
  useEffect(() => { setPinSupervisor('') }, [isOpen, tabActivaId, operador?.id, operador?.auth_user_id, operador?.kiosco_id, politicaSupervisor.politica?.revision])

  // ── Estados para Pago Mixto / Dividido ─────────────────────────────────────
  const [esPagoMixto, setEsPagoMixto] = useState<boolean>(false)
  const [pagosMixtos, setPagosMixtos] = useState<LineaPagoMixto[]>([])

  const totalPagosMixtos = Math.round(pagosMixtos.reduce((acc, p) => acc + (Number(p.monto) || 0), 0))
  const saldoRestanteMixto = Math.round(total) - totalPagosMixtos
  const tieneCuentaCorrienteEnMixto = esPagoMixto && pagosMixtos.some((p) => p.medio_pago === 'CUENTA_CORRIENTE')

  const activarPagoMixto = () => {
    setEsPagoMixto(true)
    if (pagosMixtos.length === 0) {
      const mitad = Math.round(total / 2)
      setPagosMixtos([
        { id: uuidv4(), medio_pago: 'EFECTIVO', monto: mitad },
        { id: uuidv4(), medio_pago: 'MERCADOPAGO', monto: Math.round(total) - mitad },
      ])
    }
  }

  const agregarLineaPagoMixto = () => {
    if (pagosMixtos.length >= 4) return
    const faltante = Math.max(0, saldoRestanteMixto)
    setPagosMixtos((prev) => [
      ...prev,
      { id: uuidv4(), medio_pago: 'TRANSFERENCIA', monto: faltante },
    ])
  }

  const eliminarLineaPagoMixto = (id: string) => {
    setPagosMixtos((prev) => prev.filter((l) => l.id !== id))
  }

  const actualizarLineaPagoMixto = (id: string, campo: 'medio_pago' | 'monto', valor: any) => {
    setPagosMixtos((prev) =>
      prev.map((l) => {
        if (l.id !== id) return l
        if (campo === 'monto') {
          const num = Math.max(0, parseInt(valor, 10) || 0)
          return { ...l, monto: num }
        }
        return { ...l, [campo]: valor }
      })
    )
  }

  const llenarSaldoRestanteEnLinea = (id: string) => {
    setPagosMixtos((prev) => {
      const sumaOtros = prev.filter((l) => l.id !== id).reduce((acc, l) => acc + (l.monto || 0), 0)
      const nuevoMonto = Math.max(0, Math.round(total) - sumaOtros)
      return prev.map((l) => (l.id === id ? { ...l, monto: nuevoMonto } : l))
    })
  }

  // Confirmación explícita para medios digitales (evita cobro por clic de más sin verificar acreditación)
  const [pagoDigitalVerificado, setPagoDigitalVerificado] = useState(false)
  const [clienteFiadoConfirmado, setClienteFiadoConfirmado] = useState(false)

  useEffect(() => {
    if (isOpen) {
      cargarClientes()
      cargarConfiguracion()
      setEsPagoMixto(false)
      setPagosMixtos([])
      setMedioPago('EFECTIVO')
      setPagaCon('')
      setReferencia('')
      setPagoDigitalVerificado(false)
      setClienteFiadoConfirmado(false)
    }
  }, [isOpen, cargarClientes, cargarConfiguracion])

  useEffect(() => {
    setPagoDigitalVerificado(false)
    setClienteFiadoConfirmado(false)
  }, [medioPago, esPagoMixto, clienteSeleccionadoId])

  // Emisión fiscal: siempre inicia en false para control manual total del cajero
  useEffect(() => {
    if (isOpen) {
      setEmitirFiscal(false)
      setTipoDocReceptor(99)
      setNroDocReceptor('')
    }
  }, [isOpen])

  // Navegación rápida con flechas izquierda / derecha para alternar medios de pago
  useEffect(() => {
    if (!isOpen) return
    const handleModalKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') return

      const activeEl = document.activeElement as HTMLElement | null
      const isInput = activeEl && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA')

      // Flechas Izquierda / Derecha para cambiar medio de pago si no está navegando texto
      if (!esPagoMixto && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        // Solo prevenir si no está en un input o si el input está vacío
        if (!isInput || (activeEl as HTMLInputElement).value === '') {
          const order: MedioPago[] = ['EFECTIVO', 'MERCADOPAGO', 'TRANSFERENCIA', 'TARJETA', 'CUENTA_CORRIENTE']
          const currIdx = order.indexOf(medioPago)
          if (currIdx !== -1) {
            e.preventDefault()
            const nextIdx =
              e.key === 'ArrowRight'
                ? (currIdx + 1) % order.length
                : (currIdx - 1 + order.length) % order.length
            setMedioPago(order[nextIdx])
          }
        }
      }
    }
    window.addEventListener('keydown', handleModalKeyDown)
    return () => window.removeEventListener('keydown', handleModalKeyDown)
  }, [isOpen, esPagoMixto, medioPago])

  const clientesFiltrados = clientes.filter(
    (c) =>
      c.activo &&
      (c.nombre.toLowerCase().includes(busquedaCliente.toLowerCase()) ||
        (c.dni_cuit && c.dni_cuit.includes(busquedaCliente)))
  )

  // Si el cliente seleccionado tiene DNI o CUIT, precargar en ARCA
  useEffect(() => {
    if (clienteSeleccionado?.dni_cuit) {
      const raw = clienteSeleccionado.dni_cuit.replace(/\D/g, '')
      if (raw.length === 11) {
        setTipoDocReceptor(80)
        setNroDocReceptor(raw)
      } else if (raw.length >= 7 && raw.length <= 8) {
        setTipoDocReceptor(96)
        setNroDocReceptor(raw)
      } else {
        setNroDocReceptor(raw)
      }
    }
  }, [clienteSeleccionado])

  const pagaConIngresado = pagaCon.trim() !== ''
  const pagaConNum = pagaConIngresado ? (parseInt(pagaCon, 10) || 0) : 0
  const totalRedondeado = Math.round(total)
  const vuelto = !esPagoMixto && medioPago === 'EFECTIVO' && pagaConIngresado
    ? Math.max(0, pagaConNum - totalRedondeado)
    : 0

  const handlePagaConChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    // Solo permitir números enteros (sin centavos flotantes como 0.5, 2000.5)
    const soloEnteros = e.target.value.replace(/[^0-9]/g, '')
    setPagaCon(soloEnteros)
  }

  const requiereVerificacionDigital = !esPagoMixto && (medioPago === 'MERCADOPAGO' || medioPago === 'TRANSFERENCIA' || medioPago === 'TARJETA')
  const efectivoValido = totalRedondeado === 0
    ? pagaConIngresado
    : (pagaConIngresado && pagaConNum >= totalRedondeado)

  const puedeConfirmar = esPagoMixto
    ? totalPagosMixtos === totalRedondeado &&
      pagosMixtos.length > 0 &&
      pagosMixtos.every((p) => p.monto > 0) &&
      (!tieneCuentaCorrienteEnMixto || (!!clienteSeleccionadoId && clienteFiadoConfirmado))
    : medioPago === 'EFECTIVO'
    ? efectivoValido
    : medioPago === 'CUENTA_CORRIENTE'
    ? !!clienteSeleccionadoId && clienteFiadoConfirmado
    : pagoDigitalVerificado

  const confirmarVenta = async () => {
    if (procesandoRef.current || (!cobroGuardado && (!puedeConfirmar || politicaNoDisponible || faltaCheckoutSeguro || (requierePinSupervisor && esperaPin > 0)))) return
    const modoPilotoEstricto = kioskoPilotStrictScopeActivo()
    if (modoPilotoEstricto && !checkoutManualTransaccionalActivo()) {
      toast.error('El checkout transaccional debe estar habilitado para operar en el piloto estricto.')
      return
    }
    const errorAlcance = errorCheckoutFueraDeAlcance(modoPilotoEstricto, emitirFiscal, items)
    if (errorAlcance) {
      toast.error(errorAlcance)
      return
    }
    procesandoRef.current = true
    setProcesando(true)
    let ventaCreadaId: string | null = null
    let registrarVentaEnModoOffline: (() => Promise<void>) | null = null

    try {
      if (cobroGuardado) {
        const { usuario, kiosco } = useAuthStore.getState()
        if (!usuario?.id || !kiosco?.id) throw new Error('Recuperá la sesión original')
        const flujo = await recuperarFlujoCobroManual(kiosco.id, usuario.id, tabActivaId)
        useCartStore.getState().completarCobroTab(tabActivaId)
        resetForm()
        onClose()
        if (flujo.recibo) onVentaCompletada(flujo.recibo)
        if (!flujo.pendiente) window.dispatchEvent(new Event('kiosko-manual-checkout-confirmado'))
        toast.success(flujo.pendiente ? 'Cobro guardado, pendiente de confirmación. No vuelvas a cobrar.' : 'Cobro original confirmado')
        return
      }
      const ventaId = uuidv4()
      const ahora = new Date().toISOString()
      const sesionActiva = useCajaStore.getState().sesionActiva
      const usuario = useAuthStore.getState().usuario
      const kiosco = useAuthStore.getState().kiosco
      const diasRestantes = useAuthStore.getState().diasRestantes
      const kioscoId = usuario?.kiosco_id || kiosco?.id

      if (!sesionActiva?.id) {
        toast.error('No hay una caja abierta. Por favor, abrí el turno de caja antes de registrar ventas.')
        procesandoRef.current = false
        setProcesando(false)
        return
      }

      if (!usuario?.es_superadmin && (kiosco?.estado_suscripcion === 'SOLO_LECTURA' || (diasRestantes !== null && diasRestantes < 0))) {
        toast.error('El sistema está en modo Solo Lectura por suscripción vencida. No es posible registrar nuevas ventas.')
        procesandoRef.current = false
        setProcesando(false)
        return
      }

      if (items.length === 0) {
        toast.error('El carrito no contiene productos')
        procesandoRef.current = false
        setProcesando(false)
        return
      }

      if (totalBase < 0 || total < 0) {
        toast.error('El ticket tiene saldo a favor del cliente. Reintegrá el dinero desde "Recibir Envases > Pagar en efectivo" o agregá más productos.')
        procesandoRef.current = false
        setProcesando(false)
        return
      }

      if (!kioscoId) {
        throw new Error('No se encontró el identificador del kiosco para registrar la venta')
      }

      // BUG-PM-02: Validación defensiva estricta para pagos mixtos
      if (esPagoMixto) {
        const totalEsperado = Math.round(total)
        if (pagosMixtos.length === 0) {
          toast.error('Debes agregar al menos un medio de pago')
          procesandoRef.current = false
          setProcesando(false)
          return
        }
        if (totalPagosMixtos !== totalEsperado) {
          toast.error(`La suma de los pagos ($${totalPagosMixtos.toLocaleString('es-AR')}) no coincide con el total ($${totalEsperado.toLocaleString('es-AR')})`)
          procesandoRef.current = false
          setProcesando(false)
          return
        }
        if (pagosMixtos.some((p) => !p.monto || p.monto <= 0)) {
          toast.error('Todos los importes de pago mixto deben ser mayores a $0')
          procesandoRef.current = false
          setProcesando(false)
          return
        }
      }

      // Validación de consistencia fiscal ante ARCA
      if (emitirFiscal) {
        if (!afipConfig?.habilitado) {
          toast.error('La facturación electrónica ARCA no está habilitada en la Configuración.', { id: 'arca-deshabilitada' })
          procesandoRef.current = false
          setProcesando(false)
          return
        }

        if (tipoDocReceptor === 96) {
          const dniLimpio = nroDocReceptor.replace(/\D/g, '')
          if (!dniLimpio || dniLimpio.length < 7 || dniLimpio.length > 8) {
            toast.error('Por favor ingresá un número de DNI válido (7 u 8 dígitos) o seleccioná Consumidor Final')
            procesandoRef.current = false
            setProcesando(false)
            return
          }
        } else if (tipoDocReceptor === 80) {
          const cuitLimpio = nroDocReceptor.replace(/\D/g, '')
          if (!cuitLimpio || !validarCUIT(cuitLimpio)) {
            toast.error('Por favor ingresá un número de CUIT válido (11 dígitos verificados) o seleccioná Consumidor Final')
            procesandoRef.current = false
            setProcesando(false)
            return
          }
        }
      }

      const descAjuste = descripcionAjuste()
      const clienteInfo = clienteSeleccionado ? `Cliente: ${clienteSeleccionado.nombre}` : null

      const notasBase = [descAjuste, referencia].filter(Boolean).join(' · ')
      const notasFinal = [clienteInfo, notasBase].filter(Boolean).join(' · ') || null

      // Empaquetar mapa de promociones aplicadas para persistir en metadatos de notas sin alterar esquema DB
      const promosMap: Record<string, string> = {}
      items.forEach((it) => {
        if (it.promo_nombre) {
          const promoFormateada = formatearPromoTicket(it.promo_nombre)
          if (promoFormateada) {
            promosMap[it.producto.id] = promoFormateada
          }
        }
      })
      const metadataPromos = Object.keys(promosMap).length > 0 ? `[PROMOS:${JSON.stringify(promosMap)}]` : ''
      const notasParaGuardar = [notasFinal, metadataPromos].filter(Boolean).join(' ') || null

      if (checkoutManualTransaccionalActivo()) {
        const ticketClave = useCartStore.getState().tabActivaId
        try {
          if (!usuario?.id) throw new Error('La sesión del operador no está disponible')
          const reciboNuevo: TicketData = {
            ventaId, fecha: ahora, total, subtotal,
            items: items.map(it => ({ descripcion: `${it.producto.descripcion}${it.sin_envase ? ' (Sin envase)' : ''}`,
              cantidad: it.cantidad, precioUnitario: it.producto.precio_venta + (it.sin_envase ? (it.precio_envase_unitario || it.producto.precio_envase || 0) : 0),
              subtotal: it.subtotal, descuentoPromo: it.descuento_promo,
              promoNombre: it.promo_nombre ? formatearPromoTicket(it.promo_nombre) : undefined })),
            ajuste: tieneAjuste ? { descripcion: descAjuste || 'Ajuste', monto: ajuste, esDescuento: tipoAjuste.startsWith('DESCUENTO') } : null,
            medioPago: esPagoMixto ? 'Pago Mixto' : medioPago,
            pagos: esPagoMixto ? pagosMixtos.map(p => ({ medioPago: p.medio_pago, monto: Math.round(p.monto) })) : [{ medioPago, monto: total }],
            pagaCon: !esPagoMixto && medioPago === 'EFECTIVO' ? (pagaCon === '' ? total : pagaConNum) : undefined,
            vuelto: !esPagoMixto && medioPago === 'EFECTIVO' ? (pagaCon === '' ? 0 : vuelto) : undefined,
            kioscoNombre: kiosco?.nombre, kioscoDireccion: kiosco?.direccion, kioscoTelefono: kiosco?.telefono,
            cajeroNombre: usuario.nombre, clienteNombre: clienteSeleccionado?.nombre, clienteTelefono: clienteSeleccionado?.telefono,
            notas: notasFinal,
          }
          const flujo = await ejecutarCheckoutConAlcanceFiscal(modoPilotoEstricto, emitirFiscal,
            () => ejecutarCobroManual({ checkoutId: ventaId, kioscoId, usuarioId: usuario.id,
              sesionCajaId: sesionActiva.id, fechaHora: ahora, clienteId: clienteSeleccionadoId || null,
              notas: notasParaGuardar, items, componentes: useComboStore.getState().itemsCombo,
              tipoAjuste, valorAjuste, total,
              pagos: esPagoMixto ? pagosMixtos.map(p => ({ id: p.id, medio: p.medio_pago, montoCentavos: Math.round(p.monto) * 100, referencia: referencia || null }))
                : [{ id: uuidv4(), medio: medioPago, montoCentavos: total * 100, referencia: referencia || null }],
            }, ticketClave, reciboNuevo, pinSupervisor), async resultado => {
              const recibo = resultado.recibo
              if (!recibo) return
              if (resultado.pendiente || resultado.recuperado) {
                toast('Emití la factura desde Tickets Emitidos después de verificar la confirmación de esta venta.', { icon: '⚠️', duration: 6000 })
              } else {
                try {
                  const factura = await emitirFacturaVenta({ ventaId: resultado.ventaId, total: recibo.total,
                    tipoDocCliente: tipoDocReceptor, nroDocCliente: tipoDocReceptor === 99 ? '0' : nroDocReceptor.trim(),
                    nombreCliente: clienteSeleccionado?.nombre })
                  if (factura) recibo.afip = { tipoComprobante: factura.tipo_comprobante, tipoComprobanteNombre: `Factura ${factura.letra}`,
                    letra: factura.letra, puntoVenta: factura.punto_venta, nroComprobante: factura.nro_comprobante,
                    cae: factura.cae, vtoCae: factura.vto_cae, qrUrl: factura.qr_url, cuitEmisor: factura.cuit_emisor,
                    condicionIva: factura.condicion_iva, iibb: factura.iibb, inicioActividades: factura.inicio_actividades,
                    tipoDocCliente: factura.tipo_doc_cliente, nroDocCliente: factura.nro_doc_cliente || undefined }
                } catch { toast.error('Venta confirmada; ARCA requiere revisión desde Tickets Emitidos.') }
              }
            })
          const actual = useAuthStore.getState()
          if (actual.usuario?.id !== usuario.id || actual.kiosco?.id !== kioscoId) {
            throw new Error('La sesión cambió. Recuperá la venta con el operador original.')
          }
          useCartStore.getState().completarCobroTab(ticketClave)
          resetForm()
          onClose()
          if (flujo.recibo) onVentaCompletada(flujo.recibo)
          toast.success(flujo.pendiente ? 'Cobro guardado en este equipo, pendiente de confirmación. No vuelvas a cobrar.' : 'Venta confirmada')
          if (!flujo.pendiente) {
            window.dispatchEvent(new Event('kiosko-manual-checkout-confirmado'))
            void useCajaStore.getState().cargarResumenSesion(sesionActiva.id).catch(() => undefined)
          }
        } catch (err) {
          if (err instanceof SupervisorPinBloqueado) setReintentarPinEn(err.reintentarEn)
          else if (necesitaPolitica) politicaSupervisor.reintentar()
          toast.error(err instanceof Error ? err.message : 'Conservá el cobro original y revisá su confirmación.', { duration: 7000 })
        }
        setPinSupervisor('')
        return
      }

      // Advertencia en consola/log si algún producto tiene stock insuficiente
      const productosSinStock = items.filter(
        (it) => it.producto.activo !== false && it.cantidad > it.producto.stock_actual
      )
      if (productosSinStock.length > 0) {
        console.warn('Venta con stock negativo:', productosSinStock.map((it) => it.producto.descripcion))
      }

      // Si hay saldo a Cuenta Corriente, validar límite de crédito
      const montoCuentaCorriente = esPagoMixto
        ? pagosMixtos.filter((p) => p.medio_pago === 'CUENTA_CORRIENTE').reduce((acc, p) => acc + p.monto, 0)
        : (medioPago === 'CUENTA_CORRIENTE' ? total : 0)

      if (montoCuentaCorriente > 0) {
        if (!clienteSeleccionadoId || !clienteSeleccionado) {
          toast.error('Debes seleccionar un cliente para imputar a cuenta corriente')
          procesandoRef.current = false
          setProcesando(false)
          return
        }

        const saldoDeudor = clienteSeleccionado.saldo_deudor || 0
        const limiteCredito = clienteSeleccionado.limite_credito || 0
        if (
          limiteCredito > 0 &&
          saldoDeudor + montoCuentaCorriente > limiteCredito
        ) {
          const superaPor = formatPrecio(saldoDeudor + montoCuentaCorriente - limiteCredito)
          const confirmarExceso = window.confirm(
            `Atención: Esta venta superará el límite de crédito del cliente (${formatPrecio(limiteCredito)}) por ${superaPor}.\n\n¿Desea autorizar la operación de todas formas?`
          )
          if (!confirmarExceso) {
            procesandoRef.current = false
            setProcesando(false)
            return
          }
        }
      }

      // Función auxiliar para registrar la venta en cola offline local si no hay red
      const subtotalesVenta = distribuirTotalVenta(items.map((item) => item.subtotal), total)
      registrarVentaEnModoOffline = async () => {
        useOfflineSyncStore.getState().encolarVenta({
          id: ventaId,
          kiosco_id: kioscoId,
          usuario_id: usuario?.id || null,
          sesion_caja_id: sesionActiva?.id || null,
          fecha_hora: ahora,
          total,
          estado: 'COMPLETADA',
          notas: notasParaGuardar ? `${notasParaGuardar} (Guardado Offline)` : '(Guardado Offline)',
          detalles: items.map((item, indice) => {
            const subtotalFinal = subtotalesVenta[indice]
            const cant = Math.max(0.001, Number(item.cantidad) || 1)
            const envaseUnitario = item.sin_envase
              ? Math.max(0, Number(item.precio_envase_unitario ?? item.producto.precio_envase) || 0)
              : 0
            const precioVentaBase = Number(item.producto.precio_venta) || 0
            const precioUnitarioCalc = tieneAjuste && cant > 0
              ? Math.round((subtotalFinal / cant) * 100) / 100
              : Math.round(precioVentaBase + envaseUnitario)
            const precioUnitarioEfectivo = isFinite(precioUnitarioCalc) && precioUnitarioCalc >= 0 ? precioUnitarioCalc : 0
            return {
              id: uuidv4(),
              producto_id: item.producto.id,
              cantidad: cant,
              precio_unitario: precioUnitarioEfectivo,
              subtotal: subtotalFinal,
              sin_envase: Boolean(item.sin_envase),
              precio_envase_unitario: envaseUnitario,
              es_devolucion_envase: Boolean(item.es_devolucion_envase),
              articulo_libre: item.producto.activo === false
                ? { descripcion: item.producto.descripcion, precio_venta: item.producto.precio_venta }
                : undefined,
            }
          }),
          pagos: esPagoMixto
            ? pagosMixtos.map((p) => ({ medio_pago: p.medio_pago, monto: Math.round(Number(p.monto) || 0), referencia: referencia || null }))
            : [{ medio_pago: medioPago, monto: total, referencia: referencia || null }],
          cliente_id: clienteSeleccionadoId || null,
          fecha_encolado: ahora,
        })

        // Descontar de lotes por FEFO localmente SOLO para productos estándar.
        // Los componentes de combos se gestionan en descontarStockComponentesCombo durante
        // la sincronización (offlineSyncStore), para evitar doble deducción (BUG-02).
        for (const it of items) {
          if (it.producto.activo === false || it.es_devolucion_envase) continue
          if (it.producto.es_combo) {
            // No llamar descontarStockFEFO aquí para combos.
            // La sincronización (offlineSyncStore → descontarStockComponentesCombo) lo hará.
            continue
          }
          try {
            await useLoteStore.getState().descontarStockFEFO(it.producto.id, it.cantidad)
          } catch (e) {
            console.warn('Aviso lote FEFO offline:', e)
          }
        }

        // Descontar stock local en memoria (componentes físicos de combos y productos estándar)
        try {
          const cachedProds = getCachedProductos(kioscoId)
          if (cachedProds && cachedProds.length > 0) {
            const itemsMap = new Map<string, number>()
            for (const it of items) {
              if (it.producto.activo === false || it.es_devolucion_envase) continue
              if (it.producto.es_combo) {
                const componentes = useComboStore.getState().obtenerComponentesDeCombo(it.producto.id)
                for (const comp of componentes) {
                  const actual = itemsMap.get(comp.componente_producto_id) || 0
                  itemsMap.set(comp.componente_producto_id, actual + comp.cantidad * it.cantidad)
                }
              } else {
                const actual = itemsMap.get(it.producto.id) || 0
                itemsMap.set(it.producto.id, actual + it.cantidad)
              }
            }

            const actualizados = cachedProds.map((p) => {
              const qty = itemsMap.get(p.id)
              if (qty !== undefined) {
                return { ...p, stock_actual: Number(((p.stock_actual || 0) - qty).toFixed(3)) }
              }
              return p
            })
            saveCachedProductos(actualizados, kioscoId)
          }
        } catch (e) {
          console.warn('Error stock local offline:', e)
        }

        // Generar comprobante / ticket
        const pagosTicket = esPagoMixto
          ? pagosMixtos.map((p) => ({ medioPago: p.medio_pago, monto: p.monto }))
          : [{ medioPago: medioPago === 'CUENTA_CORRIENTE' ? 'Cuenta Corriente' : medioPago, monto: total }]

        const ticketGenerado: TicketData = {
          ventaId,
          fecha: ahora,
          items: items.map((it) => {
            let desc = it.producto.descripcion
            if (it.sin_envase) desc = `${it.producto.descripcion} (Sin envase)`
            const precioUnit = it.sin_envase
              ? it.producto.precio_venta + (it.precio_envase_unitario || it.producto.precio_envase || 0)
              : it.producto.precio_venta
            return {
              descripcion: desc,
              cantidad: it.cantidad,
              precioUnitario: precioUnit,
              subtotal: it.subtotal,
              descuentoPromo: it.descuento_promo,
              promoNombre: it.promo_nombre ? formatearPromoTicket(it.promo_nombre) : undefined,
            }
          }),
          subtotal: Math.round(items.reduce((acc, it) => acc + it.subtotal, 0)),
          ajuste: ajuste !== 0 ? { descripcion: descAjuste || 'Ajuste', monto: ajuste, esDescuento: tipoAjuste.startsWith('DESCUENTO') } : null,
          total,
          medioPago: esPagoMixto ? 'Pago Mixto' : (medioPago === 'CUENTA_CORRIENTE' ? 'Cuenta Corriente' : medioPago),
          pagos: pagosTicket,
          pagaCon: !esPagoMixto && medioPago === 'EFECTIVO' ? (pagaCon === '' ? total : pagaConNum) : undefined,
          vuelto: !esPagoMixto && medioPago === 'EFECTIVO' ? (pagaCon === '' ? 0 : vuelto) : undefined,
          kioscoNombre: kiosco?.nombre,
          kioscoDireccion: kiosco?.direccion,
          kioscoTelefono: kiosco?.telefono,
          cajeroNombre: usuario?.nombre,
          clienteNombre: clienteSeleccionado?.nombre || null,
          clienteTelefono: clienteSeleccionado?.telefono || null,
          notas: notasFinal ? `${notasFinal} [GUARDADO OFFLINE]` : '[GUARDADO OFFLINE]',
        }

        toast.success(`Venta guardada offline — ${formatPrecio(total)}. Se sincronizará automáticamente cuando vuelva internet.`, { icon: '💾', duration: 5000 })
        if (!esPagoMixto && medioPago === 'EFECTIVO' && pagaCon !== '' && vuelto > 0) {
          toast(`Vuelto: ${formatPrecio(vuelto)}`, { duration: 5000 })
        }

        completarVentaTabActiva()
        resetForm()
        onVentaCompletada(ticketGenerado)
        onClose()
        procesandoRef.current = false
        setProcesando(false)
      }

      // Si el navegador no tiene conexión a internet, procesar directamente en la cola offline
      if (!navigator.onLine) {
        await registrarVentaEnModoOffline()
        return
      }

      // 1. Insertar la venta
      const { error: ventaError } = await supabase.from('ventas').insert({
        id: ventaId,
        kiosco_id: kioscoId,
        usuario_id: usuario?.id || null,
        sesion_caja_id: sesionActiva?.id || null,
        fecha_hora: ahora,
        total,
        estado: 'COMPLETADA',
        notas: notasParaGuardar,
        sincronizado: true,
      })

      if (ventaError) throw ventaError
      ventaCreadaId = ventaId

      // 1b. Si hay artículos libres ad-hoc, persistirlos en productos con activo: false
      const itemsLibres = items.filter((it) => it.producto.activo === false)
      if (itemsLibres.length > 0) {
        const { error: errorLibres } = await supabase.from('productos').upsert(
          itemsLibres.map((it) => ({
            id: it.producto.id,
            kiosco_id: kioscoId,
            descripcion: it.producto.descripcion,
            precio_costo: 0,
            precio_venta: Math.max(0, it.producto.precio_venta),
            stock_actual: 99999,
            stock_minimo: 0,
            es_favorito: false,
            activo: false,
            fecha_creacion: ahora,
            fecha_actualizacion: ahora,
          })),
          { onConflict: 'id', ignoreDuplicates: true }
        )
        if (errorLibres) {
          if (auditoriaMotivoPrecioActiva()) throw errorLibres
          console.warn('Aviso al persistir artículos libres en catálogo:', errorLibres)
        }
        if (auditoriaMotivoPrecioActiva()) await verificarArticulosLibres(kioscoId, itemsLibres.map(it => ({
          id: it.producto.id, descripcion: it.producto.descripcion, precio_venta: Math.max(0, it.producto.precio_venta),
        })))
      }

      // 2. Insertar detalles de venta
      const detalles = items.map((item, indice) => {
        const subtotalFinal = subtotalesVenta[indice]
        const cant = Math.max(0.001, Number(item.cantidad) || 1)
        const envaseUnitario = item.sin_envase
          ? Math.max(0, Number(item.precio_envase_unitario ?? item.producto.precio_envase) || 0)
          : 0
        const precioVentaBase = Number(item.producto.precio_venta) || 0
        const precioUnitarioCalc = tieneAjuste && cant > 0
          ? Math.round((subtotalFinal / cant) * 100) / 100
          : Math.round(precioVentaBase + envaseUnitario)
        const precioUnitarioEfectivo = isFinite(precioUnitarioCalc) && precioUnitarioCalc >= 0 ? precioUnitarioCalc : 0
        return {
          id: uuidv4(),
          venta_id: ventaId,
          producto_id: item.producto.id,
          cantidad: cant,
          precio_unitario: precioUnitarioEfectivo,
          subtotal: subtotalFinal,
          sin_envase: Boolean(item.sin_envase),
          precio_envase_unitario: envaseUnitario,
          es_devolucion_envase: Boolean(item.es_devolucion_envase),
        }
      })

      let { error: detalleError } = await supabase.from('detalles_venta').insert(detalles)

      // Fallback de resiliencia: si la columna cantidad en Supabase aún es INTEGER (previo a migración)
      if (detalleError && detalleError.message?.includes('invalid input syntax for type integer')) {
        console.warn('detalles_venta.cantidad requiere tipo NUMERIC en Supabase. Aplicando compatibilidad para registrar la venta...')
        const detallesCompat = detalles.map((d) => ({
          ...d,
          cantidad: Math.max(1, Math.round(d.cantidad)),
        }))
        const retryResult = await supabase.from('detalles_venta').insert(detallesCompat)
        detalleError = retryResult.error
      }

      if (detalleError) throw detalleError

      // 3. Insertar pago(s)
      if (esPagoMixto) {
        const pagosInsertar = pagosMixtos.map((p) => ({
          venta_id: ventaId,
          medio_pago: p.medio_pago,
          monto: Math.round(Number(p.monto) || 0),
          referencia: p.medio_pago === 'EFECTIVO' ? null : (referencia || null),
        }))
        const { error: pagoError } = await supabase.from('pagos_venta').insert(pagosInsertar)
        if (pagoError) throw pagoError
      } else {
        const { error: pagoError } = await supabase.from('pagos_venta').insert({
          venta_id: ventaId,
          medio_pago: medioPago,
          monto: Math.round(Number(total) || 0),
          referencia: medioPago === 'EFECTIVO' ? null : (referencia || null),
        })
        if (pagoError) throw pagoError
      }

      // 4. Actualizar stock físico en catálogo y asentar egreso en movimientos_stock
      for (const it of items) {
        if (it.producto.activo === false) continue

        try {
          // Si el producto es un combo, el stock físico reside en sus componentes individuales
          if (it.producto.es_combo) {
            try {
              await useComboStore
                .getState()
                .descontarStockComponentesCombo(
                  it.producto.id,
                  it.cantidad,
                  kioscoId,
                  usuario?.id || null,
                  ventaId
                )
            } catch (errCombo) {
              console.warn(`Error deduciendo componentes del combo ${it.producto.descripcion}:`, errCombo)
            }
            continue
          }

          // Si es un producto estándar, usar RPC atómico para evitar Lost Updates por ventas concurrentes
          try {
            const { error: rpcError } = await supabase.rpc('decrementar_stock', {
              p_producto_id: it.producto.id,
              p_cantidad: it.cantidad
            })
            if (rpcError) throw rpcError
          } catch (errRpc) {
            console.warn('Fallback a stock de carrito por falta de RPC:', errRpc)
            let stockBase = it.producto.stock_actual
            try {
              const { data: pActual } = await supabase
                .from('productos')
                .select('stock_actual')
                .eq('id', it.producto.id)
                .maybeSingle()

              if (pActual && typeof pActual.stock_actual === 'number') {
                stockBase = pActual.stock_actual
              }
            } catch (errSyncStock) {
              console.warn('Fallback a stock de carrito para deducción:', errSyncStock)
            }

            const nuevoStock = Number((stockBase - it.cantidad).toFixed(3))

            await supabase
              .from('productos')
              .update({
                stock_actual: nuevoStock,
                fecha_actualizacion: ahora,
              })
              .eq('id', it.producto.id)
          }

          await supabase.from('movimientos_stock').insert({
            kiosco_id: kioscoId,
            producto_id: it.producto.id,
            tipo: 'EGRESO',
            cantidad: -it.cantidad,
            motivo: 'VENTA',
            notas: `Venta #${ventaId.slice(0, 8).toUpperCase()}`,
            usuario_id: usuario?.id || null,
            fecha: ahora,
          })

          // Descontar por FEFO de los lotes de vencimiento si el producto tiene lotes activos
          try {
            await useLoteStore.getState().descontarStockFEFO(it.producto.id, it.cantidad)
          } catch (errLote) {
            console.warn(`Aviso: deducción de lote FEFO para ${it.producto.descripcion}:`, errLote)
          }
        } catch (errStock) {
          console.warn(`Error al actualizar stock para ${it.producto.descripcion}:`, errStock)
        }
      }

      // Sincronizar de inmediato el stock en la caché local para productos estándar.
      // Los combos ya fueron actualizados por descontarStockComponentesCombo internamente (BUG-01).
      try {
        const cachedProds = getCachedProductos(kioscoId)
        if (cachedProds && cachedProds.length > 0) {
          const itemsMap = new Map<string, number>()
          for (const it of items) {
            if (it.producto.es_combo || it.producto.activo === false) continue
            const actual = itemsMap.get(it.producto.id) || 0
            itemsMap.set(it.producto.id, actual + it.cantidad)
          }
          if (itemsMap.size > 0) {
            const actualizados = cachedProds.map((p) => {
              const qty = itemsMap.get(p.id)
              if (qty !== undefined) {
                return { ...p, stock_actual: Number(((p.stock_actual || 0) - qty).toFixed(3)) }
              }
              return p
            })
            saveCachedProductos(actualizados, kioscoId)
          }
        }
      } catch (cacheErr) {
        console.warn('Error sincronizando stock en memoria local:', cacheErr)
      }

      // 5. Si tiene saldo en Cuenta Corriente, imputar cargo a la ficha del cliente
      if (montoCuentaCorriente > 0 && clienteSeleccionadoId) {
        await imputarCargoVenta(clienteSeleccionadoId, ventaId, montoCuentaCorriente, notasFinal || undefined)
      }

      // 5b. Si ARCA está habilitado y se solicitó factura electrónica, emitirla
      let afipTicketData: TicketData['afip'] = undefined

      if (emitirFiscal && afipConfig?.habilitado && !modoPilotoEstricto) {
        try {
          const resAFIP = await emitirFacturaVenta({
            ventaId,
            total,
            tipoDocCliente: tipoDocReceptor,
            nroDocCliente: tipoDocReceptor !== 99 && nroDocReceptor ? nroDocReceptor.trim() : '0',
            nombreCliente: clienteSeleccionado?.nombre || undefined,
          })

          if (resAFIP) {
            afipTicketData = {
              tipoComprobante: resAFIP.tipo_comprobante,
              tipoComprobanteNombre: `Factura ${resAFIP.letra}`,
              letra: resAFIP.letra,
              puntoVenta: resAFIP.punto_venta,
              nroComprobante: resAFIP.nro_comprobante,
              cae: resAFIP.cae,
              vtoCae: resAFIP.vto_cae,
              qrUrl: resAFIP.qr_url,
              cuitEmisor: resAFIP.cuit_emisor,
              condicionIva: resAFIP.condicion_iva,
              iibb: resAFIP.iibb,
              inicioActividades: resAFIP.inicio_actividades,
              tipoDocCliente: resAFIP.tipo_doc_cliente,
              nroDocCliente: resAFIP.nro_doc_cliente && resAFIP.nro_doc_cliente !== '0' ? resAFIP.nro_doc_cliente : undefined,
            }
          }
        } catch (errAFIP) {
          console.error('Error emitiendo comprobante ARCA:', errAFIP)
          toast.error(`Venta guardada, pero ocurrió un problema con ARCA: ${errAFIP instanceof Error ? errAFIP.message : 'Error desconocido'}`)
        }
      }

      // 6. Armar datos de ticket para comprobante térmico / digital
      const pagosTicket = esPagoMixto
        ? pagosMixtos.map((p) => ({ medioPago: p.medio_pago, monto: p.monto }))
        : [{ medioPago: medioPago === 'CUENTA_CORRIENTE' ? 'Cuenta Corriente' : medioPago, monto: total }]

      const ticketGenerado: TicketData = {
        ventaId,
        fecha: ahora,
        items: items.map((it) => {
          let desc = it.producto.descripcion
          if (it.sin_envase) {
            desc = `${it.producto.descripcion} (Sin envase)`
          }
          const precioUnit = it.sin_envase
            ? it.producto.precio_venta + (it.precio_envase_unitario || it.producto.precio_envase || 0)
            : it.producto.precio_venta
          return {
            descripcion: desc,
            cantidad: it.cantidad,
            precioUnitario: precioUnit,
            subtotal: it.subtotal,
            descuentoPromo: it.descuento_promo,
            promoNombre: it.promo_nombre ? formatearPromoTicket(it.promo_nombre) : undefined,
          }
        }),
        subtotal,
        ajuste: tieneAjuste
          ? {
              descripcion: descripcionAjuste() || 'Ajuste',
              monto: ajuste,
              esDescuento: tipoAjuste.startsWith('DESCUENTO'),
            }
          : null,
        total,
        medioPago: esPagoMixto
          ? 'Pago Mixto'
          : (medioPago === 'CUENTA_CORRIENTE' ? 'Cuenta Corriente' : medioPago),
        pagos: pagosTicket,
        pagaCon: !esPagoMixto && medioPago === 'EFECTIVO' ? (pagaCon === '' ? total : pagaConNum) : undefined,
        vuelto: !esPagoMixto && medioPago === 'EFECTIVO' ? (pagaCon === '' ? 0 : vuelto) : undefined,
        kioscoNombre: kiosco?.nombre,
        kioscoDireccion: kiosco?.direccion,
        kioscoTelefono: kiosco?.telefono,
        cajeroNombre: usuario?.nombre,
        clienteNombre: clienteSeleccionado?.nombre || null,
        clienteTelefono: clienteSeleccionado?.telefono || null,
        notas: notasFinal,
        afip: afipTicketData,
      }

      toast.success(
        esPagoMixto
          ? `Venta con Pago Mixto registrada — ${formatPrecio(total)}`
          : medioPago === 'CUENTA_CORRIENTE'
          ? `Venta a cuenta corriente registrada — ${formatPrecio(total)}`
          : `Venta registrada — ${formatPrecio(total)}`
      )
      if (!esPagoMixto && medioPago === 'EFECTIVO' && pagaCon !== '' && vuelto > 0) {
        toast(`Vuelto: ${formatPrecio(vuelto)}`, { duration: 5000 })
      }

      completarVentaTabActiva()
      resetForm()
      onVentaCompletada(ticketGenerado)
      onClose()

      // Mantener actualizado el arqueo y balance de caja en memoria
      if (sesionActiva?.id) {
        useCajaStore.getState().cargarResumenSesion(sesionActiva.id).catch((err) => {
          console.warn('Aviso sincronizando resumen de caja post-venta:', err)
        })
      }
    } catch (error) {
      console.error('Error al registrar venta:', error)

      // Extraer mensaje descriptivo real del error (PostgrestError, Error nativo o string)
      const errObj = error as any
      const rawMsg =
        errObj?.message ||
        errObj?.error_description ||
        errObj?.details ||
        (error instanceof Error ? error.message : typeof error === 'string' ? error : '')

      let msg = 'No se pudo registrar la venta.'
      const lower = (rawMsg || '').toLowerCase()
      if (
        lower.includes('failed to fetch') ||
        lower.includes('network') ||
        lower.includes('conexión') ||
        lower.includes('fetch')
      ) {
        msg = 'Problema de conexión con el servidor. Verificá internet e intentá nuevamente.'
      } else if (rawMsg) {
        msg = `No se pudo registrar la venta: ${rawMsg}`
      }

      // Si falló por desconexión de red antes de impactar en Supabase, registrar en cola offline
      if (!ventaCreadaId && (
        lower.includes('failed to fetch') ||
        lower.includes('network') ||
        lower.includes('conexión') ||
        lower.includes('fetch') ||
        !navigator.onLine
      )) {
        console.warn('Fallo de red detectado al cobrar. Derivando a cola offline local...')
        if (registrarVentaEnModoOffline) {
          try {
            await registrarVentaEnModoOffline()
          } catch (offlineErr) {
            console.error('Error guardando venta offline:', offlineErr)
            toast.error('No se pudo guardar la venta en modo offline.')
          }
          return
        }
      }

      // Rollback de venta incompleta para evitar datos huérfanos o corruptos
      if (ventaCreadaId) {
        try {
          await supabase.from('detalles_venta').delete().eq('venta_id', ventaCreadaId)
          await supabase.from('pagos_venta').delete().eq('venta_id', ventaCreadaId)

          // BUG-13: También limpiar movimientos_stock y restaurar stock_actual
          // para que el stock no quede decrementado tras una venta que se anuló por error.
          const ventaRef = ventaCreadaId.slice(0, 8).toUpperCase()
          await supabase
            .from('movimientos_stock')
            .delete()
            .like('notas', `Venta #${ventaRef}%`)

          // Restaurar stock_actual por cada producto estándar que se dedujo
          for (const it of items) {
            if (it.producto.activo === false) continue
            try {
              if (it.producto.es_combo) {
                const componentes = useComboStore.getState().obtenerComponentesDeCombo(it.producto.id)
                for (const comp of componentes) {
                  const qtyRestaurar = comp.cantidad * it.cantidad
                  const { data: pCompActual } = await supabase
                    .from('productos')
                    .select('stock_actual')
                    .eq('id', comp.componente_producto_id)
                    .maybeSingle()
                  if (pCompActual && typeof pCompActual.stock_actual === 'number') {
                    await supabase
                      .from('productos')
                      .update({ stock_actual: Number((pCompActual.stock_actual + qtyRestaurar).toFixed(3)) })
                      .eq('id', comp.componente_producto_id)
                  }
                }
              } else {
                const { data: pActual } = await supabase
                  .from('productos')
                  .select('stock_actual')
                  .eq('id', it.producto.id)
                  .maybeSingle()
                if (pActual && typeof pActual.stock_actual === 'number') {
                  await supabase
                    .from('productos')
                    .update({ stock_actual: Number((pActual.stock_actual + it.cantidad).toFixed(3)) })
                    .eq('id', it.producto.id)
                }
              }
            } catch (errRollStock) {
              console.warn(`Aviso restaurando stock de ${it.producto.descripcion} en rollback:`, errRollStock)
            }
          }

          const { data: delVenta } = await supabase.from('ventas').delete().eq('id', ventaCreadaId).select()
          // Si el delete no eliminó filas (por políticas RLS), marcarla de inmediato como ANULADA
          if (!delVenta || delVenta.length === 0) {
            await supabase.from('ventas').update({
              estado: 'ANULADA',
              notas: `Registro cancelado por error: ${rawMsg || 'Error inesperado'}`,
            }).eq('id', ventaCreadaId)
          }
        } catch (cleanupErr) {
          console.warn('Error en rollback de venta fallida:', cleanupErr)
        }
      }

      toast.error(msg, { duration: 6000 })
    } finally {
      procesandoRef.current = false
      setProcesando(false)
    }
  }

  const resetForm = () => {
    setEsPagoMixto(false)
    setPagosMixtos([])
    setMedioPago('EFECTIVO')
    setPagaCon('')
    setReferencia('')
    setClienteSeleccionadoId('')
    setBusquedaCliente('')
    setEmitirFiscal(false)
    setTipoDocReceptor(99)
    setNroDocReceptor('')
  }

  // Billetes rápidos para efectivo
  const billetesRapidos = [1000, 2000, 5000, 10000, 20000, 50000]

  return (
    <Modal
      isOpen={isOpen}
      onClose={() => {
        if (!procesando) onClose()
      }}
      title="Cobrar"
      subtitle="Seleccioná el medio de pago, verificá el vuelto y confirmá el cobro."
      size="2xl"
      adaptive
      maxWidthRem={68}
      footer={
        <Button
          size="md"
          fullWidth
          variant="success"
          onClick={confirmarVenta}
          disabled={!cobroGuardado && (!puedeConfirmar || politicaNoDisponible || faltaCheckoutSeguro || (requierePinSupervisor && esperaPin > 0))}
          loading={procesando}
        >
          {cobroGuardado ? 'Recuperar cobro guardado' : emitirFiscal ? 'Confirmar y Facturar ARCA' : 'Confirmar y Cobrar'}
        </Button>
      }
    >
      <div className="adaptive-modal-stack">
        {faltaCheckoutSeguro && <p role="alert" className="text-xs font-semibold text-red-600 dark:text-red-300">Este descuento necesita autorización. Habilitá el cobro transaccional en el despliegue para continuar.</p>}
        {requierePinSupervisor && esperaPin > 0 && <p role="status" className="text-xs font-semibold text-amber-600 dark:text-amber-300">Podés reintentar el PIN en {esperaPin} s</p>}
        {politicaNoDisponible && <div className="flex items-center justify-between gap-2 text-xs text-amber-600 dark:text-amber-300"><span role="status">{politicaSupervisor.error ? 'No se pudo verificar el umbral de descuento' : 'Verificando descuento…'}</span><RefreshButton label="Reintentar política de descuento" refreshing={politicaSupervisor.cargando} onClick={politicaSupervisor.reintentar} /></div>}
        {requierePinSupervisor && <label className="block text-xs font-semibold dark:text-gray-200">PIN del supervisor (descuento mayor al {umbralSupervisor}%)<input aria-label="PIN del supervisor" type="password" inputMode="numeric" autoComplete="off" maxLength={6} value={pinSupervisor} disabled={procesando} onChange={event => setPinSupervisor(event.target.value)} className="mt-1 w-full rounded-xl border border-indigo-300 dark:border-indigo-700 bg-white dark:bg-gray-900/50 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-indigo-500/30" /></label>}
        {cobroGuardado && <p role="status" className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 p-2.5 text-xs sm:text-sm text-amber-800 dark:text-amber-300">Este ticket ya tiene un cobro guardado. Se recuperarán los importes, medios de pago y cliente originales. Los cambios en este formulario no los reemplazan. No vuelvas a cobrar; la factura se emite desde Tickets Emitidos después de confirmar.</p>}

        <div className="grid grid-cols-1 md:grid-cols-2 adaptive-modal-grid items-start">
          {/* Columna izquierda: Total, Modalidad, Medios de pago y Comprobante */}
          <div className="adaptive-modal-stack min-w-0">
            {/* Total y Desglose */}
            <div className="adaptive-modal-card bg-indigo-50/80 dark:bg-indigo-900/30 rounded-xl space-y-0.5 border border-indigo-200 dark:border-indigo-800/60">
              {tieneAjuste && (
                <div className="flex justify-between items-center gap-2 text-xs text-gray-600 dark:text-gray-300 pb-1 border-b border-indigo-100 dark:border-indigo-800/40">
                  <span>Subtotal: {formatPrecio(subtotal)}</span>
                  <span className={tipoAjuste.startsWith('DESCUENTO') ? 'text-emerald-600 dark:text-emerald-400 font-semibold' : 'text-blue-600 dark:text-blue-400 font-semibold'}>
                    {descripcionAjuste()} ({tipoAjuste.startsWith('DESCUENTO') ? '-' : '+'}{formatPrecio(Math.abs(ajuste))})
                  </span>
                </div>
              )}
              <div className="flex items-baseline justify-between gap-2 pt-0.5">
                <p className="text-[11px] uppercase tracking-wider text-indigo-700 dark:text-indigo-300 font-bold">Total a cobrar</p>
                <p className="text-2xl font-black text-indigo-950 dark:text-white tracking-tight tabular-nums">{formatPrecio(total)}</p>
              </div>
            </div>

            {/* Selector Modalidad: Pago Simple vs Pago Mixto */}
            <div className="flex bg-gray-100 dark:bg-gray-900/70 p-1 rounded-xl gap-1 border border-gray-200 dark:border-gray-600">
              <button
                type="button"
                onClick={() => setEsPagoMixto(false)}
                className={`flex-1 py-1.5 px-2.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  !esPagoMixto
                    ? 'bg-white dark:bg-indigo-700 text-indigo-700 dark:text-white shadow-xs dark:border dark:border-indigo-400/80'
                    : 'text-gray-600 dark:text-gray-300 hover:text-gray-900 dark:hover:text-white dark:hover:bg-gray-800/80'
                }`}
              >
                Un solo medio
              </button>
              <button
                type="button"
                onClick={activarPagoMixto}
                className={`flex-1 py-1.5 px-2.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  esPagoMixto
                    ? 'bg-white dark:bg-indigo-700 text-indigo-700 dark:text-white shadow-xs dark:border dark:border-indigo-400/80'
                    : 'text-gray-600 dark:text-gray-300 hover:text-gray-900 dark:hover:text-white dark:hover:bg-gray-800/80'
                }`}
              >
                Dividir pago (dos medios)
              </button>
            </div>

            {/* Medio de pago - Pago Simple */}
            {!esPagoMixto && (
              <div>
                <label className="block text-xs font-semibold text-gray-700 dark:text-gray-200 mb-1">Medio de pago</label>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                  {MEDIOS_PAGO.map((mp) => (
                    <button
                      key={mp.valor}
                      type="button"
                      onClick={() => setMedioPago(mp.valor)}
                      className={`flex items-center justify-center px-2 py-2 rounded-xl border-2 text-xs font-semibold min-h-[38px] active:scale-95 transition-all cursor-pointer ${
                        mp.valor === 'CUENTA_CORRIENTE' ? 'col-span-2 sm:col-span-1' : ''
                      } ${
                        medioPago === mp.valor
                          ? 'border-indigo-500 dark:border-indigo-300 bg-indigo-50 dark:bg-indigo-800/90 text-indigo-700 dark:text-white shadow-xs'
                          : 'border-gray-300 dark:border-gray-500/85 dark:bg-gray-800/95 text-gray-700 dark:text-gray-100 hover:border-gray-400 dark:hover:border-gray-400 dark:hover:bg-gray-700'
                      }`}
                    >
                      {mp.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Desglose de Líneas - Pago Mixto */}
            {esPagoMixto && (
              <div className="adaptive-modal-card adaptive-modal-stack bg-gray-50/80 dark:bg-gray-800/60 rounded-xl border border-gray-300 dark:border-gray-700">
                <div className="flex justify-between items-center">
                  <span className="text-xs font-bold text-gray-700 dark:text-gray-300">
                    Líneas de Pago ({pagosMixtos.length}/4)
                  </span>
                  <span
                    className={`text-xs font-bold px-2 py-0.5 rounded-full ${
                      saldoRestanteMixto === 0
                        ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                        : saldoRestanteMixto > 0
                        ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                        : 'bg-red-100 text-red-800 dark:bg-red-950/60 dark:text-red-300'
                    }`}
                  >
                    {saldoRestanteMixto === 0
                      ? 'Total cubierto'
                      : saldoRestanteMixto > 0
                      ? `Faltan ${formatPrecio(saldoRestanteMixto)}`
                      : `Excede por ${formatPrecio(Math.abs(saldoRestanteMixto))}`}
                  </span>
                </div>

                <div className="space-y-1.5">
                  {pagosMixtos.map((linea) => (
                    <div
                      key={linea.id}
                      className="flex items-center gap-1.5 p-1.5 bg-white dark:bg-gray-800 rounded-lg border border-gray-300 dark:border-gray-700 shadow-xs"
                    >
                      <select
                        value={linea.medio_pago}
                        onChange={(e) => actualizarLineaPagoMixto(linea.id, 'medio_pago', e.target.value as MedioPago)}
                        className="w-1/2 px-2 py-1 rounded-lg border border-gray-300 dark:border-gray-600 bg-gray-50 dark:bg-gray-900 text-xs font-medium text-gray-900 dark:text-gray-100 focus:ring-1 focus:ring-indigo-500"
                      >
                        {MEDIOS_PAGO.map((mp) => (
                          <option key={mp.valor} value={mp.valor}>
                            {mp.label}
                          </option>
                        ))}
                      </select>

                      <div className="relative flex-1">
                        <span className="absolute left-2 top-1/2 -translate-y-1/2 text-xs text-gray-400 font-bold">$</span>
                        <input
                          type="text"
                          inputMode="numeric"
                          value={linea.monto || ''}
                          onChange={(e) => {
                            const val = e.target.value.replace(/[^0-9]/g, '')
                            actualizarLineaPagoMixto(linea.id, 'monto', val)
                          }}
                          placeholder="0"
                          className="w-full pl-5 pr-2 py-1 text-xs font-bold text-gray-900 dark:text-gray-100 bg-gray-50 dark:bg-gray-900 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-1 focus:ring-indigo-500 text-right tabular-nums"
                        />
                      </div>

                      <button
                        type="button"
                        onClick={() => llenarSaldoRestanteEnLinea(linea.id)}
                        title="Asignar el saldo restante a esta línea"
                        className="px-2 py-1 text-[11px] font-semibold text-indigo-600 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-900/30 hover:bg-indigo-100 dark:hover:bg-indigo-900/50 rounded-lg whitespace-nowrap cursor-pointer"
                      >
                        Resto
                      </button>

                      {pagosMixtos.length > 1 && (
                        <button
                          type="button"
                          onClick={() => eliminarLineaPagoMixto(linea.id)}
                          className="p-1 text-red-500 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-lg cursor-pointer transition-colors"
                          title="Quitar línea"
                        >
                          ✕
                        </button>
                      )}
                    </div>
                  ))}
                </div>

                {pagosMixtos.length < 4 && (
                  <button
                    type="button"
                    onClick={agregarLineaPagoMixto}
                    className="w-full py-1.5 border border-dashed border-gray-300 dark:border-gray-600 hover:border-indigo-500 dark:hover:border-indigo-400 rounded-lg text-xs font-medium text-gray-600 dark:text-gray-400 hover:text-indigo-600 dark:hover:text-indigo-400 transition-colors cursor-pointer"
                  >
                    + Agregar otro medio de pago
                  </button>
                )}
              </div>
            )}

            {/* Selector de Comprobante: Ticket Interno vs Factura ARCA */}
            <div className="adaptive-modal-card adaptive-modal-stack rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50/70 dark:bg-gray-800/60">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-gray-700 dark:text-gray-300">
                  Tipo de Comprobante
                </span>
                <span className={`text-[10px] px-2 py-0.5 rounded-full font-semibold ${
                  !afipConfig?.habilitado
                    ? 'bg-gray-200 text-gray-600 dark:bg-gray-700 dark:text-gray-400'
                    : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                }`}>
                  {!afipConfig?.habilitado
                    ? 'ARCA Deshabilitada'
                    : 'ARCA Producción'}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => setEmitirFiscal(false)}
                  className={`px-2.5 py-1.5 rounded-xl border text-xs font-bold transition-all text-left flex items-center justify-between gap-2 cursor-pointer ${
                    !emitirFiscal
                      ? 'border-indigo-300 dark:border-indigo-300 bg-indigo-50/90 dark:bg-indigo-800/90 text-indigo-800 dark:text-white shadow-2xs'
                      : 'border-gray-300 dark:border-gray-500 bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700'
                  }`}
                >
                  <span>Ticket Interno (X)</span>
                  {!emitirFiscal && <span className="w-2 h-2 rounded-full bg-indigo-600 dark:bg-indigo-200 shrink-0"></span>}
                </button>

                <button
                  type="button"
                  disabled={!afipConfig?.habilitado}
                  onClick={() => {
                    if (!afipConfig?.habilitado) {
                      toast.error('La facturación electrónica ARCA no está habilitada en Configuración')
                      return
                    }
                    setEmitirFiscal(true)
                  }}
                  title={
                    !afipConfig?.habilitado
                      ? 'La facturación fiscal no está habilitada. Podés activarla en Configuración > Facturación ARCA'
                      : undefined
                  }
                  className={`px-2.5 py-1.5 rounded-xl border text-xs font-bold transition-all text-left flex items-center justify-between gap-2 ${
                    !afipConfig?.habilitado
                      ? 'border-gray-200 dark:border-gray-700/60 bg-gray-100/70 dark:bg-gray-800/30 text-gray-400 dark:text-gray-500 opacity-60 cursor-not-allowed'
                      : emitirFiscal
                      ? 'border-blue-300 dark:border-blue-700 bg-blue-50/90 dark:bg-blue-950/50 text-blue-800 dark:text-blue-200 shadow-2xs cursor-pointer'
                      : 'border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-700/50 cursor-pointer'
                  }`}
                >
                  <span>Factura ARCA</span>
                  {emitirFiscal && afipConfig?.habilitado && <span className="w-2 h-2 rounded-full bg-blue-600 shrink-0"></span>}
                </button>
              </div>

              {emitirFiscal && afipConfig?.habilitado && (
                <div className="pt-2 border-t border-blue-200/60 dark:border-blue-800/40 space-y-2 text-xs">
                  <div>
                    <label className="block text-[11px] font-medium text-blue-900 dark:text-blue-300 mb-1">
                      Identificación del Receptor
                    </label>
                    <div className="grid grid-cols-3 gap-1 p-1 bg-gray-100 dark:bg-gray-900/70 rounded-lg border border-blue-200/70 dark:border-blue-800/50">
                      <button
                        type="button"
                        onClick={() => {
                          setTipoDocReceptor(99)
                          setNroDocReceptor('')
                        }}
                        className={`py-1 px-2 rounded-md font-medium text-xs transition-all text-center cursor-pointer ${
                          tipoDocReceptor === 99
                            ? 'bg-blue-600 text-white shadow-xs font-semibold'
                            : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-gray-200 hover:bg-white dark:hover:bg-gray-800'
                        }`}
                      >
                        Consumidor Final
                      </button>
                      <button
                        type="button"
                        onClick={() => setTipoDocReceptor(96)}
                        className={`py-1 px-2 rounded-md font-medium text-xs transition-all text-center cursor-pointer ${
                          tipoDocReceptor === 96
                            ? 'bg-blue-600 text-white shadow-xs font-semibold'
                            : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-gray-200 hover:bg-white dark:hover:bg-gray-800'
                        }`}
                      >
                        DNI
                      </button>
                      <button
                        type="button"
                        onClick={() => setTipoDocReceptor(80)}
                        className={`py-1 px-2 rounded-md font-medium text-xs transition-all text-center cursor-pointer ${
                          tipoDocReceptor === 80
                            ? 'bg-blue-600 text-white shadow-xs font-semibold'
                            : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-gray-200 hover:bg-white dark:hover:bg-gray-800'
                        }`}
                      >
                        CUIT
                      </button>
                    </div>
                  </div>

                  {tipoDocReceptor !== 99 && (
                    <div>
                      <label className="block text-[11px] font-medium text-blue-900 dark:text-blue-300 mb-1">
                        Número de {tipoDocReceptor === 96 ? 'DNI (7 u 8 dígitos)' : 'CUIT (11 dígitos)'}
                      </label>
                      <input
                        type="text"
                        inputMode="numeric"
                        autoFocus
                        value={nroDocReceptor}
                        onChange={(e) => setNroDocReceptor(e.target.value.replace(/[^\d-]/g, ''))}
                        placeholder={tipoDocReceptor === 96 ? 'Ej: 35123456' : 'Ej: 20-35123456-8'}
                        className="w-full px-3 py-1.5 rounded-lg border border-blue-300 dark:border-blue-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 text-xs focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none transition-all placeholder:text-gray-400 dark:placeholder:text-gray-500"
                      />
                      {nroDocReceptor.trim().length > 0 && (() => {
                        const val = validarDocumentoArgentino(nroDocReceptor, tipoDocReceptor)
                        return (
                          <div className="mt-1 flex items-center gap-1.5">
                            {val.valido ? (
                              <span className="text-[11px] text-emerald-600 dark:text-emerald-400 font-semibold flex items-center gap-1">
                                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500"></span>
                                {tipoDocReceptor === 80 ? 'CUIT Válido (Módulo 11 OK)' : 'DNI Válido'}
                              </span>
                            ) : (
                              <span className="text-[11px] text-red-600 dark:text-red-400 font-medium flex items-center gap-1">
                                <span className="w-1.5 h-1.5 rounded-full bg-red-500"></span>
                                {val.mensaje}
                              </span>
                            )}
                          </div>
                        )
                      })()}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Columna derecha: Calculadora de vuelto, Cliente para fiado o Referencia */}
          <div className="adaptive-modal-stack min-w-0">
            {/* Efectivo: calculadora de vuelto (Solo en Pago Simple con Efectivo) */}
            {!esPagoMixto && medioPago === 'EFECTIVO' && (
              <div className="adaptive-modal-card adaptive-modal-stack rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50/70 dark:bg-gray-800/50">
                <Input
                  label="¿Con cuánto paga el cliente? *"
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  value={pagaCon}
                  onChange={handlePagaConChange}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && puedeConfirmar && !procesando) {
                      e.preventDefault()
                      confirmarVenta()
                    }
                  }}
                  placeholder={`Ingresá monto o tocá "Paga justo" (${formatPrecio(total)})`}
                  autoFocus={typeof window !== 'undefined' && window.innerWidth >= 1024}
                />

                {/* Billetes rápidos */}
                <div className="grid grid-cols-3 sm:grid-cols-4 gap-1.5">
                  {billetesRapidos.map((billete) => (
                    <button
                      key={billete}
                      type="button"
                      onClick={() => setPagaCon(billete.toString())}
                      className={`px-2 py-2 min-h-[36px] rounded-xl border text-xs font-bold tabular-nums active:scale-95 transition-all cursor-pointer ${
                        pagaConNum === billete
                          ? 'border-indigo-500 dark:border-indigo-300 bg-indigo-50 dark:bg-indigo-800/90 text-indigo-700 dark:text-white shadow-xs ring-1 ring-indigo-500/40'
                          : 'border-gray-300 dark:border-gray-500/85 text-gray-700 dark:text-gray-100 hover:border-gray-400 dark:hover:border-gray-400 bg-white dark:bg-gray-800 hover:bg-gray-50 dark:hover:bg-gray-700'
                      }`}
                    >
                      {formatPrecio(billete)}
                    </button>
                  ))}
                  {/* Monto exacto */}
                  <button
                    type="button"
                    onClick={() => setPagaCon(Math.round(total).toString())}
                    className="col-span-3 sm:col-span-2 px-3 py-2 min-h-[36px] rounded-xl border border-emerald-300 dark:border-emerald-400/90 text-xs font-bold text-emerald-700 dark:text-emerald-50 bg-emerald-50 dark:bg-emerald-900/90 hover:bg-emerald-100 dark:hover:bg-emerald-800 active:scale-95 transition-all cursor-pointer"
                  >
                    Paga justo
                  </button>
                </div>

                {/* Aviso obligatorio para evitar cobro accidental sin ingresar monto */}
                {!pagaConIngresado && (
                  <div
                    role="status"
                    className="text-center py-2 px-3 rounded-xl border bg-amber-50/90 dark:bg-amber-950/50 border-amber-300 dark:border-amber-500/70 text-xs font-medium text-amber-900 dark:text-amber-100"
                  >
                    Ingresá con cuánto paga el cliente o tocá <strong>Paga justo</strong> para habilitar el cobro.
                  </div>
                )}

                {/* Vuelto proporcionado y legible */}
                {pagaConIngresado && (
                  <div className={`text-center py-2 px-3 rounded-xl border ${
                    pagaConNum >= totalRedondeado
                      ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-700'
                      : 'bg-red-50 dark:bg-red-950/40 border-red-300 dark:border-red-700'
                  }`}>
                    {pagaConNum >= totalRedondeado ? (
                      <>
                        <p className="text-[11px] uppercase tracking-wider text-emerald-700 dark:text-emerald-200 font-bold">
                          {vuelto === 0 ? 'Cobro exacto (sin vuelto)' : 'Su Vuelto a Entregar:'}
                        </p>
                        <p className="text-2xl font-black text-emerald-600 dark:text-emerald-300 tabular-nums mt-0.5">
                          {formatPrecio(vuelto)}
                        </p>
                      </>
                    ) : (
                      <>
                        <p className="text-[11px] uppercase tracking-wider text-red-700 dark:text-red-200 font-bold">
                          Falta dinero para cubrir el total:
                        </p>
                        <p className="text-xl font-bold text-red-600 dark:text-red-300 tabular-nums mt-0.5">
                          Faltan {formatPrecio(totalRedondeado - pagaConNum)}
                        </p>
                      </>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Panel de Cliente para Fiar / Cuenta Corriente */}
            {((!esPagoMixto && medioPago === 'CUENTA_CORRIENTE') || tieneCuentaCorrienteEnMixto) && (
              <div className="adaptive-modal-card adaptive-modal-stack bg-gray-50/80 dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-xl">
                <div className="flex justify-between items-center">
                  <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300">
                    Seleccionar Cliente para fiar / imputar deuda *
                  </label>
                </div>

                {!clienteSeleccionado && (
                  <input
                    type="text"
                    placeholder="Buscar cliente por nombre o DNI..."
                    value={busquedaCliente}
                    onChange={(e) => setBusquedaCliente(e.target.value)}
                    className="w-full px-3 py-1.5 text-xs rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 placeholder-gray-400"
                  />
                )}

                {!clienteSeleccionado && (
                  <>
                    {clientesFiltrados.length === 0 ? (
                      <div className="text-center py-3 text-xs text-gray-400 dark:text-gray-500">
                        {clientes.length === 0
                          ? 'Aún no hay clientes registrados. Podés dar de alta clientes en la sección Clientes.'
                          : 'No se encontraron clientes coincidentes con la búsqueda.'}
                      </div>
                    ) : (
                      <div className="max-h-40 overflow-y-auto space-y-1.5 pr-0.5">
                        {clientesFiltrados.map((cli) => {
                          const isSelected = cli.id === clienteSeleccionadoId
                          return (
                            <button
                              key={cli.id}
                              type="button"
                              onClick={() => {
                                setClienteSeleccionadoId(cli.id)
                              }}
                              className={`w-full text-left p-2 rounded-lg border text-xs transition-all flex items-center justify-between cursor-pointer ${
                                isSelected
                                  ? 'border-indigo-500 bg-indigo-50 dark:bg-indigo-950/30 text-indigo-900 dark:text-indigo-200 font-semibold shadow-xs'
                                  : 'border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700'
                              }`}
                            >
                              <div>
                                <p className="font-semibold text-gray-900 dark:text-gray-100">{cli.nombre}</p>
                                {cli.dni_cuit && <p className="text-[10px] text-gray-400">DNI/CUIT: {cli.dni_cuit}</p>}
                              </div>
                              <div className="text-right flex-shrink-0 ml-2">
                                <p
                                  className={`font-bold tabular-nums ${
                                    cli.saldo_deudor > 0
                                      ? 'text-amber-600 dark:text-amber-400'
                                      : 'text-emerald-600 dark:text-emerald-400'
                                  }`}
                                >
                                  Debe: {formatPrecio(cli.saldo_deudor)}
                                </p>
                                {cli.limite_credito > 0 ? (
                                  <p className="text-[10px] text-gray-400">Límite: {formatPrecio(cli.limite_credito)}</p>
                                ) : (
                                  <p className="text-[10px] text-gray-400">Sin límite</p>
                                )}
                              </div>
                            </button>
                          )
                        })}
                      </div>
                    )}
                  </>
                )}

                {clienteSeleccionado && (
                  <div className="pt-1.5 border-t border-gray-300 dark:border-gray-700 text-xs space-y-1.5">
                    <div className="flex justify-between items-center">
                      <div>
                        <span className="text-gray-500 dark:text-gray-400">Cliente: </span>
                        <span className="font-bold text-gray-900 dark:text-gray-100">{clienteSeleccionado.nombre}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setClienteSeleccionadoId('')
                        }}
                        className="text-[11px] text-red-500 hover:underline cursor-pointer"
                      >
                        Cambiar
                      </button>
                    </div>

                    <div className="pt-1 space-y-1">
                      <div className="flex justify-between">
                        <span className="text-gray-500 dark:text-gray-400">Saldo deudor actual:</span>
                        <span className="font-medium text-gray-800 dark:text-gray-200 tabular-nums">
                          {formatPrecio(clienteSeleccionado.saldo_deudor)}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-gray-500 dark:text-gray-400">Nuevo saldo estimado:</span>
                        <span className="font-bold text-indigo-600 dark:text-indigo-400 tabular-nums">
                          {formatPrecio(
                            (clienteSeleccionado.saldo_deudor || 0) +
                              (esPagoMixto
                                ? pagosMixtos.filter((p) => p.medio_pago === 'CUENTA_CORRIENTE').reduce((acc, p) => acc + p.monto, 0)
                                : total)
                          )}
                        </span>
                      </div>
                      {(clienteSeleccionado.limite_credito || 0) > 0 &&
                        (clienteSeleccionado.saldo_deudor || 0) +
                          (esPagoMixto
                            ? pagosMixtos.filter((p) => p.medio_pago === 'CUENTA_CORRIENTE').reduce((acc, p) => acc + p.monto, 0)
                            : total) >
                          clienteSeleccionado.limite_credito && (
                          <div className="p-2 rounded bg-amber-50 dark:bg-amber-900/30 border border-amber-200 dark:border-amber-800 text-[11px] text-amber-800 dark:text-amber-300 font-medium">
                            Atención: El nuevo saldo superará el límite de crédito ({formatPrecio(clienteSeleccionado.limite_credito)}).
                          </div>
                        )}
                    </div>

                    <label className="mt-2 flex items-center gap-2 p-2 rounded-xl border border-amber-300 dark:border-amber-500/70 bg-amber-50/90 dark:bg-amber-950/45 text-xs font-semibold text-amber-950 dark:text-amber-100 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={clienteFiadoConfirmado}
                        onChange={(e) => setClienteFiadoConfirmado(e.target.checked)}
                        className="w-4 h-4 rounded accent-amber-600 cursor-pointer"
                      />
                      <span>
                        Confirmo cargar esta deuda en la cuenta de <strong>{clienteSeleccionado.nombre}</strong>
                      </span>
                    </label>
                  </div>
                )}
              </div>
            )}

            {/* Otros medios o Pago Mixto: referencia opcional + verificación de pago */}
            {((!esPagoMixto && medioPago !== 'EFECTIVO') || esPagoMixto) && (
              <div className="adaptive-modal-card adaptive-modal-stack rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50/70 dark:bg-gray-800/50">
                <Input
                  label="Referencia (opcional)"
                  placeholder={!esPagoMixto && medioPago === 'TARJETA' ? 'Últimos 4 dígitos' : 'Nro de operación o notas'}
                  value={referencia}
                  onChange={(e) => setReferencia(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && puedeConfirmar && !procesando) {
                      e.preventDefault()
                      confirmarVenta()
                    }
                  }}
                />
                {requiereVerificacionDigital && (
                  <label className="flex items-center gap-2.5 p-2.5 rounded-xl border border-indigo-300 dark:border-indigo-400/80 bg-indigo-50/85 dark:bg-indigo-900/60 text-xs font-semibold text-indigo-950 dark:text-indigo-50 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={pagoDigitalVerificado}
                      onChange={(e) => setPagoDigitalVerificado(e.target.checked)}
                      className="w-4 h-4 rounded accent-indigo-600 cursor-pointer shrink-0"
                    />
                    <span>
                      Verifiqué el cobro por <strong>{MEDIOS_PAGO.find((m) => m.valor === medioPago)?.label}</strong> por{' '}
                      <strong className="tabular-nums">{formatPrecio(total)}</strong>
                    </span>
                  </label>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </Modal>
  )
}
