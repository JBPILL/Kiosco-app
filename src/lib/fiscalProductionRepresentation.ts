/** Adaptador puro y fail-closed que construye el `CanonicalFiscalDocument` (para PDF A4)
 * y el `TicketData` (para vista térmica 58mm/80mm e impresora ESC/POS `GS ( k`)
 * a partir del estado persistente de ARCA Producción (`FiscalProductionSaleState`),
 * tanto para Facturas A/B/C (`1, 6, 11`) como para Notas de Crédito A/B/C (`3, 8, 13`).
 * Rechaza cualquier comprobante que no esté en estado `AUTORIZADA` con CAE real de 14 dígitos. */

import {
  formatCondicionIvaReceptor,
  getFiscalVoucherDescriptor,
  isCreditNoteVoucherType,
  isSupportedFiscalVoucherType,
  validateCanonicalFiscalDocument,
  type CanonicalCbteAsoc,
  type CanonicalFiscalDocument,
  type CanonicalFiscalIvaBreakdown,
  type CanonicalFiscalTributoBreakdown,
  type FiscalEmitterIvaCondition,
  type FiscalInvoiceVoucherType,
  type ValidatedCanonicalFiscalDocument,
} from '../../supabase/functions/_shared/fiscalCanonicalRepresentation'
import type {
  FiscalProductionCreditNoteState,
  FiscalProductionFacturaState,
  FiscalProductionSaleState,
} from './fiscalProductionClient'
import type { TicketData } from '../components/pos/TicketReceiptModal'
import { labelMedioPago } from './utils'

function hoyCompacto(): string {
  const now = new Date()
  return `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`
}

function extraerFechaCompacta(raw: unknown, fallbackIso?: string): string {
  if (typeof raw === 'string') {
    const t = raw.trim()
    if (/^\d{8}$/.test(t)) return t
    if (/^\d{4}-\d{2}-\d{2}/.test(t)) return t.slice(0, 10).replace(/-/g, '')
  }
  if (fallbackIso && /^\d{4}-\d{2}-\d{2}/.test(fallbackIso)) {
    return fallbackIso.slice(0, 10).replace(/-/g, '')
  }
  return hoyCompacto()
}

export function esComprobanteProduccionAutorizadoConCae(
  voucher: { estado?: string; cae?: string | null; cae_vencimiento?: string | null; numero?: number } | null | undefined,
): boolean {
  if (!voucher || voucher.estado !== 'AUTORIZADA') return false
  if (typeof voucher.cae !== 'string' || !/^[1-9]\d{13}$/.test(voucher.cae.trim())) return false
  if (typeof voucher.cae_vencimiento !== 'string' || !voucher.cae_vencimiento.trim()) return false
  if (typeof voucher.numero !== 'number' || !Number.isInteger(voucher.numero) || voucher.numero < 1) return false
  return true
}

function resolverEmisorCanonico(
  state: FiscalProductionSaleState,
  snapshot?: Record<string, unknown> | null,
  cuitFallback?: string | null,
) {
  const cuit = String(
    snapshot?.cuit_emisor ?? cuitFallback ?? state.emisor.cuit_emisor ?? '',
  ).replace(/\D/g, '')
  const razonSocial = String(snapshot?.razon_social ?? state.emisor.razon_social ?? '').trim()
  const domicilioComercial = String(
    snapshot?.domicilio_comercial ?? state.emisor.domicilio_comercial ?? '',
  ).trim()
  const condicionRaw = String(snapshot?.condicion_iva ?? state.emisor.condicion_iva ?? 'MONOTRIBUTO')
  const condicionIva: FiscalEmitterIvaCondition = ['RESPONSABLE_INSCRIPTO', 'MONOTRIBUTO', 'EXENTO'].includes(condicionRaw)
    ? (condicionRaw as FiscalEmitterIvaCondition)
    : 'MONOTRIBUTO'
  const ingresosBrutos = String(snapshot?.ingresos_brutos ?? state.emisor.ingresos_brutos ?? 'Exento').trim()
  const inicioActividades = extraerFechaCompacta(
    snapshot?.inicio_actividades ?? state.emisor.inicio_actividades ?? '20240101',
  )
  return {
    cuit,
    razonSocial,
    domicilioComercial,
    condicionIva,
    ingresosBrutos,
    inicioActividades,
  }
}

