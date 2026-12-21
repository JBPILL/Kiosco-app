import { useState, useEffect, useRef, useMemo } from 'react'
import { Modal } from '../ui/Modal'
import { prepararContenedoresImpresion } from '../../lib/ticketPrintAncestors'
import { formatPrecio, formatFecha, formatNumero, formatearPromoTicket } from '../../lib/utils'
import { generarImagenQRAFIP } from '../../lib/afipQR'
import { imprimirTicketEscPosDirecto, isWebSerialSupported } from '../../lib/escposPrinter'
import { getAnchoTicketGuardado, guardarAnchoTicket, type AnchoPapelTicket } from '../../lib/ticketPreferences'
import {
  validarTicketFiscalAutorizado,
  type TicketAfipData,
} from '../../lib/fiscalTicketValidator'
import { BarcodeSvg } from '../../lib/barcodeSvg'
import { IconExportar } from '../ui/Icons'
import {
  formatAlicuotaIvaLabel,
  formatFiscalDateAr,
} from '../../../supabase/functions/_shared/fiscalCanonicalRepresentation'
import toast from 'react-hot-toast'

export type { TicketAfipData }

export interface TicketItem {
  descripcion: string
  cantidad: number
  precioUnitario: number
  subtotal: number
  descuentoPromo?: number
  promoNombre?: string
}

export interface TicketData {
  ventaId: string
  fecha: string
  items: TicketItem[]
  subtotal: number
  ajuste?: {
    descripcion: string
    monto: number
    esDescuento: boolean
  } | null
  total: number
  medioPago: string
  pagos?: { medioPago: string; monto: number }[]
  pagaCon?: number
  vuelto?: number
  kioscoNombre?: string
  kioscoDireccion?: string | null
  kioscoTelefono?: string | null
  cajeroNombre?: string | null
  clienteNombre?: string | null
  clienteTelefono?: string | null
  notas?: string | null
  // Datos fiscales ARCA (solo si el comprobante cuenta con CAE real autorizado)
  afip?: TicketAfipData | null
}

interface TicketReceiptModalProps {
  isOpen: boolean
  onClose: () => void
  ticket: TicketData | null
}

