import { construirURLQRARCA } from './afipQR'
import {
  formatCondicionIvaEmisor,
  formatCondicionIvaReceptor,
  formatFiscalDateAr,
  formatTipoDocumentoFiscal,
  getFiscalVoucherDescriptor,
  isCreditNoteVoucherType,
  validateCanonicalCbteAsoc,
  type CanonicalCbteAsoc,
  type FiscalEnvironmentKind,
} from '../../supabase/functions/_shared/fiscalCanonicalRepresentation'

export interface TicketAfipData {
  entorno?: FiscalEnvironmentKind
  cae: string
  vtoCae: string
  tipoComprobante: number // 1, 6, 11 (Facturas) | 3, 8, 13 (Notas de Crédito)
  letra: 'C' | 'B' | 'A'
  codigoArca?: string
  puntoVenta: number
  nroComprobante: number
  fechaComprobante?: string
  razonSocialEmisor?: string
  domicilioComercialEmisor?: string | null
  cuitEmisor?: string
  iibb?: string | null
  condicionIva?: string
  inicioActividades?: string | null
  qrUrl?: string
  condicionIvaReceptorId?: number
  condicionIvaReceptorLabel?: string
  tipoDocCliente?: number
  nroDocCliente?: string
  receptorNombre?: string | null
  receptorDomicilio?: string | null
  tipoComprobanteNombre?: string
  importesFiscales?: {
    neto: string
    iva: string
    noGravado?: string
    exento?: string
    tributos?: string
    total: string
  }
  ivaDetalle?: Array<{ id: number; descripcion?: string; base: string; importe: string }>
  tributosDetalle?: Array<{ id: number; descripcion: string; base: string; alicuota: string; importe: string }>
  cbteAsoc?: CanonicalCbteAsoc | null
  motivoNc?: string | null
}

export interface ValidatedTicketFiscalSummary {
  entorno: FiscalEnvironmentKind
  esHomologacion: boolean
  cae: string
  vtoCaeFormateado: string
  letra: 'A' | 'B' | 'C'
  codigoArca: string
  denominacion: string
  discriminaIva: boolean
  puntoVentaStr: string
  nroComprobanteStr: string
  condicionEmisorLabel: string
  condicionReceptorLabel: string
  documentoReceptorLabel: string
  cbteAsocTexto: string | null
  qrUrl: string
}

function formatearFechaCortaFiscal(valor: string): string {
  const limpio = valor.trim()
  if (/^\d{8}$/.test(limpio) || /^\d{4}-\d{2}-\d{2}$/.test(limpio)) {
    return formatFiscalDateAr(limpio)
  }
  if (/^\d{2}\/\d{2}\/\d{4}$/.test(limpio)) {
    return limpio
  }
  throw new Error('FISCAL_TICKET_VTO_CAE_INVALIDO')
}

function normalizarFechaParaQr(vtoOrFecha: string): string {
  const limpio = vtoOrFecha.trim()
  if (/^\d{8}$/.test(limpio) || /^\d{4}-\d{2}-\d{2}$/.test(limpio)) {
    return limpio
  }
  const m = limpio.match(/^(\d{2})\/(\d{2})\/(\d{4})$/)
  if (m) {
    return `${m[3]}-${m[2]}-${m[1]}`
  }
  return limpio.split('T')[0]
}

/**
 * Valida en modo fail-closed que un comprobante fiscal térmico cuente con CAE real de 14 dígitos,
 * vencimiento de CAE, número de comprobante > 0, CbteAsoc obligatorio en Notas de Crédito (3, 8, 13)
 * y URL oficial de QR de ARCA válida. Jamás permite imprimir apariencia fiscal con datos simulados o incompletos.
 */