function extraerImportesCuerpo(
  cuerpo: Record<string, unknown> | null | undefined,
  totalFallback: string,
  discriminaIva: boolean,
): {
  importes: CanonicalFiscalDocument['importes']
  iva: CanonicalFiscalIvaBreakdown[]
  tributos: CanonicalFiscalTributoBreakdown[]
} {
  const imp = (cuerpo?.importes ?? null) as Record<string, unknown> | null
  if (imp && typeof imp === 'object') {
    const ivaRaw = Array.isArray(cuerpo?.iva) ? (cuerpo?.iva as Array<Record<string, unknown>>) : []
    const tribRaw = Array.isArray(cuerpo?.tributos) ? (cuerpo?.tributos as Array<Record<string, unknown>>) : []
    return {
      importes: {
        total: String(imp.total ?? totalFallback),
        neto: String(imp.neto ?? totalFallback),
        iva: String(imp.iva ?? '0.00'),
        noGravado: String(imp.noGravado ?? '0.00'),
        exento: String(imp.exento ?? '0.00'),
        tributos: String(imp.tributos ?? '0.00'),
      },
      iva: ivaRaw.map((l) => ({
        id: Number(l.id),
        base: String(l.base ?? '0.00'),
        importe: String(l.importe ?? '0.00'),
      })),
      tributos: tribRaw.map((t) => ({
        id: Number(t.id),
        descripcion: String(t.descripcion ?? `Tributo ${t.id}`),
        base: String(t.base ?? '0.00'),
        alicuota: String(t.alicuota ?? '0'),
        importe: String(t.importe ?? '0.00'),
      })),
    }
  }

  if (discriminaIva) {
    const totalCents = BigInt(totalFallback.replace('.', ''))
    const netoCents = (totalCents * 100n + 60n) / 121n
    const ivaCents = totalCents - netoCents
    const fmt = (c: bigint) => `${(c / 100n).toString()}.${(c % 100n).toString().padStart(2, '0')}`
    const neto = fmt(netoCents)
    const iva = fmt(ivaCents)
    return {
      importes: {
        total: totalFallback,
        neto,
        iva,
        noGravado: '0.00',
        exento: '0.00',
        tributos: '0.00',
      },
      iva: [{ id: 5, base: neto, importe: iva }],
      tributos: [],
    }
  }

  return {
    importes: {
      total: totalFallback,
      neto: totalFallback,
      iva: '0.00',
      noGravado: '0.00',
      exento: '0.00',
      tributos: '0.00',
    },
    iva: [],
    tributos: [],
  }
}