export function TicketReceiptModal({ isOpen, onClose, ticket }: TicketReceiptModalProps) {
  const [anchoPapel, setAnchoPapel] = useState<AnchoPapelTicket>(getAnchoTicketGuardado)
  const [telefonoWhatsApp, setTelefonoWhatsApp] = useState('')
  const [mostrarInputTelefono, setMostrarInputTelefono] = useState(false)
  const [qrDataUrl, setQrDataUrl] = useState<string>('')
  const [imprimiendoSerial, setImprimiendoSerial] = useState(false)
  const [enviandoWhatsApp, setEnviandoWhatsApp] = useState(false)
  const [generandoPdf, setGenerandoPdf] = useState(false)
  const inputTelefonoRef = useRef<HTMLInputElement>(null)
  const ticketScrollRef = useRef<HTMLDivElement>(null)

  const estadoValidacionFiscal = useMemo(() => {
    if (!ticket?.afip) {
      return { modo: 'NO_FISCAL' as const, resumen: null, error: null }
    }
    try {
      const resumen = validarTicketFiscalAutorizado(ticket)
      return { modo: 'FISCAL_AUTORIZADO' as const, resumen, error: null }
    } catch (err) {
      return {
        modo: 'FISCAL_INVALIDO' as const,
        resumen: null,
        error: err instanceof Error ? err.message : 'FISCAL_TICKET_NO_CONFIRMADO',
      }
    }
  }, [ticket])

  useEffect(() => {
    let activo = true
    Promise.resolve().then(() => {
      if (!activo) return
      if (!isOpen) {
        setMostrarInputTelefono(false)
        setTelefonoWhatsApp('')
        setEnviandoWhatsApp(false)
      } else {
        setTelefonoWhatsApp(ticket?.clienteTelefono || '')
        setMostrarInputTelefono(false)
        setEnviandoWhatsApp(false)
        setAnchoPapel(getAnchoTicketGuardado())
        if (ticketScrollRef.current) {
          ticketScrollRef.current.scrollTop = 0
        }
      }
    })
    return () => {
      activo = false
    }
  }, [isOpen, ticket?.ventaId, ticket?.clienteTelefono])

  const cambiarAnchoPapel = (ancho: AnchoPapelTicket) => {
    setAnchoPapel(ancho)
    guardarAnchoTicket(ancho)
  }

  useEffect(() => {
    const handleCambio = (e: Event) => {
      const nuevo = (e as CustomEvent<AnchoPapelTicket>).detail
      if (nuevo === '58mm' || nuevo === '80mm') {
        setAnchoPapel(nuevo)
      }
    }
    window.addEventListener('kioskopos_ancho_ticket_change', handleCambio)
    return () => window.removeEventListener('kioskopos_ancho_ticket_change', handleCambio)
  }, [])

  useEffect(() => {
    let activo = true
    const urlQr = estadoValidacionFiscal.resumen?.qrUrl
    if (urlQr) {
      const px = anchoPapel === '58mm' ? 200 : 240
      generarImagenQRAFIP(urlQr, px).then((img) => {
        if (activo) setQrDataUrl(img)
      })
    } else {
      Promise.resolve().then(() => {
        if (activo) setQrDataUrl('')
      })
    }
    return () => {
      activo = false
    }
  }, [estadoValidacionFiscal.resumen?.qrUrl, anchoPapel])

  useEffect(() => {
    if (!isOpen || !ticket) return
    let limpiar: (() => void) | undefined
    const antes = () => {
      limpiar?.()
      const elemento = document.getElementById('printable-ticket')
      if (elemento) limpiar = prepararContenedoresImpresion(elemento)
    }
    const despues = () => {
      limpiar?.()
      limpiar = undefined
    }
    window.addEventListener('beforeprint', antes)
    window.addEventListener('afterprint', despues)
    return () => {
      window.removeEventListener('beforeprint', antes)
      window.removeEventListener('afterprint', despues)
      despues()
    }
  }, [isOpen, ticket])

  if (!ticket) return null

  const impresionBloqueada = estadoValidacionFiscal.modo === 'FISCAL_INVALIDO'
  const fiscal = estadoValidacionFiscal.resumen

  const handleImprimir = () => {
    if (impresionBloqueada) {
      toast.error('Comprobante fiscal incompleto: no puede imprimirse sin CAE y datos obligatorios.')
      return
    }
    window.print()
  }

  const handleImprimirEscPos = async () => {
    if (!ticket || impresionBloqueada) return
    setImprimiendoSerial(true)
    try {
      const res = await imprimirTicketEscPosDirecto(ticket, anchoPapel)
      if (res.ok) {
        toast.success(res.mensaje)
      } else {
        toast.error(res.mensaje)
      }
    } catch (e: unknown) {
      toast.error('Error al imprimir por puerto serie: ' + ((e as Error).message || ''))
    } finally {
      setImprimiendoSerial(false)
    }
  }

  const handleExportarPDF = async () => {
    if (!ticket || impresionBloqueada) return
    setGenerandoPdf(true)
    try {
      const { exportarTicketVentaPDF } = await import('../../lib/pdfVentaUtils')
      const ok = await exportarTicketVentaPDF(ticket, anchoPapel)
      if (ok) {
        toast.success(`Ticket PDF (${anchoPapel}) descargado`)
      } else {
        toast.error('No se pudo generar el comprobante PDF')
      }
    } catch (e: unknown) {
      toast.error('Error al generar PDF: ' + ((e as Error)?.message || 'Error'))
    } finally {
      setGenerandoPdf(false)
    }
  }

  const handleBotonWhatsApp = () => {
    if (impresionBloqueada) return
    if (!mostrarInputTelefono) {
      setMostrarInputTelefono(true)
      setTimeout(() => {
        inputTelefonoRef.current?.focus()
        inputTelefonoRef.current?.select()
      }, 60)
      return
    }
    void handleCompartirWhatsApp()
  }

  const handleCompartirWhatsApp = async () => {
    if (!ticket || impresionBloqueada) return
    const tel = telefonoWhatsApp.trim()
    if (!tel) {
      toast.error('Por favor ingresá el número de celular del cliente')
      setMostrarInputTelefono(true)
      setTimeout(() => {
        inputTelefonoRef.current?.focus()
      }, 60)
      return
    }
    setEnviandoWhatsApp(true)
    try {
      const { compartirTicketVentaWhatsApp } = await import('../../lib/pdfVentaUtils')
      await compartirTicketVentaWhatsApp(ticket, tel, anchoPapel)
      setMostrarInputTelefono(false)
    } catch (e: unknown) {
      toast.error('Error al enviar ticket por WhatsApp: ' + ((e as Error)?.message || 'Error'))
    } finally {
      setEnviandoWhatsApp(false)
    }
  }

  const nombreEmisor = ticket.afip?.razonSocialEmisor || ticket.kioscoNombre || 'AlPaso POS'
  const domicilioEmisor = ticket.afip?.domicilioComercialEmisor || ticket.kioscoDireccion
  const nombreReceptor = ticket.afip?.receptorNombre || ticket.clienteNombre

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={fiscal ? `${fiscal.denominacion} · Comprobante Fiscal` : 'Comprobante de Venta'}
      size="lg"
      footer={
        <div className="w-full space-y-2.5">
          {mostrarInputTelefono && !impresionBloqueada && (
            <div className="p-3 bg-emerald-50/95 dark:bg-emerald-950/50 border border-emerald-300 dark:border-emerald-800 rounded-xl space-y-2 animate-in fade-in-50 duration-150 shadow-xs">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-800 dark:text-emerald-300">
                  <span>Enviar comprobante PDF por WhatsApp</span>
                </div>
                <button
                  type="button"
                  onClick={() => setMostrarInputTelefono(false)}
                  className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 text-xs px-1.5 py-0.5 rounded-md transition-colors cursor-pointer"
                  title="Cerrar panel"
                >
                  ✕
                </button>
              </div>
              <div className="flex gap-2">
                <input
                  ref={inputTelefonoRef}
                  type="tel"
                  placeholder="Ej: 11 2345 6789"
                  value={telefonoWhatsApp}
                  onChange={(e) => setTelefonoWhatsApp(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void handleCompartirWhatsApp()
                    if (e.key === 'Escape') setMostrarInputTelefono(false)
                  }}
                  className="flex-1 px-3 py-2 text-xs sm:text-sm rounded-lg border border-emerald-300 dark:border-emerald-700 bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 font-mono focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500 outline-none transition-all shadow-2xs"
                />
                <button
                  type="button"
                  onClick={() => void handleCompartirWhatsApp()}
                  disabled={enviandoWhatsApp}
                  className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 text-white rounded-lg text-xs font-bold flex items-center gap-1.5 active:scale-95 transition-all shadow-xs disabled:opacity-50 cursor-pointer shrink-0"
                >
                  <span>{enviandoWhatsApp ? 'Enviando...' : 'Enviar PDF'}</span>
                </button>
              </div>
              <p className="text-[11px] text-gray-500 dark:text-gray-400">
                Ingresá el número celular del cliente con código de área (ej: 11...).
              </p>
            </div>
          )}

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={handleImprimir}
              disabled={impresionBloqueada}
              className="h-10 px-3 py-2 bg-indigo-600 hover:bg-indigo-700 active:bg-indigo-800 text-white rounded-xl text-xs sm:text-sm font-bold flex items-center justify-center gap-2 shadow-xs active:scale-[0.98] transition-all cursor-pointer disabled:opacity-50 whitespace-nowrap"
              title="Abrir ventana de impresión del sistema"
            >
              <span>Imprimir Ticket ({anchoPapel})</span>
            </button>

            <button
              type="button"
              onClick={handleBotonWhatsApp}
              disabled={enviandoWhatsApp || impresionBloqueada}
              className={`h-10 px-3 py-2 text-white rounded-xl text-xs sm:text-sm font-bold flex items-center justify-center gap-2 shadow-xs active:scale-[0.98] transition-all cursor-pointer disabled:opacity-50 whitespace-nowrap ${
                mostrarInputTelefono
                  ? 'bg-emerald-700 ring-2 ring-emerald-400 dark:ring-emerald-500'
                  : 'bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800'
              }`}
              title="Enviar ticket en formato PDF por WhatsApp"
            >
              <span>{enviandoWhatsApp ? 'Enviando...' : 'WhatsApp (PDF)'}</span>
            </button>
          </div>

          <div className={isWebSerialSupported() ? 'grid grid-cols-3 gap-2' : 'grid grid-cols-2 gap-2'}>
            <button
              type="button"
              onClick={() => void handleExportarPDF()}
              disabled={generandoPdf || impresionBloqueada}
              className="h-9 px-3 py-1.5 bg-gray-100 hover:bg-gray-200 active:bg-gray-300 dark:bg-gray-700/80 dark:hover:bg-gray-700 dark:active:bg-gray-600 text-gray-700 dark:text-gray-200 border border-gray-300 dark:border-gray-600 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 shadow-2xs active:scale-[0.98] transition-all cursor-pointer disabled:opacity-50 whitespace-nowrap"
              title="Descargar comprobante térmico en formato PDF"
            >
              <IconExportar />
              <span>{generandoPdf ? 'Generando...' : 'Descargar PDF'}</span>
            </button>

            {isWebSerialSupported() && (
              <button
                type="button"
                onClick={() => void handleImprimirEscPos()}
                disabled={imprimiendoSerial || impresionBloqueada}
                className="h-9 px-3 py-1.5 bg-amber-50 hover:bg-amber-100 active:bg-amber-200 dark:bg-amber-950/40 dark:hover:bg-amber-900/50 dark:active:bg-amber-900/70 text-amber-800 dark:text-amber-200 border border-amber-300 dark:border-amber-700/80 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 shadow-2xs active:scale-[0.98] transition-all cursor-pointer disabled:opacity-50 whitespace-nowrap"
                title="Impresión térmica directa ESC/POS por cable USB/COM"
              >
                <span>{imprimiendoSerial ? 'Imprimiendo...' : 'Ticket USB (ESC/POS)'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              className="h-9 px-3 py-1.5 bg-gray-100 hover:bg-gray-200 active:bg-gray-300 dark:bg-gray-700/80 dark:hover:bg-gray-700 dark:active:bg-gray-600 text-gray-700 dark:text-gray-300 border border-gray-300 dark:border-gray-600 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 shadow-2xs active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap"
              title="Cerrar ventana de comprobante"
            >
              <span>Cerrar</span>
            </button>
          </div>
        </div>
      }
    >
      <div className="space-y-3">
        {/* Barra superior de controles del comprobante */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs bg-gray-50 dark:bg-gray-800/80 rounded-xl border border-gray-200 dark:border-gray-700">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-bold text-gray-900 dark:text-gray-100">
              {fiscal
                ? `${fiscal.denominacion} ${fiscal.puntoVentaStr}-${fiscal.nroComprobanteStr}`
                : `Ticket Interno #${ticket.ventaId.slice(0, 8).toUpperCase()}`}
            </span>
            <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-indigo-100 dark:bg-indigo-950/80 text-indigo-700 dark:text-indigo-300">
              {formatPrecio(ticket.total)}
            </span>
            {!ticket.afip && (
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-gray-200 dark:bg-gray-700 text-gray-700 dark:text-gray-300 uppercase">
                No Fiscal
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 ml-auto">
            <span className="text-[11px] font-medium text-gray-500 dark:text-gray-400">Ancho:</span>
            <div className="inline-flex rounded-lg border border-gray-200 dark:border-gray-700 p-0.5 bg-gray-200/70 dark:bg-gray-800">
              <button
                type="button"
                onClick={() => cambiarAnchoPapel('58mm')}
                className={`px-2.5 py-1 rounded-md text-xs font-bold transition-all cursor-pointer ${
                  anchoPapel === '58mm'
                    ? 'bg-white dark:bg-gray-700 text-indigo-600 dark:text-indigo-400 shadow-xs'
                    : 'text-gray-500 hover:text-gray-800 dark:hover:text-gray-200'
                }`}
              >
                58 mm
              </button>
              <button
                type="button"
                onClick={() => cambiarAnchoPapel('80mm')}
                className={`px-2.5 py-1 rounded-md text-xs font-bold transition-all cursor-pointer ${
                  anchoPapel === '80mm'
                    ? 'bg-white dark:bg-gray-700 text-indigo-600 dark:text-indigo-400 shadow-xs'
                    : 'text-gray-500 hover:text-gray-800 dark:hover:text-gray-200'
                }`}
              >
                80 mm
              </button>
            </div>
          </div>
        </div>

        {/* Bloqueo fail-closed si un objeto afip llega sin CAE válido o sin CbteAsoc en NC */}
        {impresionBloqueada && (
          <div
            role="alert"
            className="p-3.5 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-xs text-red-900 dark:text-red-200 font-medium"
          >
            <strong>Representación fiscal bloqueada (fail-closed):</strong> No se puede mostrar ni imprimir apariencia de comprobante fiscal sin CAE autorizado real de 14 dígitos, vencimiento de CAE y datos obligatorios ({estadoValidacionFiscal.error}).
          </div>
        )}

        {!impresionBloqueada && (
          <div className="relative w-full rounded-2xl border border-gray-200 dark:border-gray-800 bg-gray-100/90 dark:bg-gray-900/80 p-2 sm:p-4 overflow-hidden">
            <div
              ref={ticketScrollRef}
              className="w-full overflow-y-auto max-h-[min(62vh,540px)] scrollbar-thin px-0.5 py-1"
            >
              <div
                id="printable-ticket"
                data-ancho-papel={anchoPapel}
                className={`mx-auto bg-white text-gray-950 rounded-xl shadow-md border border-gray-300 font-mono text-xs leading-tight transition-all select-text block box-border overflow-hidden ${
                  anchoPapel === '58mm'
                    ? 'w-full max-w-[264px] p-3 pb-5'
                    : 'w-full max-w-[360px] p-4 sm:p-5 pb-6'
                }`}
              >
                {fiscal && ticket.afip ? (
                  <div className="text-center space-y-1 pb-2 border-b border-dashed border-gray-400">
                    {fiscal.esHomologacion && (
                      <div className="bg-gray-900 text-white font-bold text-[10px] py-1 px-1.5 rounded uppercase tracking-wide mb-1">
                        HOMOLOGACIÓN - SIN VALIDEZ FISCAL
                      </div>
                    )}

                    {/* Cuadro de letra comprobante A / B / C + Código ARCA */}
                    <div className="flex justify-center items-center gap-2">
                      <div className="border-2 border-black px-2.5 py-0.5 font-extrabold text-base leading-none">
                        {fiscal.letra}
                      </div>
                      <div className="text-left text-[10px] leading-tight">
                        <p className="font-bold uppercase">{fiscal.denominacion}</p>
                        <p>COD. {fiscal.codigoArca}</p>
                      </div>
                    </div>

                    <p className="font-bold text-sm tracking-wide uppercase pt-1 text-gray-950 break-words">
                      {nombreEmisor}
                    </p>
                    {domicilioEmisor && (
                      <p className="text-[10px] text-gray-700 break-words">{domicilioEmisor}</p>
                    )}
                    {ticket.kioscoTelefono && (
                      <p className="text-[10px] text-gray-600">Tel: {ticket.kioscoTelefono}</p>
                    )}

                    <div className="text-[10px] text-gray-800 pt-1 space-y-0.5 text-left border-t border-dotted border-gray-300">
                      <div className="flex justify-between gap-1">
                        <span>P.V.: {fiscal.puntoVentaStr}</span>
                        <span className="font-bold">N°: {fiscal.nroComprobanteStr}</span>
                      </div>
                      <p>Fecha: {formatFecha(ticket.fecha)}</p>
                      {ticket.afip.cuitEmisor && <p>CUIT: {ticket.afip.cuitEmisor}</p>}
                      <p>Cond. IVA: {fiscal.condicionEmisorLabel}</p>
                      {ticket.afip.iibb && <p>Ing. Brutos: {ticket.afip.iibb}</p>}
                      {ticket.afip.inicioActividades && (
                        <p>
                          Ini. Act.:{' '}
                          {/^\d{8}$|^\d{4}-\d{2}-\d{2}$/.test(ticket.afip.inicioActividades)
                            ? formatFiscalDateAr(ticket.afip.inicioActividades)
                            : ticket.afip.inicioActividades}
                        </p>
                      )}
                    </div>

                    {/* Datos reales del Receptor (nunca hardcodeado a 'A CONSUMIDOR FINAL') */}
                    <div className="text-[10px] text-gray-800 pt-1 border-t border-dotted border-gray-300 text-left space-y-0.5">
                      <p className="font-semibold text-gray-900">
                        Cond. IVA Receptor: {fiscal.condicionReceptorLabel}
                      </p>
                      <p>{fiscal.documentoReceptorLabel}</p>
                      {nombreReceptor && <p className="break-words">Receptor: {nombreReceptor}</p>}
                      {ticket.afip.receptorDomicilio && (
                        <p className="break-words">Dom. Rec.: {ticket.afip.receptorDomicilio}</p>
                      )}
                    </div>

                    {/* Comprobante Asociado obligatorio en Notas de Crédito (3, 8, 13) */}
                    {fiscal.cbteAsocTexto && (
                      <div className="text-[10px] text-gray-900 pt-1 border-t border-dotted border-gray-400 text-left space-y-0.5 bg-gray-50 p-1 rounded">
                        <p className="font-bold">Cbte. Asociado:</p>
                        <p className="break-words">{fiscal.cbteAsocTexto}</p>
                        {ticket.afip.motivoNc && (
                          <p className="text-[9px] text-gray-700 break-words">Motivo: {ticket.afip.motivoNc}</p>
                        )}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="text-center space-y-0.5 pb-2 border-b border-dashed border-gray-400">
                    <p className="font-bold text-sm tracking-wide uppercase text-gray-950 break-words">
                      {ticket.kioscoNombre || 'AlPaso POS'}
                    </p>
                    {ticket.kioscoDireccion && (
                      <p className="text-[11px] text-gray-600 break-words">{ticket.kioscoDireccion}</p>
                    )}
                    {ticket.kioscoTelefono && (
                      <p className="text-[11px] text-gray-600">Tel: {ticket.kioscoTelefono}</p>
                    )}
                    <div className="pt-1 text-[10px] text-gray-600 space-y-0.5">
                      <p className="font-bold">Ticket Interno #{ticket.ventaId.slice(0, 8).toUpperCase()}</p>
                      <p className="text-[9px] font-bold uppercase tracking-wider text-gray-500">
                        TICKET INTERNO - NO VÁLIDO COMO FACTURA
                      </p>
                      <p>{formatFecha(ticket.fecha)}</p>
                      {ticket.cajeroNombre && <p>Cajero: {ticket.cajeroNombre}</p>}
                    </div>
                  </div>
                )}

                {/* Detalle de productos sin cortes ni desbordes en 58mm ni 80mm */}
                <div className="py-2 border-b border-dashed border-gray-400 space-y-2 font-mono text-gray-950">
                  <div className="flex justify-between font-bold text-[10px] uppercase text-gray-500 pb-0.5 border-b border-dotted border-gray-200">
                    <span>Descripción / cant. × precio</span>
                    <span className="shrink-0 text-right">Importe</span>
                  </div>
                  {ticket.items.map((it, idx) => (
                    <div key={idx} className="space-y-0.5 text-[11px]">
                      <div className="break-words [overflow-wrap:anywhere] uppercase leading-tight">
                        {it.descripcion}
                      </div>
                      <div className="flex justify-between items-baseline gap-2 tabular-nums leading-tight">
                        <span className="text-[10px]">
                          {formatNumero(it.cantidad)} × $ {formatNumero(it.precioUnitario)}
                        </span>
                        <span className="shrink-0 font-bold whitespace-nowrap">
                          {it.subtotal < 0 ? '-$' : '$'} {formatNumero(Math.abs(it.subtotal))}
                        </span>
                      </div>
                      {it.promoNombre && (
                        <div className="text-[9px] text-gray-700 uppercase leading-tight">
                          Promo: {formatearPromoTicket(it.promoNombre)}
                        </div>
                      )}
                    </div>
                  ))}
                </div>

                {/* Totales, Discriminación IVA (en clase A: 1 y 3) y Ajustes */}
                <div className="py-2 border-b border-dashed border-gray-400 space-y-1 text-[11px]">
                  {fiscal && fiscal.discriminaIva && ticket.afip?.importesFiscales && (
                    <div className="space-y-0.5 text-[10px] text-gray-800 pb-1 border-b border-dotted border-gray-300">
                      <div className="flex justify-between tabular-nums">
                        <span>Neto Gravado:</span>
                        <span>$ {ticket.afip.importesFiscales.neto.replace('.', ',')}</span>
                      </div>
                      {ticket.afip.ivaDetalle && ticket.afip.ivaDetalle.length > 0 ? (
                        ticket.afip.ivaDetalle.map((alic, idx) => (
                          <div key={idx} className="flex justify-between tabular-nums">
                            <span>{formatAlicuotaIvaLabel(alic.id, alic.descripcion)}:</span>
                            <span>$ {alic.importe.replace('.', ',')}</span>
                          </div>
                        ))
                      ) : (
                        <div className="flex justify-between tabular-nums">
                          <span>IVA Total:</span>
                          <span>$ {ticket.afip.importesFiscales.iva.replace('.', ',')}</span>
                        </div>
                      )}
                      {ticket.afip.importesFiscales.tributos
                        && ticket.afip.importesFiscales.tributos !== '0.00' && (
                          <div className="flex justify-between tabular-nums">
                            <span>Otros Tributos:</span>
                            <span>$ {ticket.afip.importesFiscales.tributos.replace('.', ',')}</span>
                          </div>
                        )}
                    </div>
                  )}

                  {ticket.ajuste && (
                    <>
                      <div className="flex justify-between items-baseline text-gray-600">
                        <span>Subtotal:</span>
                        <span className="tabular-nums whitespace-nowrap">
                          {ticket.subtotal < 0 ? '-$' : '$'} {formatNumero(Math.abs(ticket.subtotal))}
                        </span>
                      </div>
                      <div className="flex justify-between items-baseline text-gray-700">
                        <span className="truncate pr-1">{ticket.ajuste.descripcion}:</span>
                        <span className="tabular-nums whitespace-nowrap">
                          {ticket.ajuste.esDescuento ? '-$' : '+$'} {formatNumero(Math.abs(ticket.ajuste.monto))}
                        </span>
                      </div>
                    </>
                  )}

                  <div className="flex justify-between items-baseline text-sm font-extrabold pt-1 border-t border-dotted border-gray-300 text-gray-950">
                    <span>TOTAL:</span>
                    <span className="tabular-nums text-sm sm:text-base font-extrabold whitespace-nowrap">
                      {ticket.total < 0 ? '-$' : '$'} {formatNumero(Math.abs(ticket.total))}
                    </span>
                  </div>
                </div>

                {/* Medio de pago y vuelto */}
                <div className="py-2 border-b border-dashed border-gray-400 space-y-1 text-[11px]">
                  <div className="flex justify-between items-baseline gap-2">
                    <span className="text-gray-600">Medio de pago:</span>
                    <span className="font-bold uppercase text-gray-900 text-right">{ticket.medioPago}</span>
                  </div>
                  {ticket.pagos && ticket.pagos.length > 1 && (
                    <div className="pl-2 space-y-0.5 text-[10px] text-gray-700">
                      {ticket.pagos.map((p, idx) => (
                        <div key={idx} className="flex justify-between items-baseline tabular-nums">
                          <span>• {p.medioPago}:</span>
                          <span className="font-semibold whitespace-nowrap">$ {formatNumero(p.monto)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                  {ticket.pagaCon !== undefined && ticket.pagaCon > 0 && (
                    <>
                      <div className="flex justify-between items-baseline text-gray-600 tabular-nums">
                        <span>Abonó con:</span>
                        <span className="whitespace-nowrap">$ {formatNumero(ticket.pagaCon)}</span>
                      </div>
                      <div className="flex justify-between items-baseline font-bold text-gray-900 tabular-nums">
                        <span>Vuelto:</span>
                        <span className="whitespace-nowrap">$ {formatNumero(ticket.vuelto || 0)}</span>
                      </div>
                    </>
                  )}
                  {ticket.notas && (
                    <div className="pt-1 text-[10px] text-gray-500 break-words">
                      <span>Nota: {ticket.notas}</span>
                    </div>
                  )}
                </div>

                {/* Pie de ticket: Fiscal Autorizado con QR ARCA vs Ticket Interno No Fiscal */}
                {fiscal && ticket.afip ? (
                  <div className="pt-2 text-center text-[10px] text-gray-800 space-y-1.5">
                    {qrDataUrl && (
                      <div className="flex justify-center py-1">
                        <img
                          src={qrDataUrl}
                          alt="Código QR Oficial ARCA"
                          draggable={false}
                          className={`object-contain bg-white p-1 rounded select-none border border-gray-200 ${
                            anchoPapel === '58mm' ? 'w-32 h-32' : 'w-36 h-36'
                          }`}
                        />
                      </div>
                    )}
                    <div className="border border-dotted border-gray-400 rounded-lg p-1.5 bg-gray-50 text-center space-y-0.5">
                      <p className="font-bold text-[11px] text-gray-950">CAE: {fiscal.cae}</p>
                      <p className="text-gray-800">Vto. CAE: {fiscal.vtoCaeFormateado}</p>
                    </div>
                    <p className="text-[9px] text-gray-700 italic pt-0.5">
                      {fiscal.esHomologacion
                        ? 'HOMOLOGACIÓN - SIN VALIDEZ FISCAL'
                        : 'Comprobante Autorizado por ARCA'}
                    </p>

                    <div className="pt-1.5 pb-1 flex flex-col items-center">
                      <BarcodeSvg
                        value={`T-${ticket.ventaId.slice(0, 8).toUpperCase()}`}
                        height={36}
                        showText={true}
                        textLabel={`* T-${ticket.ventaId.slice(0, 8).toUpperCase()} *`}
                        className="w-full max-w-[200px]"
                      />
                    </div>

                    <p className="font-bold text-[10px] text-gray-950 pt-0.5">¡Muchas gracias por su compra!</p>
                  </div>
                ) : (
                  <div className="pt-2 text-center text-[10px] text-gray-600 space-y-1">
                    <div className="pt-1 pb-1 flex flex-col items-center">
                      <BarcodeSvg
                        value={`T-${ticket.ventaId.slice(0, 8).toUpperCase()}`}
                        height={38}
                        showText={true}
                        textLabel={`* T-${ticket.ventaId.slice(0, 8).toUpperCase()} *`}
                        className="w-full max-w-[210px]"
                      />
                    </div>

                    <p className="font-semibold text-gray-800">¡Muchas gracias por su compra!</p>
                    <p className="text-[9px] text-gray-500 font-semibold">Comprobante no válido como factura</p>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Estilos aislados para impresión térmica 58mm y 80mm sin desbordes ni cortes */}
      <style>{`
        @media print {
          @page {
            size: ${anchoPapel} auto;
            margin: 0;
          }
          .ticket-print-ancestor {
            overflow: visible !important;
            height: auto !important;
            max-height: none !important;
            position: static !important;
            transform: none !important;
            filter: none !important;
            backdrop-filter: none !important;
          }
          body * {
            visibility: hidden !important;
          }
          #printable-ticket, #printable-ticket * {
            visibility: visible !important;
          }
          #printable-ticket {
            position: absolute !important;
            left: 0 !important;
            top: 0 !important;
            width: ${anchoPapel} !important;
            max-width: ${anchoPapel} !important;
            margin: 0 !important;
            padding: ${anchoPapel === '58mm' ? '2.5mm' : '4mm'} !important;
            box-shadow: none !important;
            border: none !important;
            border-radius: 0 !important;
            background: white !important;
            color: black !important;
            box-sizing: border-box !important;
          }
        }
      `}</style>
    </Modal>
  )
}