export function validarTicketFiscalAutorizado(ticket: {
  fecha: string
  total: number
  afip?: TicketAfipData | null
}): ValidatedTicketFiscalSummary {
  const afip = ticket.afip
  if (!afip) {
    throw new Error('FISCAL_TICKET_SIN_DATOS_FISCALES')
  }
  const descriptor = getFiscalVoucherDescriptor(afip.tipoComprobante)
  const caeLimpio = String(afip.cae ?? '').trim()
  if (!/^[1-9]\d{13}$/.test(caeLimpio)) {
    throw new Error('FISCAL_TICKET_CAE_REQUERIDO')
  }
  if (typeof afip.vtoCae !== 'string' || !afip.vtoCae.trim()) {
    throw new Error('FISCAL_TICKET_VTO_CAE_REQUERIDO')
  }
  const vtoCaeFormateado = formatearFechaCortaFiscal(afip.vtoCae)
  if (!Number.isInteger(afip.puntoVenta) || afip.puntoVenta < 1 || afip.puntoVenta > 99998) {
    throw new Error('FISCAL_TICKET_PUNTO_VENTA_INVALIDO')
  }
  if (!Number.isInteger(afip.nroComprobante) || afip.nroComprobante < 1 || afip.nroComprobante > 99999999) {
    throw new Error('FISCAL_TICKET_CBTE_NRO_REQUERIDO')
  }

  const cbteAsocValid = validateCanonicalCbteAsoc(descriptor.tipo, afip.cbteAsoc)
  let cbteAsocTexto: string | null = null
  if (cbteAsocValid) {
    const descOrigen = getFiscalVoucherDescriptor(cbteAsocValid.tipo)
    cbteAsocTexto = `${descOrigen.denominacion} (Cód. ${descOrigen.codigoArca}) ${String(cbteAsocValid.puntoVenta).padStart(5, '0')}-${String(cbteAsocValid.numero).padStart(8, '0')}`
  }

  const entorno: FiscalEnvironmentKind = afip.entorno ?? 'PRODUCCION'
  const tipoDoc = afip.tipoDocCliente ?? 99
  const nroDoc = tipoDoc === 99 ? '0' : String(afip.nroDocCliente ?? '').replace(/\D/g, '')
  const docLabel = formatTipoDocumentoFiscal(tipoDoc)
  const documentoReceptorLabel = tipoDoc === 99 || !nroDoc || nroDoc === '0'
    ? 'Doc.: Sin identificar (99)'
    : `${docLabel}: ${nroDoc}`

  const condicionReceptorId = afip.condicionIvaReceptorId
    ?? (descriptor.tipo === 1 || descriptor.tipo === 3 ? 1 : 5)
  const condicionReceptorLabel = formatCondicionIvaReceptor(
    condicionReceptorId,
    afip.condicionIvaReceptorLabel,
  )

  let qrUrl = (afip.qrUrl ?? '').trim()
  if (!qrUrl) {
    const cuitLimpio = String(afip.cuitEmisor ?? '').replace(/\D/g, '')
    if (!/^[1-9]\d{10}$/.test(cuitLimpio)) {
      throw new Error('FISCAL_TICKET_QR_CUIT_REQUERIDO')
    }
    const importeQr = afip.importesFiscales?.total ?? Math.abs(ticket.total).toFixed(2)
    qrUrl = construirURLQRARCA({
      entorno,
      fecha: normalizarFechaParaQr(afip.fechaComprobante || ticket.fecha),
      cuit: cuitLimpio,
      puntoVenta: afip.puntoVenta,
      tipoComprobante: descriptor.tipo,
      numeroComprobante: afip.nroComprobante,
      importe: importeQr,
      tipoDocReceptor: tipoDoc,
      nroDocReceptor: tipoDoc === 99 ? '0' : nroDoc,
      codigoAutorizacion: caeLimpio,
      caeVencimiento: normalizarFechaParaQr(afip.vtoCae),
      cbteAsoc: isCreditNoteVoucherType(descriptor.tipo) ? cbteAsocValid : null,
    })
  }

  return {
    entorno,
    esHomologacion: entorno === 'HOMOLOGACION',
    cae: caeLimpio,
    vtoCaeFormateado,
    letra: descriptor.letra,
    codigoArca: afip.codigoArca || descriptor.codigoArca,
    denominacion: afip.tipoComprobanteNombre || descriptor.denominacion,
    discriminaIva: descriptor.discriminaIva,
    puntoVentaStr: String(afip.puntoVenta).padStart(5, '0'),
    nroComprobanteStr: String(afip.nroComprobante).padStart(8, '0'),
    condicionEmisorLabel: formatCondicionIvaEmisor(afip.condicionIva),
    condicionReceptorLabel,
    documentoReceptorLabel,
    cbteAsocTexto,
    qrUrl,
  }
}