export function buildCanonicalFromProductionInvoice(
  state: FiscalProductionSaleState,
  factura: FiscalProductionFacturaState,
): Readonly<ValidatedCanonicalFiscalDocument> {
  if (!esComprobanteProduccionAutorizadoConCae(factura)) {
    throw new Error('FISCAL_PROD_REPRESENTACION_FACTURA_NO_AUTORIZADA')
  }
  if (!isSupportedFiscalVoucherType(factura.tipo_comprobante) || isCreditNoteVoucherType(factura.tipo_comprobante)) {
    throw new Error('FISCAL_PROD_TIPO_FACTURA_INVALIDO')
  }

  const descriptor = getFiscalVoucherDescriptor(factura.tipo_comprobante)
  const emisor = resolverEmisorCanonico(state, factura.presentacion_emisor, factura.cuit_emisor)
  const cuerpo = factura.comprobante ?? null
  const fecha = extraerFechaCompacta(cuerpo?.fecha, state.fecha_venta)

  const tipoDocumento = typeof cuerpo?.tipoDocumento === 'number'
    ? cuerpo.tipoDocumento
    : descriptor.tipo === 1
      ? 80
      : 99
  const numeroDocumento = typeof cuerpo?.numeroDocumento === 'string'
    ? cuerpo.numeroDocumento
    : tipoDocumento === 99
      ? '0'
      : ''
  const condicionIvaId = typeof cuerpo?.condicionIvaReceptor === 'number'
    ? cuerpo.condicionIvaReceptor
    : descriptor.tipo === 1
      ? 1
      : 5

  const condCatalogo = state.condiciones_iva_receptor.find((c) => c.id === condicionIvaId)?.descripcion
  const { importes, iva, tributos } = extraerImportesCuerpo(cuerpo, state.total_venta, descriptor.discriminaIva)

  const lineas = state.lineas_venta && state.lineas_venta.length > 0
    ? state.lineas_venta.map((l) => ({
        descripcion: l.descripcion,
        cantidad: String(l.cantidad),
        precioUnitario: l.precio_unitario,
        subtotal: l.subtotal,
      }))
    : [
        {
          descripcion: 'Venta comercial registrada',
          cantidad: '1',
          precioUnitario: importes.total,
          subtotal: importes.total,
        },
      ]

  return validateCanonicalFiscalDocument({
    entorno: 'PRODUCCION',
    emisor,
    comprobante: {
      tipoComprobante: factura.tipo_comprobante,
      puntoVenta: factura.punto_venta,
      numero: factura.numero,
      fecha,
      concepto: (typeof cuerpo?.concepto === 'number' ? cuerpo.concepto : 1) as 1 | 2 | 3,
      servicioDesde: (cuerpo?.servicioDesde as string | null) ?? null,
      servicioHasta: (cuerpo?.servicioHasta as string | null) ?? null,
      vencimientoPago: (cuerpo?.vencimientoPago as string | null) ?? null,
      moneda: 'PES',
      cotizacion: '1',
    },
    receptor: {
      condicionIvaId,
      condicionIvaDescripcion: formatCondicionIvaReceptor(condicionIvaId, condCatalogo),
      tipoDocumento,
      numeroDocumento,
    },
    lineas,
    importes,
    iva,
    tributos,
    cbteAsoc: null,
    autorizacion: {
      cae: factura.cae!,
      caeVencimiento: factura.cae_vencimiento!,
    },
    trazabilidad: {
      ventaId: state.venta_id,
      operacionId: factura.operacion_id,
      solicitudSha256: factura.solicitud_sha256,
    },
  })
}

export function buildCanonicalFromProductionCreditNote(
  state: FiscalProductionSaleState,
  nc: FiscalProductionCreditNoteState,
): Readonly<ValidatedCanonicalFiscalDocument> {
  if (!esComprobanteProduccionAutorizadoConCae(nc)) {
    throw new Error('FISCAL_PROD_REPRESENTACION_NC_NO_AUTORIZADA')
  }
  if (!isCreditNoteVoucherType(nc.tipo_comprobante)) {
    throw new Error('FISCAL_PROD_TIPO_NC_INVALIDO')
  }

  const descriptor = getFiscalVoucherDescriptor(nc.tipo_comprobante)
  const facturaOrigen = state.factura
  const emisor = resolverEmisorCanonico(
    state,
    facturaOrigen?.presentacion_emisor,
    nc.cuit_emisor ?? facturaOrigen?.cuit_emisor,
  )
  const cuerpo = nc.comprobante ?? null
  const cuerpoOrigen = facturaOrigen?.comprobante ?? null
  const fecha = extraerFechaCompacta(cuerpo?.fecha, state.fecha_venta)

  const tipoDocumento = typeof cuerpo?.tipoDocumento === 'number'
    ? cuerpo.tipoDocumento
    : typeof cuerpoOrigen?.tipoDocumento === 'number'
      ? cuerpoOrigen.tipoDocumento
      : descriptor.tipo === 3
        ? 80
        : 99
  const numeroDocumento = typeof cuerpo?.numeroDocumento === 'string'
    ? cuerpo.numeroDocumento
    : typeof cuerpoOrigen?.numeroDocumento === 'string'
      ? cuerpoOrigen.numeroDocumento
      : tipoDocumento === 99
        ? '0'
        : ''
  const condicionIvaId = typeof cuerpo?.condicionIvaReceptor === 'number'
    ? cuerpo.condicionIvaReceptor
    : typeof cuerpoOrigen?.condicionIvaReceptor === 'number'
      ? cuerpoOrigen.condicionIvaReceptor
      : descriptor.tipo === 3
        ? 1
        : 5

  const condCatalogo = state.condiciones_iva_receptor.find((c) => c.id === condicionIvaId)?.descripcion

  // Resolver CbteAsoc obligatorio desde el cuerpo de la NC o desde la factura origen vinculada
  const rawAsocFromBody = Array.isArray(cuerpo?.comprobantesAsociados)
    ? (cuerpo.comprobantesAsociados[0] as Record<string, unknown> | undefined)
    : undefined
  const rawAsoc = nc.cbte_asoc ?? rawAsocFromBody

  let cbteAsoc: CanonicalCbteAsoc | null = null
  if (rawAsoc && typeof rawAsoc === 'object') {
    cbteAsoc = {
      tipo: Number(rawAsoc.tipo) as FiscalInvoiceVoucherType,
      puntoVenta: Number(rawAsoc.puntoVenta),
      numero: Number(rawAsoc.numero),
      cuit: rawAsoc.cuit ? String(rawAsoc.cuit) : emisor.cuit,
      fecha: rawAsoc.fecha ? String(rawAsoc.fecha) : null,
    }
  } else if (
    facturaOrigen
    && facturaOrigen.operacion_id === nc.operacion_origen_id
    && facturaOrigen.estado === 'AUTORIZADA'
  ) {
    cbteAsoc = {
      tipo: facturaOrigen.tipo_comprobante as FiscalInvoiceVoucherType,
      puntoVenta: facturaOrigen.punto_venta,
      numero: facturaOrigen.numero,
      cuit: facturaOrigen.cuit_emisor,
      fecha: typeof cuerpoOrigen?.fecha === 'string' ? cuerpoOrigen.fecha : null,
    }
  }

  const { importes, iva, tributos } = extraerImportesCuerpo(cuerpo, nc.importe, descriptor.discriminaIva)
  const motivo = nc.motivo?.trim() || 'Anulación / devolución fiscal'

  const esTotalIgualVenta = importes.total === state.total_venta
  const lineas = esTotalIgualVenta && state.lineas_venta && state.lineas_venta.length > 0
    ? state.lineas_venta.map((l) => ({
        descripcion: l.descripcion,
        cantidad: String(l.cantidad),
        precioUnitario: l.precio_unitario,
        subtotal: l.subtotal,
      }))
    : [
        {
          descripcion: motivo,
          cantidad: '1',
          precioUnitario: importes.total,
          subtotal: importes.total,
        },
      ]

  return validateCanonicalFiscalDocument({
    entorno: 'PRODUCCION',
    emisor,
    comprobante: {
      tipoComprobante: nc.tipo_comprobante,
      puntoVenta: nc.punto_venta,
      numero: nc.numero,
      fecha,
      concepto: (typeof cuerpo?.concepto === 'number' ? cuerpo.concepto : 1) as 1 | 2 | 3,
      moneda: 'PES',
      cotizacion: '1',
    },
    receptor: {
      condicionIvaId,
      condicionIvaDescripcion: formatCondicionIvaReceptor(condicionIvaId, condCatalogo),
      tipoDocumento,
      numeroDocumento,
    },
    lineas,
    importes,
    iva,
    tributos,
    cbteAsoc,
    autorizacion: {
      cae: nc.cae!,
      caeVencimiento: nc.cae_vencimiento!,
    },
    trazabilidad: {
      ventaId: state.venta_id,
      operacionId: nc.solicitud_id,
      solicitudSha256: nc.cuerpo_sha256,
      motivoNc: motivo,
    },
  })
}

export function canonicalDocumentToTicketData(
  doc: Readonly<ValidatedCanonicalFiscalDocument>,
  state: FiscalProductionSaleState,
): TicketData {
  const pagos = (state.pagos_venta ?? []).map((p) => ({
    medioPago: labelMedioPago(p.medio_pago),
    monto: Number(p.monto),
  }))
  const medioPrincipal = pagos.length > 1
    ? 'Pago Mixto'
    : pagos.length === 1
      ? pagos[0].medioPago
      : 'Registrado en venta'

  const items = doc.lineas.map((l) => ({
    descripcion: l.descripcion,
    cantidad: Number(l.cantidad),
    precioUnitario: Number(l.precioUnitario),
    subtotal: Number(l.subtotal),
  }))

  const subtotalItems = items.reduce((acc, it) => acc + it.subtotal, 0)
  const totalNum = Number(doc.importes.total)
  const diff = totalNum - subtotalItems

  return {
    ventaId: state.venta_id,
    fecha: state.fecha_venta || `${doc.comprobante.fecha.slice(0, 4)}-${doc.comprobante.fecha.slice(4, 6)}-${doc.comprobante.fecha.slice(6, 8)}T12:00:00Z`,
    items,
    subtotal: subtotalItems,
    ajuste: Math.abs(diff) > 0.01
      ? {
          descripcion: diff < 0 ? 'Descuento' : 'Ajuste',
          monto: Math.abs(diff),
          esDescuento: diff < 0,
        }
      : null,
    total: totalNum,
    medioPago: medioPrincipal,
    pagos: pagos.length > 0 ? pagos : undefined,
    kioscoNombre: doc.emisor.razonSocial,
    kioscoDireccion: doc.emisor.domicilioComercial,
    afip: {
      entorno: doc.entorno,
      cae: doc.autorizacion.cae,
      vtoCae: doc.autorizacion.caeVencimiento,
      tipoComprobante: doc.descriptor.tipo,
      letra: doc.descriptor.letra,
      codigoArca: doc.descriptor.codigoArca,
      tipoComprobanteNombre: doc.descriptor.denominacion,
      puntoVenta: doc.comprobante.puntoVenta,
      nroComprobante: doc.comprobante.numero,
      fechaComprobante: doc.comprobante.fecha,
      razonSocialEmisor: doc.emisor.razonSocial,
      domicilioComercialEmisor: doc.emisor.domicilioComercial,
      cuitEmisor: doc.emisor.cuit,
      iibb: doc.emisor.ingresosBrutos,
      condicionIva: doc.emisor.condicionIva,
      inicioActividades: doc.emisor.inicioActividades,
      condicionIvaReceptorId: doc.receptor.condicionIvaId,
      condicionIvaReceptorLabel: doc.receptor.condicionIvaDescripcion ?? undefined,
      tipoDocCliente: doc.receptor.tipoDocumento,
      nroDocCliente: doc.receptor.numeroDocumento,
      receptorNombre: doc.receptor.nombre,
      receptorDomicilio: doc.receptor.domicilio,
      importesFiscales: {
        neto: doc.importes.neto,
        iva: doc.importes.iva,
        noGravado: doc.importes.noGravado,
        exento: doc.importes.exento,
        tributos: doc.importes.tributos,
        total: doc.importes.total,
      },
      ivaDetalle: doc.iva.map((a) => ({
        id: a.id,
        descripcion: a.descripcion ?? undefined,
        base: a.base,
        importe: a.importe,
      })),
      tributosDetalle: (doc.tributos ?? []).map((t) => ({
        id: t.id,
        descripcion: t.descripcion,
        base: t.base,
        alicuota: t.alicuota,
        importe: t.importe,
      })),
      cbteAsoc: doc.cbteAsoc ?? null,
      motivoNc: doc.trazabilidad?.motivoNc ?? null,
      qrUrl: doc.qr.url,
    },
  }
}
