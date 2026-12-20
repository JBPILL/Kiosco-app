/** Servicio privado de emisión, conciliación y Notas de Crédito para ARCA PRODUCCION.
 * Pineado a lllkjnqpltnwvxzphncr y endpoints oficiales WSAA/WSFEv1 de Producción.
 * Opera con certificado SaaS delegado (DELEGATED_CERTIFICATE), intención durable
 * ENVIO_INCIERTO antes de red y conciliación obligatoria FECompConsultar. */

import {
  assertFiscalEndpointUrlMatchesEnvironment,
  getFiscalEnvironmentProfile,
  readProductionCaExpectation,
} from './fiscalEnvironment.ts'
import {
  buildCanonicalArcaQr,
  isCreditNoteVoucherType,
  type CanonicalCbteAsoc,
} from './fiscalCanonicalRepresentation.ts'
import {
  parseExactArsToCentavos,
  validateConsumidorFinalIdentification,
} from './fiscalConsumerThreshold.ts'
import {
  createPrivateFiscalCustody,
  createPrivateFiscalTicketKeys,
  type FiscalSecretReader,
} from './fiscalPrivateCustody.ts'
import { createSharedFiscalTicketLoader } from './fiscalSharedTickets.ts'
import { createFiscalTicketCache, type WsaaTicketLoader } from './fiscalTicketCache.ts'
import { createWsaaTicketSource } from './fiscalWsaa.ts'
import type { FiscalAuthClient, FiscalWorkerBinding } from './fiscalWorkerAuthorization.ts'
import { buildFiscalAuthForCuit, escapeFiscalXml } from './fiscalReconciliation.ts'
import {
  buildPrivateFiscalDetailXml,
  decodePrivateFiscalEmissionReceipt,
  postPrivateFiscalWsfe,
} from './fiscalWsfeEmission.ts'
import {
  fiscalXmlChildren,
  fiscalXmlList,
  fiscalXmlNumber,
  fiscalXmlOne,
  fiscalXmlSchema,
  fiscalXmlText,
  parseFiscalXmlRoot,
  withFiscalDeadline,
} from './fiscalVoucherXml.ts'

const SOAP_NS = 'http://schemas.xmlsoap.org/soap/envelope/'
const WSFE_NS = 'http://ar.gov.afip.dif.FEV1/'
const XSI_NS = 'http://www.w3.org/2001/XMLSchema-instance'

export interface ProductionIvaLine {
  id: number
  base: string
  importe: string
}

export interface ProductionTributoLine {
  id: number
  descripcion: string
  base: string
  alicuota: string
  importe: string
}

export interface ProductionCbteAsoc {
  tipo: number
  puntoVenta: number
  numero: number
  cuit: string
  fecha: string
}

export interface ProductionVoucherBody {
  version: 1
  entorno: 'PRODUCCION'
  cuitEmisor: string
  puntoVenta: number
  tipoComprobante: number
  numero: number
  concepto: number
  tipoDocumento: number
  numeroDocumento: string
  condicionIvaReceptor: number
  fecha: string
  servicioDesde: string | null
  servicioHasta: string | null
  vencimientoPago: string | null
  moneda: 'PES'
  cotizacion: '1'
  importes: {
    total: string
    neto: string
    iva: string
    noGravado: string
    exento: string
    tributos: string
  }
  iva: ProductionIvaLine[]
  tributos: ProductionTributoLine[]
  comprobantesAsociados?: ProductionCbteAsoc[]
}

export interface ProductionInvoiceInput {
  tipoComprobante: number
  concepto: number
  tipoDocumento: number
  numeroDocumento: string
  condicionIvaReceptor: number
  fecha: string
  servicioDesde?: string | null
  servicioHasta?: string | null
  vencimientoPago?: string | null
  importes: {
    neto: string
    iva: string
    noGravado: string
    exento: string
    tributos: string
  }
  iva: ProductionIvaLine[]
  tributos?: ProductionTributoLine[]
}

export interface ProductionCreditNoteInput {
  fecha: string
  importeTotal?: string
  importes?: {
    neto: string
    iva: string
    noGravado: string
    exento: string
    tributos: string
  }
  iva?: ProductionIvaLine[]
  tributos?: ProductionTributoLine[]
  motivo?: string
}

export interface ProductionServiceContext {
  admin: FiscalAuthClient
  readSecret: FiscalSecretReader
  fetcher: typeof fetch
  cache: ReturnType<typeof createFiscalTicketCache>
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>
    return `{${Object.keys(obj)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`)
      .join(',')}}`
  }
  return JSON.stringify(value)
}

async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text)
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}

function normalizeDecimal(value: unknown, precision = 2): string {
  if (typeof value !== 'string' || value.length > 32 || !/^[0-9]{1,10}(?:\.[0-9]{1,8})?$/.test(value)) {
    throw new Error('FISCAL_PROD_DECIMAL_INVALIDO')
  }
  const [whole, fraction = ''] = value.split('.')
  if (/[1-9]/.test(fraction.slice(precision))) {
    throw new Error('FISCAL_PROD_DECIMAL_INVALIDO')
  }
  return `${BigInt(whole)}.${fraction.slice(0, precision).padEnd(precision, '0')}`
}

function centsOf(dec: string): bigint {
  return BigInt(dec.replace('.', ''))
}

function rpcErrMessage(err: unknown, fallback: string): string {
  if (err && typeof err === 'object' && 'message' in err && typeof (err as { message?: unknown }).message === 'string') {
    return (err as { message: string }).message
  }
  return fallback
}

function validYyyyMmDd(value: unknown): string {
  if (typeof value !== 'string' || !/^[0-9]{8}$/.test(value)) {
    throw new Error('FISCAL_PROD_FECHA_INVALIDA')
  }
  const y = Number(value.slice(0, 4))
  const m = Number(value.slice(4, 6))
  const d = Number(value.slice(6, 8))
  const leap = y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0)
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
  if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > days[m - 1]) {
    throw new Error('FISCAL_PROD_FECHA_INVALIDA')
  }
  return value
}

export function buildProductionQrUrl(
  body: ProductionVoucherBody,
  cae: string,
  caeVencimiento?: string,
): string {
  const firstAsoc = body.comprobantesAsociados?.[0]
  const cbteAsoc: CanonicalCbteAsoc | null = isCreditNoteVoucherType(body.tipoComprobante)
    ? firstAsoc
      ? {
          tipo: firstAsoc.tipo as 1 | 6 | 11,
          puntoVenta: firstAsoc.puntoVenta,
          numero: firstAsoc.numero,
          cuit: firstAsoc.cuit,
          fecha: firstAsoc.fecha,
        }
      : null
    : null
  return buildCanonicalArcaQr({
    entorno: 'PRODUCCION',
    fecha: body.fecha,
    cuitEmisor: body.cuitEmisor,
    puntoVenta: body.puntoVenta,
    tipoComprobante: body.tipoComprobante,
    numeroComprobante: body.numero,
    importeTotal: body.importes.total,
    moneda: body.moneda,
    cotizacion: body.cotizacion,
    tipoDocReceptor: body.tipoDocumento,
    nroDocReceptor: body.numeroDocumento,
    cae,
    caeVencimiento: caeVencimiento ?? body.fecha,
    cbteAsoc,
  }).url
}

function createProductionTicketLoader(ctx: ProductionServiceContext): WsaaTicketLoader {
  const caExpectation = readProductionCaExpectation(ctx.readSecret)
  const custody = createPrivateFiscalCustody(ctx.readSecret, 'PRODUCCION')
  const keys = createPrivateFiscalTicketKeys(ctx.readSecret, 'PRODUCCION')
  const wsaa = createWsaaTicketSource(custody, ctx.fetcher, {
    environment: 'PRODUCCION',
    caExpectation,
  })
  return createSharedFiscalTicketLoader(ctx.admin, keys, wsaa, {
    environment: 'PRODUCCION',
    delegatedCertificateMode: true,
  })
}

function buildWsfeSoapRequest(action: string, innerXml: string): Request {
  const profile = getFiscalEnvironmentProfile('PRODUCCION')
  const endpoint = assertFiscalEndpointUrlMatchesEnvironment('PRODUCCION', 'WSFEV1', profile.wsfev1Url)
  const envelope = `<s:Envelope xmlns:s="${SOAP_NS}"><s:Body><${action} xmlns="${WSFE_NS}">${innerXml}</${action}></s:Body></s:Envelope>`
  return new Request(endpoint, {
    method: 'POST',
    redirect: 'error',
    headers: {
      'Content-Type': 'text/xml; charset=utf-8',
      SOAPAction: `"${WSFE_NS}${action}"`,
    },
    body: envelope,
  })
}

async function consultLastAuthorizedProduction(
  cuitEmisor: string,
  puntoVenta: number,
  tipoComprobante: number,
  ticket: { token: string; sign: string; expiresAt: number },
  fetcher: typeof fetch,
): Promise<number> {
  const authXml = buildFiscalAuthForCuit(cuitEmisor, ticket)
  const req = buildWsfeSoapRequest(
    'FECompUltimoAutorizado',
    `${authXml}<PtoVta>${puntoVenta}</PtoVta><CbteTipo>${tipoComprobante}</CbteTipo>`,
  )
  const xml = await postPrivateFiscalWsfe(req, fetcher, 15000, ticket.expiresAt, undefined, undefined, 'PRODUCCION')
  const root = parseFiscalXmlRoot(xml)
  if (root.namespaceURI !== SOAP_NS || root.localName !== 'Envelope') throw new Error('FISCAL_WSFE_XML_INVALIDO')
  fiscalXmlSchema(root, ['Header', 'Body'], SOAP_NS)
  const body = fiscalXmlOne(root, 'Body', true, SOAP_NS)!
  fiscalXmlSchema(body, ['FECompUltimoAutorizadoResponse'])
  const resp = fiscalXmlOne(body, 'FECompUltimoAutorizadoResponse')!
  fiscalXmlSchema(resp, ['FECompUltimoAutorizadoResult'])
  const res = fiscalXmlOne(resp, 'FECompUltimoAutorizadoResult')!
  fiscalXmlSchema(res, ['PtoVta', 'CbteTipo', 'CbteNro', 'Errors', 'Events'])
  const errs = fiscalXmlList(res, 'Errors', 'Err', ['Code', 'Msg'])
  if (errs.length > 0) throw new Error('FISCAL_WSFE_ULTIMO_ERROR')
  if (fiscalXmlNumber(res, 'PtoVta') !== puntoVenta || fiscalXmlNumber(res, 'CbteTipo') !== tipoComprobante) {
    throw new Error('FISCAL_WSFE_SERIE_NO_COINCIDE')
  }
  const nro = fiscalXmlNumber(res, 'CbteNro')
  if (nro < 0 || nro > 99999998) throw new Error('FISCAL_WSFE_NUMERO_FUERA_RANGO')
  return nro
}

export type ProductionVoucherConsultOutcome =
  | {
      estado: 'AUTORIZACION_COINCIDENTE'
      cae: string
      vencimiento: string
      procesadoEn: string | null
    }
  | { estado: 'NO_ENCONTRADO'; codigo: 602 }
  | { estado: 'SIN_CONFIRMACION'; motivo: string }

async function consultProductionVoucherInArca(
  expected: ProductionVoucherBody,
  ticket: { token: string; sign: string; expiresAt: number },
  fetcher: typeof fetch,
): Promise<ProductionVoucherConsultOutcome> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 15000)
  let response: Response | undefined
  try {
    const authXml = buildFiscalAuthForCuit(expected.cuitEmisor, ticket)
    const req = buildWsfeSoapRequest(
      'FECompConsultar',
      `${authXml}<FeCompConsReq><CbteTipo>${expected.tipoComprobante}</CbteTipo><CbteNro>${expected.numero}</CbteNro><PtoVta>${expected.puntoVenta}</PtoVta></FeCompConsReq>`,
    )
    if (ticket.expiresAt <= Date.now() + 15000) {
      return { estado: 'SIN_CONFIRMACION', motivo: 'TA_EXPIRADO' }
    }
    response = await withFiscalDeadline(fetcher(new Request(req, { signal: controller.signal })), controller.signal)
    if (
      response.status !== 200
      || response.redirected
      || !/^(text\/xml|application\/soap\+xml)(?:;|$)/i.test(response.headers.get('content-type') ?? '')
    ) {
      return { estado: 'SIN_CONFIRMACION', motivo: 'TRANSPORTE_NO_CONFIRMADO' }
    }
    const xml = await withFiscalDeadline(response.text(), controller.signal)
    const root = parseFiscalXmlRoot(xml)
    if (root.namespaceURI !== SOAP_NS || root.localName !== 'Envelope') {
      return { estado: 'SIN_CONFIRMACION', motivo: 'XML_INVALIDO' }
    }
    fiscalXmlSchema(root, ['Header', 'Body'], SOAP_NS)
    const body = fiscalXmlOne(root, 'Body', true, SOAP_NS)!
    fiscalXmlSchema(body, ['FECompConsultarResponse'])
    const resp = fiscalXmlOne(body, 'FECompConsultarResponse')!
    fiscalXmlSchema(resp, ['FECompConsultarResult'])
    const res = fiscalXmlOne(resp, 'FECompConsultarResult')!
    fiscalXmlSchema(res, ['ResultGet', 'Errors', 'Events'])

    const errNodes = fiscalXmlList(res, 'Errors', 'Err', ['Code', 'Msg'])
    const voucher = fiscalXmlOne(res, 'ResultGet', false)
    const isNilVoucher = !voucher || ['true', '1'].includes(voucher.getAttributeNS(XSI_NS, 'nil') ?? '')

    if (errNodes.length === 1 && isNilVoucher && fiscalXmlNumber(errNodes[0], 'Code') === 602) {
      return { estado: 'NO_ENCONTRADO', codigo: 602 }
    }
    if (errNodes.length > 0 || isNilVoucher || !voucher) {
      return { estado: 'SIN_CONFIRMACION', motivo: 'SIN_RESULTADO_ARCA' }
    }

    // Permitir CbtesAsoc para Notas de Crédito
    const allowedVoucherFields = [
      'Concepto', 'DocTipo', 'DocNro', 'CbteDesde', 'CbteHasta', 'CbteFch',
      'ImpTotal', 'ImpTotConc', 'ImpNeto', 'ImpOpEx', 'ImpTrib', 'ImpIVA',
      'FchServDesde', 'FchServHasta', 'FchVtoPago', 'MonId', 'MonCotiz',
      'CanMisMonExt', 'CondicionIVAReceptorId', 'Iva', 'Tributos', 'CbtesAsoc',
      'Resultado', 'CodAutorizacion', 'EmisionTipo', 'FchVto', 'FchProceso',
      'Observaciones', 'PtoVta', 'CbteTipo',
    ]
    for (const child of fiscalXmlChildren(voucher)) {
      if ((child.namespaceURI ?? '') !== WSFE_NS || !allowedVoucherFields.includes(child.localName ?? '')) {
        return { estado: 'SIN_CONFIRMACION', motivo: 'CAMPO_DESCONOCIDO' }
      }
    }

    const desde = fiscalXmlNumber(voucher, 'CbteDesde')
    const hasta = fiscalXmlNumber(voucher, 'CbteHasta')
    const ptoVta = fiscalXmlNumber(voucher, 'PtoVta')
    const cbteTipo = fiscalXmlNumber(voucher, 'CbteTipo')
    const concepto = fiscalXmlNumber(voucher, 'Concepto')
    const docTipo = fiscalXmlNumber(voucher, 'DocTipo')
    const docNroRaw = fiscalXmlText(voucher, 'DocNro')
    const condRec = fiscalXmlNumber(voucher, 'CondicionIVAReceptorId')
    const cbteFch = fiscalXmlText(voucher, 'CbteFch')
    const impTotal = normalizeDecimal(fiscalXmlText(voucher, 'ImpTotal'))
    const impNeto = normalizeDecimal(fiscalXmlText(voucher, 'ImpNeto'))
    const impIva = normalizeDecimal(fiscalXmlText(voucher, 'ImpIVA'))
    const impNoGrav = normalizeDecimal(fiscalXmlText(voucher, 'ImpTotConc'))
    const impExento = normalizeDecimal(fiscalXmlText(voucher, 'ImpOpEx'))
    const impTrib = normalizeDecimal(fiscalXmlText(voucher, 'ImpTrib'))

    if (
      desde !== expected.numero
      || hasta !== expected.numero
      || ptoVta !== expected.puntoVenta
      || cbteTipo !== expected.tipoComprobante
      || concepto !== expected.concepto
      || docTipo !== expected.tipoDocumento
      || !/^[0-9]{1,11}$/.test(docNroRaw)
      || BigInt(docNroRaw).toString() !== expected.numeroDocumento
      || condRec !== expected.condicionIvaReceptor
      || cbteFch !== expected.fecha
      || impTotal !== expected.importes.total
      || impNeto !== expected.importes.neto
      || impIva !== expected.importes.iva
      || impNoGrav !== expected.importes.noGravado
      || impExento !== expected.importes.exento
      || impTrib !== expected.importes.tributos
    ) {
      return { estado: 'SIN_CONFIRMACION', motivo: 'DATOS_DISTINTOS' }
    }

    const resultado = fiscalXmlText(voucher, 'Resultado')
    const emisionTipo = fiscalXmlText(voucher, 'EmisionTipo')
    const cae = fiscalXmlText(voucher, 'CodAutorizacion')
    const vto = validYyyyMmDd(fiscalXmlText(voucher, 'FchVto'))
    const procesadoEn = fiscalXmlText(voucher, 'FchProceso', false) || null

    if (
      resultado !== 'A'
      || emisionTipo !== 'CAE'
      || !/^[0-9]{14}$/.test(cae)
      || cae === '00000000000000'
      || vto < expected.fecha
    ) {
      return { estado: 'SIN_CONFIRMACION', motivo: 'CAE_NO_VALIDO' }
    }

    return {
      estado: 'AUTORIZACION_COINCIDENTE',
      cae,
      vencimiento: vto,
      procesadoEn,
    }
  } catch {
    return { estado: 'SIN_CONFIRMACION', motivo: 'ERROR_CONSULTA_ARCA' }
  } finally {
    clearTimeout(timer)
    controller.abort()
    if (response?.body && !response.body.locked) void response.body.cancel().catch(() => {})
  }
}

function validateAndBuildVoucherBody(params: {
  cuitEmisor: string
  puntoVenta: number
  condicionEmisor: string
  totalVenta: string
  condicionesCatalogo: Array<{ id: number; comprobantes: number[] }>
  alicuotasCatalogo: Array<{ id: number }>
  numero: number
  input: ProductionInvoiceInput
  rawThresholdArs?: string
}): ProductionVoucherBody {
  const { input } = params
  const tipoComprobante = Number(input.tipoComprobante)
  if (params.condicionEmisor === 'RESPONSABLE_INSCRIPTO') {
    if (![1, 6].includes(tipoComprobante)) {
      throw new Error('FISCAL_PROD_TIPO_COMPROBANTE_INCOMPATIBLE_EMISOR')
    }
  } else if (tipoComprobante !== 11) {
    throw new Error('FISCAL_PROD_TIPO_COMPROBANTE_INCOMPATIBLE_EMISOR')
  }

  const concepto = Number(input.concepto)
  if (![1, 2, 3].includes(concepto)) throw new Error('FISCAL_PROD_CONCEPTO_INVALIDO')

  const condicionIvaReceptor = Number(input.condicionIvaReceptor)
  if (
    !params.condicionesCatalogo.some(
      (c) => c.id === condicionIvaReceptor && Array.isArray(c.comprobantes) && c.comprobantes.includes(tipoComprobante),
    )
  ) {
    throw new Error('FISCAL_PROD_CONDICION_RECEPTOR_FUERA_CATALOGO')
  }

  const totalNorm = normalizeDecimal(params.totalVenta)
  const tipoDocumento = Number(input.tipoDocumento)
  const numeroDocumento = String(input.numeroDocumento ?? '').trim()

  if (tipoComprobante === 1 && tipoDocumento !== 80) {
    throw new Error('FISCAL_PROD_FACTURA_A_REQUIERE_CUIT_RECEPTOR')
  }

  validateConsumidorFinalIdentification({
    condicionIvaReceptor,
    tipoDocumento,
    numeroDocumento,
    importeTotalCentavos: totalNorm,
    rawThresholdArs: params.rawThresholdArs,
    allowCuilCdi: false,
  })

  const fecha = validYyyyMmDd(input.fecha)
  const servicioDesde = input.servicioDesde ? validYyyyMmDd(input.servicioDesde) : null
  const servicioHasta = input.servicioHasta ? validYyyyMmDd(input.servicioHasta) : null
  const vencimientoPago = input.vencimientoPago ? validYyyyMmDd(input.vencimientoPago) : null

  if (concepto === 1) {
    if (servicioDesde || servicioHasta || vencimientoPago) {
      throw new Error('FISCAL_PROD_FECHAS_SERVICIO_NO_PERMITIDAS')
    }
  } else if (!servicioDesde || !servicioHasta || !vencimientoPago || servicioDesde > servicioHasta || vencimientoPago < fecha) {
    throw new Error('FISCAL_PROD_FECHAS_SERVICIO_INVALIDAS')
  }

  const neto = normalizeDecimal(input.importes.neto)
  const ivaTotal = normalizeDecimal(input.importes.iva)
  const noGravado = normalizeDecimal(input.importes.noGravado)
  const exento = normalizeDecimal(input.importes.exento)
  const tributosTotal = normalizeDecimal(input.importes.tributos)

  if (
    centsOf(neto) + centsOf(ivaTotal) + centsOf(noGravado) + centsOf(exento) + centsOf(tributosTotal)
    !== centsOf(totalNorm)
  ) {
    throw new Error('FISCAL_PROD_IMPORTES_NO_SUMAN_TOTAL')
  }

  const ivaLines: ProductionIvaLine[] = (input.iva ?? []).map((line) => {
    const id = Number(line.id)
    if (!params.alicuotasCatalogo.some((a) => a.id === id)) {
      throw new Error('FISCAL_PROD_ALICUOTA_FUERA_CATALOGO')
    }
    return { id, base: normalizeDecimal(line.base), importe: normalizeDecimal(line.importe) }
  })

  const sumIva = ivaLines.reduce((acc, l) => acc + centsOf(l.importe), 0n)
  const sumBaseIva = ivaLines.reduce((acc, l) => acc + centsOf(l.base), 0n)
  if (sumIva !== centsOf(ivaTotal)) {
    throw new Error('FISCAL_PROD_DETALLE_IVA_INCONSISTENTE')
  }
  if (tipoComprobante === 11) {
    if (ivaLines.length > 0 || centsOf(ivaTotal) !== 0n || centsOf(noGravado) !== 0n || centsOf(exento) !== 0n) {
      throw new Error('FISCAL_PROD_FACTURA_C_SIN_IVA_DISCRIMINADO')
    }
  } else if (sumBaseIva !== centsOf(neto)) {
    throw new Error('FISCAL_PROD_BASE_IVA_NO_COINCIDE_NETO')
  }

  const tributosLines: ProductionTributoLine[] = (input.tributos ?? []).map((t) => {
    const desc = String(t.descripcion ?? '').trim()
    if (!desc || desc.length > 80) throw new Error('FISCAL_PROD_TRIBUTO_INVALIDO')
    escapeFiscalXml(desc)
    return {
      id: Number(t.id),
      descripcion: desc,
      base: normalizeDecimal(t.base),
      alicuota: normalizeDecimal(t.alicuota, 4),
      importe: normalizeDecimal(t.importe),
    }
  })
  const sumTrib = tributosLines.reduce((acc, t) => acc + centsOf(t.importe), 0n)
  if (sumTrib !== centsOf(tributosTotal)) {
    throw new Error('FISCAL_PROD_TRIBUTOS_INCONSISTENTES')
  }

  return {
    version: 1,
    entorno: 'PRODUCCION',
    cuitEmisor: params.cuitEmisor,
    puntoVenta: params.puntoVenta,
    tipoComprobante,
    numero: params.numero,
    concepto,
    tipoDocumento,
    numeroDocumento,
    condicionIvaReceptor,
    fecha,
    servicioDesde,
    servicioHasta,
    vencimientoPago,
    moneda: 'PES',
    cotizacion: '1',
    importes: {
      total: totalNorm,
      neto,
      iva: ivaTotal,
      noGravado,
      exento,
      tributos: tributosTotal,
    },
    iva: ivaLines,
    tributos: tributosLines,
  }
}

export async function consultarEstadoVentaProduccion(
  ctx: ProductionServiceContext,
  actorAuthId: string,
  ventaId: string,
): Promise<Record<string, unknown>> {
  const ctxRes = await ctx.admin.rpc('cargar_contexto_emision_produccion', {
    p_actor_auth_id: actorAuthId,
    p_venta_id: ventaId,
  })
  if (ctxRes.error || !ctxRes.data || typeof ctxRes.data !== 'object') {
    throw new Error(rpcErrMessage(ctxRes.error, 'FISCAL_PROD_CONTEXTO_NO_DISPONIBLE'))
  }
  const raw = ctxRes.data as Record<string, unknown>
  const emisorRaw = (raw.emisor ?? {}) as Record<string, unknown>
  const opActiva = raw.operacion_activa as Record<string, unknown> | null

  let detalleOperacion: Record<string, unknown> | null = null
  if (opActiva && typeof opActiva.operacion_id === 'string') {
    const opRes = await ctx.admin.rpc('cargar_operacion_factura_produccion', {
      p_actor_auth_id: actorAuthId,
      p_operacion_id: opActiva.operacion_id,
    })
    if (!opRes.error && opRes.data && typeof opRes.data === 'object') {
      const opData = opRes.data as Record<string, unknown>
      const aut = opData.autorizacion as Record<string, unknown> | null
      const cuerpo = opData.cuerpo as ProductionVoucherBody | undefined
      detalleOperacion = {
        operacion_id: opData.operacion_id,
        estado: opData.estado_reserva,
        cuit_emisor: opData.cuit_emisor,
        punto_venta: opData.punto_venta,
        tipo_comprobante: opData.tipo_comprobante,
        numero: opData.numero,
        solicitud_sha256: opData.solicitud_sha256,
        requiere_conciliacion: opData.estado_reserva === 'ENVIO_INCIERTO',
        presentacion_emisor: opData.presentacion_emisor,
        comprobante: cuerpo ?? null,
        cae: aut?.cae ?? null,
        cae_vencimiento: aut?.vencimiento ?? null,
        procesado_en: aut?.procesado_en ?? null,
        qr_url: aut?.cae && aut?.vencimiento && cuerpo
          ? buildProductionQrUrl(cuerpo, String(aut.cae), String(aut.vencimiento))
          : null,
      }
    }
  }

  return {
    entorno: 'PRODUCCION',
    venta: raw.venta,
    emisor: {
      existe: Boolean(emisorRaw.existe),
      habilitado: Boolean(emisorRaw.habilitado),
      cuit_emisor: emisorRaw.cuit_emisor ?? null,
      punto_venta: emisorRaw.punto_venta ?? null,
      razon_social: emisorRaw.razon_social ?? null,
      domicilio_comercial: emisorRaw.domicilio_comercial ?? null,
      condicion_iva: emisorRaw.condicion_iva ?? null,
      ingresos_brutos: emisorRaw.ingresos_brutos ?? null,
      inicio_actividades: emisorRaw.inicio_actividades ?? null,
      certificado_delegado_vinculado: Boolean(emisorRaw.credencial_id && emisorRaw.certificado_sha256),
    },
    parametros: raw.parametros,
    factura: detalleOperacion,
  }
}

export async function conciliarFacturaProduccion(
  ctx: ProductionServiceContext,
  actorAuthId: string,
  operacionId: string,
  conciliacionId: string,
): Promise<Record<string, unknown>> {
  const opRes = await ctx.admin.rpc('cargar_operacion_factura_produccion', {
    p_actor_auth_id: actorAuthId,
    p_operacion_id: operacionId,
  })
  if (opRes.error || !opRes.data || typeof opRes.data !== 'object') {
    throw new Error(rpcErrMessage(opRes.error, 'FISCAL_PROD_OPERACION_NO_DISPONIBLE'))
  }
  const opData = opRes.data as Record<string, unknown>
  const cuerpo = opData.cuerpo as ProductionVoucherBody
  const sha = String(opData.solicitud_sha256)

  if (opData.estado_reserva === 'AUTORIZADA' && opData.autorizacion) {
    const aut = opData.autorizacion as Record<string, unknown>
    return {
      operacion_id: operacionId,
      estado: 'AUTORIZADA',
      cuit_emisor: cuerpo.cuitEmisor,
      punto_venta: cuerpo.puntoVenta,
      tipo_comprobante: cuerpo.tipoComprobante,
      numero: cuerpo.numero,
      cae: aut.cae,
      cae_vencimiento: aut.vencimiento,
      qr_url: buildProductionQrUrl(cuerpo, String(aut.cae), String(aut.vencimiento)),
      presentacion_emisor: opData.presentacion_emisor,
      comprobante: cuerpo,
      puede_reenviar: false,
    }
  }

  if (opData.estado_reserva !== 'ENVIO_INCIERTO') {
    throw new Error('FISCAL_PROD_ESTADO_NO_CONCILIABLE')
  }

  const rawBinding = opData.binding as Record<string, unknown>
  const binding: FiscalWorkerBinding = {
    version: 1,
    entorno: 'PRODUCCION',
    servicio: 'wsfe',
    operacion_id: operacionId,
    kiosco_id: String(rawBinding.kiosco_id),
    usuario_id: String(rawBinding.usuario_id),
    cuit_emisor: String(rawBinding.cuit_emisor),
    punto_venta: Number(rawBinding.punto_venta),
    credencial_id: String(rawBinding.credencial_id),
    certificado_sha256: String(rawBinding.certificado_sha256),
    revision: Number(rawBinding.revision),
  }

  const ticketLoader = createProductionTicketLoader(ctx)
  const ticket = await ctx.cache.get(binding, ticketLoader)
  const consultOutcome = await consultProductionVoucherInArca(cuerpo, ticket, ctx.fetcher)

  if (consultOutcome.estado === 'AUTORIZACION_COINCIDENTE') {
    const closed = await ctx.admin.rpc('registrar_conciliacion_factura_produccion', {
      p_actor_auth_id: actorAuthId,
      p_operacion_id: operacionId,
      p_conciliacion_id: conciliacionId,
      p_solicitud_sha256: sha,
      p_estado: 'AUTORIZADA',
      p_cae: consultOutcome.cae,
      p_vencimiento: consultOutcome.vencimiento,
      p_procesado_en: consultOutcome.procesadoEn,
      p_decision: { estado: 'AUTORIZACION_COINCIDENTE' },
      p_resultado: consultOutcome,
    })
    if (closed.error) throw new Error(rpcErrMessage(closed.error, 'FISCAL_PROD_CONCILIACION_ERROR'))
    return {
      operacion_id: operacionId,
      estado: 'AUTORIZADA',
      cuit_emisor: cuerpo.cuitEmisor,
      punto_venta: cuerpo.puntoVenta,
      tipo_comprobante: cuerpo.tipoComprobante,
      numero: cuerpo.numero,
      cae: consultOutcome.cae,
      cae_vencimiento: consultOutcome.vencimiento,
      procesado_en: consultOutcome.procesadoEn,
      qr_url: buildProductionQrUrl(cuerpo, consultOutcome.cae, consultOutcome.vencimiento),
      presentacion_emisor: opData.presentacion_emisor,
      comprobante: cuerpo,
      puede_reenviar: false,
    }
  }

  const respEmision = opData.respuesta_emision as Record<string, unknown> | null
  if (consultOutcome.estado === 'NO_ENCONTRADO' && respEmision?.estado === 'RECHAZO_RECIBIDO') {
    const rej = await ctx.admin.rpc('registrar_conciliacion_factura_produccion', {
      p_actor_auth_id: actorAuthId,
      p_operacion_id: operacionId,
      p_conciliacion_id: conciliacionId,
      p_solicitud_sha256: sha,
      p_estado: 'RECHAZO_CONFIRMADO',
      p_decision: { estado: 'RECHAZO_CONFIRMADO', codigo_arca: 602 },
      p_resultado: consultOutcome,
    })
    if (rej.error) throw new Error(rpcErrMessage(rej.error, 'FISCAL_PROD_CONCILIACION_ERROR'))
    return {
      operacion_id: operacionId,
      estado: 'RECHAZO_CORREGIDO',
      numero: cuerpo.numero,
      requiere_conciliacion: false,
      puede_reenviar: false,
    }
  }

  await ctx.admin.rpc('registrar_conciliacion_factura_produccion', {
    p_actor_auth_id: actorAuthId,
    p_operacion_id: operacionId,
    p_conciliacion_id: conciliacionId,
    p_solicitud_sha256: sha,
    p_estado: 'PENDIENTE_CONCILIACION',
    p_decision: { estado: 'PENDIENTE_CONCILIACION' },
    p_resultado: consultOutcome,
  })

  return {
    operacion_id: operacionId,
    estado: 'ENVIO_INCIERTO',
    cuit_emisor: cuerpo.cuitEmisor,
    punto_venta: cuerpo.puntoVenta,
    tipo_comprobante: cuerpo.tipoComprobante,
    numero: cuerpo.numero,
    requiere_conciliacion: true,
    puede_reenviar: false,
  }
}

export async function prepararYEmitirFacturaProduccion(
  ctx: ProductionServiceContext,
  actorAuthId: string,
  params: {
    ventaId: string
    operacionId: string
    intentoId: string
    conciliacionId: string
    entrada: ProductionInvoiceInput
  },
): Promise<Record<string, unknown>> {
  const ctxRes = await ctx.admin.rpc('cargar_contexto_emision_produccion', {
    p_actor_auth_id: actorAuthId,
    p_venta_id: params.ventaId,
  })
  if (ctxRes.error || !ctxRes.data || typeof ctxRes.data !== 'object') {
    throw new Error(rpcErrMessage(ctxRes.error, 'FISCAL_PROD_CONTEXTO_NO_DISPONIBLE'))
  }
  const rawCtx = ctxRes.data as Record<string, unknown>
  const venta = rawCtx.venta as Record<string, unknown>
  const emisor = rawCtx.emisor as Record<string, unknown>
  const parametros = rawCtx.parametros as Record<string, unknown>
  const opActiva = rawCtx.operacion_activa as Record<string, unknown> | null

  // Si ya hay una operación en ENVIO_INCIERTO o AUTORIZADA para esta venta, conciliar sin re-emitir
  if (
    opActiva
    && typeof opActiva.operacion_id === 'string'
    && ['ENVIO_INCIERTO', 'AUTORIZADA'].includes(String(opActiva.estado_reserva))
  ) {
    return conciliarFacturaProduccion(ctx, actorAuthId, opActiva.operacion_id, params.conciliacionId)
  }

  if (venta.incluye_recepcion_envases) {
    throw new Error('FISCAL_ENVASES_REQUIERE_CRITERIO_CONFIRMADO')
  }
  if (venta.tiene_devolucion_comercial) {
    throw new Error('FISCAL_VENTA_CON_DEVOLUCION_COMERCIAL')
  }
  if (!emisor.existe || !emisor.habilitado || !emisor.credencial_id || !emisor.certificado_sha256) {
    throw new Error('FISCAL_PROD_EMISOR_NO_HABILITADO')
  }
  if (!parametros.vigente) {
    throw new Error('FISCAL_PROD_PARAMETROS_NO_VIGENTES')
  }

  const rawThresholdArs = ctx.readSecret('ARCA_CONSUMIDOR_FINAL_UMBRAL_ARS')
  // Pre-validar antes de consultar numeración remota
  validateAndBuildVoucherBody({
    cuitEmisor: String(emisor.cuit_emisor),
    puntoVenta: Number(emisor.punto_venta),
    condicionEmisor: String(emisor.condicion_iva),
    totalVenta: String(venta.total),
    condicionesCatalogo: parametros.condiciones as Array<{ id: number; comprobantes: number[] }>,
    alicuotasCatalogo: parametros.alicuotas as Array<{ id: number }>,
    numero: 1,
    input: params.entrada,
    rawThresholdArs,
  })

  const binding: FiscalWorkerBinding = {
    version: 1,
    entorno: 'PRODUCCION',
    servicio: 'wsfe',
    operacion_id: params.operacionId,
    kiosco_id: String(venta.kiosco_id),
    usuario_id: String(rawCtx.actor_usuario_id),
    cuit_emisor: String(emisor.cuit_emisor),
    punto_venta: Number(emisor.punto_venta),
    credencial_id: String(emisor.credencial_id),
    certificado_sha256: String(emisor.certificado_sha256),
    revision: Number(emisor.revision),
  }

  const ticketLoader = createProductionTicketLoader(ctx)
  const ticket = await ctx.cache.get(binding, ticketLoader)
  const ultimo = await consultLastAuthorizedProduction(
    binding.cuit_emisor,
    binding.punto_venta,
    Number(params.entrada.tipoComprobante),
    ticket,
    ctx.fetcher,
  )

  const numero = ultimo + 1
  const cuerpo = validateAndBuildVoucherBody({
    cuitEmisor: binding.cuit_emisor,
    puntoVenta: binding.punto_venta,
    condicionEmisor: String(emisor.condicion_iva),
    totalVenta: String(venta.total),
    condicionesCatalogo: parametros.condiciones as Array<{ id: number; comprobantes: number[] }>,
    alicuotasCatalogo: parametros.alicuotas as Array<{ id: number }>,
    numero,
    input: params.entrada,
    rawThresholdArs,
  })
  const cuerpoCanonico = canonicalJson(cuerpo)
  const solicitudSha256 = await sha256Hex(cuerpoCanonico)

  const resReserva = await ctx.admin.rpc('preparar_y_reservar_factura_produccion', {
    p_actor_auth_id: actorAuthId,
    p_venta_id: params.ventaId,
    p_operacion_id: params.operacionId,
    p_tipo_comprobante: cuerpo.tipoComprobante,
    p_ultimo_autorizado: ultimo,
    p_numero: numero,
    p_datos_preparacion: params.entrada as unknown as Record<string, unknown>,
    p_cuerpo_canonico: cuerpoCanonico,
    p_solicitud_sha256: solicitudSha256,
  })
  if (resReserva.error) {
    throw new Error(rpcErrMessage(resReserva.error, 'FISCAL_PROD_RESERVA_ERROR'))
  }

  let intencionPersistida = false
  try {
    const authXml = buildFiscalAuthForCuit(cuerpo.cuitEmisor, ticket)
    const detailXml = buildPrivateFiscalDetailXml(cuerpo as never)
    const req = buildWsfeSoapRequest(
      'FECAESolicitar',
      `${authXml}<FeCAEReq><FeCabReq><CantReg>1</CantReg><PtoVta>${cuerpo.puntoVenta}</PtoVta><CbteTipo>${cuerpo.tipoComprobante}</CbteTipo></FeCabReq><FeDetReq><FECAEDetRequest>${detailXml}</FECAEDetRequest></FeDetReq></FeCAEReq>`,
    )

    const xmlResp = await postPrivateFiscalWsfe(
      req,
      ctx.fetcher,
      15000,
      ticket.expiresAt,
      async () => {
        const ack = await ctx.admin.rpc('registrar_intencion_envio_factura_produccion', {
          p_actor_auth_id: actorAuthId,
          p_operacion_id: params.operacionId,
          p_intento_id: params.intentoId,
          p_solicitud_sha256: solicitudSha256,
        })
        if (ack.error) throw new Error(rpcErrMessage(ack.error, 'FISCAL_PROD_INTENCION_ERROR'))
        intencionPersistida = true
      },
      undefined,
      'PRODUCCION',
    )

    const receipt = decodePrivateFiscalEmissionReceipt(xmlResp, cuerpo as never)
    await ctx.admin.rpc('registrar_respuesta_emision_factura_produccion', {
      p_actor_auth_id: actorAuthId,
      p_operacion_id: params.operacionId,
      p_intento_id: params.intentoId,
      p_solicitud_sha256: solicitudSha256,
      p_respuesta: receipt as unknown as Record<string, unknown>,
    })
  } catch (err) {
    if (!intencionPersistida) {
      throw err
    }
    // Si la intención ENVIO_INCIERTO ya quedó registrada y falló la red/timeout,
    // pasamos de inmediato a conciliación FECompConsultar (sin re-enviar jamás).
  }

  return conciliarFacturaProduccion(ctx, actorAuthId, params.operacionId, params.conciliacionId)
}

export async function conciliarNotaCreditoProduccion(
  ctx: ProductionServiceContext,
  actorAuthId: string,
  solicitudId: string,
  conciliacionId: string,
): Promise<Record<string, unknown>> {
  const ncRes = await ctx.admin.rpc('cargar_operacion_nc_produccion', {
    p_actor_auth_id: actorAuthId,
    p_solicitud_id: solicitudId,
  })
  if (ncRes.error || !ncRes.data || typeof ncRes.data !== 'object') {
    throw new Error(rpcErrMessage(ncRes.error, 'FISCAL_PROD_NC_NO_DISPONIBLE'))
  }
  const ncData = ncRes.data as Record<string, unknown>
  const cuerpo = ncData.cuerpo as ProductionVoucherBody
  const sha = String(ncData.cuerpo_sha256)

  if (ncData.estado_reserva === 'AUTORIZADA' && ncData.autorizacion) {
    const aut = ncData.autorizacion as Record<string, unknown>
    return {
      solicitud_id: solicitudId,
      operacion_origen_id: ncData.operacion_origen_id,
      estado: 'AUTORIZADA',
      tipo_comprobante: cuerpo.tipoComprobante,
      punto_venta: cuerpo.puntoVenta,
      numero: cuerpo.numero,
      cae: aut.cae,
      cae_vencimiento: aut.vencimiento,
      qr_url: buildProductionQrUrl(cuerpo, String(aut.cae), String(aut.vencimiento)),
      comprobante: cuerpo,
      puede_reenviar: false,
    }
  }

  if (ncData.estado_reserva !== 'ENVIO_INCIERTO') {
    throw new Error('FISCAL_PROD_NC_ESTADO_NO_CONCILIABLE')
  }

  const rawBinding = ncData.binding as Record<string, unknown>
  const binding: FiscalWorkerBinding = {
    version: 1,
    entorno: 'PRODUCCION',
    servicio: 'wsfe',
    operacion_id: solicitudId,
    kiosco_id: String(rawBinding.kiosco_id),
    usuario_id: String(rawBinding.usuario_id),
    cuit_emisor: String(rawBinding.cuit_emisor),
    punto_venta: Number(rawBinding.punto_venta),
    credencial_id: String(rawBinding.credencial_id),
    certificado_sha256: String(rawBinding.certificado_sha256),
    revision: Number(rawBinding.revision),
  }

  const ticketLoader = createProductionTicketLoader(ctx)
  const ticket = await ctx.cache.get(binding, ticketLoader)
  const consultOutcome = await consultProductionVoucherInArca(cuerpo, ticket, ctx.fetcher)

  if (consultOutcome.estado === 'AUTORIZACION_COINCIDENTE') {
    const closed = await ctx.admin.rpc('registrar_conciliacion_nc_produccion', {
      p_actor_auth_id: actorAuthId,
      p_solicitud_id: solicitudId,
      p_conciliacion_id: conciliacionId,
      p_cuerpo_sha256: sha,
      p_estado: 'AUTORIZADA',
      p_cae: consultOutcome.cae,
      p_vencimiento: consultOutcome.vencimiento,
      p_decision: { estado: 'AUTORIZACION_COINCIDENTE' },
      p_resultado: consultOutcome,
    })
    if (closed.error) throw new Error(rpcErrMessage(closed.error, 'FISCAL_PROD_CONCILIACION_ERROR'))
    return {
      solicitud_id: solicitudId,
      operacion_origen_id: ncData.operacion_origen_id,
      estado: 'AUTORIZADA',
      tipo_comprobante: cuerpo.tipoComprobante,
      punto_venta: cuerpo.puntoVenta,
      numero: cuerpo.numero,
      cae: consultOutcome.cae,
      cae_vencimiento: consultOutcome.vencimiento,
      qr_url: buildProductionQrUrl(cuerpo, consultOutcome.cae, consultOutcome.vencimiento),
      comprobante: cuerpo,
      puede_reenviar: false,
    }
  }

  await ctx.admin.rpc('registrar_conciliacion_nc_produccion', {
    p_actor_auth_id: actorAuthId,
    p_solicitud_id: solicitudId,
    p_conciliacion_id: conciliacionId,
    p_cuerpo_sha256: sha,
    p_estado: 'PENDIENTE_CONCILIACION',
    p_decision: { estado: 'PENDIENTE_CONCILIACION' },
    p_resultado: consultOutcome,
  })

  return {
    solicitud_id: solicitudId,
    operacion_origen_id: ncData.operacion_origen_id,
    estado: 'ENVIO_INCIERTO',
    tipo_comprobante: cuerpo.tipoComprobante,
    punto_venta: cuerpo.puntoVenta,
    numero: cuerpo.numero,
    requiere_conciliacion: true,
    puede_reenviar: false,
  }
}

export async function emitirNotaCreditoProduccion(
  ctx: ProductionServiceContext,
  actorAuthId: string,
  params: {
    ventaId: string
    operacionOrigenId: string
    solicitudId: string
    intentoId: string
    conciliacionId: string
    entrada: ProductionCreditNoteInput
  },
): Promise<Record<string, unknown>> {
  const origenRes = await ctx.admin.rpc('cargar_operacion_factura_produccion', {
    p_actor_auth_id: actorAuthId,
    p_operacion_id: params.operacionOrigenId,
  })
  if (origenRes.error || !origenRes.data || typeof origenRes.data !== 'object') {
    throw new Error(rpcErrMessage(origenRes.error, 'FISCAL_PROD_NC_FACTURA_ORIGEN_NO_DISPONIBLE'))
  }
  const origen = origenRes.data as Record<string, unknown>
  if (origen.venta_id !== params.ventaId || origen.estado_reserva !== 'AUTORIZADA' || !origen.autorizacion) {
    throw new Error('FISCAL_PROD_NC_FACTURA_NO_AUTORIZADA')
  }

  const facturaOrigen = origen.cuerpo as ProductionVoucherBody
  const tipoNc = facturaOrigen.tipoComprobante === 1
    ? 3
    : facturaOrigen.tipoComprobante === 6
      ? 8
      : facturaOrigen.tipoComprobante === 11
        ? 13
        : 0
  if (!tipoNc) throw new Error('FISCAL_PROD_NC_TIPO_ORIGEN_INVALIDO')

  const fechaNc = validYyyyMmDd(params.entrada.fecha)
  if (fechaNc < facturaOrigen.fecha) {
    throw new Error('FISCAL_PROD_NC_FECHA_ANTERIOR_FACTURA')
  }

  // Por defecto NC total exacta de la factura original, o parcial explícita si se informa
  const importesNc = params.entrada.importes
    ? {
        neto: normalizeDecimal(params.entrada.importes.neto),
        iva: normalizeDecimal(params.entrada.importes.iva),
        noGravado: normalizeDecimal(params.entrada.importes.noGravado),
        exento: normalizeDecimal(params.entrada.importes.exento),
        tributos: normalizeDecimal(params.entrada.importes.tributos),
        total: normalizeDecimal(
          params.entrada.importeTotal
            ?? String(
              Number(
                centsOf(normalizeDecimal(params.entrada.importes.neto))
                  + centsOf(normalizeDecimal(params.entrada.importes.iva))
                  + centsOf(normalizeDecimal(params.entrada.importes.noGravado))
                  + centsOf(normalizeDecimal(params.entrada.importes.exento))
                  + centsOf(normalizeDecimal(params.entrada.importes.tributos)),
              ) / 100,
            ),
        ),
      }
    : { ...facturaOrigen.importes }

  if (
    centsOf(importesNc.neto)
      + centsOf(importesNc.iva)
      + centsOf(importesNc.noGravado)
      + centsOf(importesNc.exento)
      + centsOf(importesNc.tributos)
    !== centsOf(importesNc.total)
  ) {
    throw new Error('FISCAL_PROD_NC_IMPORTES_INCONSISTENTES')
  }

  const totalCentavosNc = parseExactArsToCentavos(importesNc.total)
  const totalCentavosOrigen = parseExactArsToCentavos(facturaOrigen.importes.total)
  if (totalCentavosNc > totalCentavosOrigen) {
    throw new Error('FISCAL_PROD_NC_IMPORTE_EXCEDE_FACTURA')
  }

  const ivaNc = params.entrada.iva
    ? params.entrada.iva.map((l) => ({
        id: Number(l.id),
        base: normalizeDecimal(l.base),
        importe: normalizeDecimal(l.importe),
      }))
    : facturaOrigen.iva
  const tributosNc = params.entrada.tributos
    ? params.entrada.tributos.map((t) => ({
        id: Number(t.id),
        descripcion: String(t.descripcion).trim(),
        base: normalizeDecimal(t.base),
        alicuota: normalizeDecimal(t.alicuota, 4),
        importe: normalizeDecimal(t.importe),
      }))
    : facturaOrigen.tributos

  const rawBinding = origen.binding as Record<string, unknown>
  const binding: FiscalWorkerBinding = {
    version: 1,
    entorno: 'PRODUCCION',
    servicio: 'wsfe',
    operacion_id: params.solicitudId,
    kiosco_id: String(rawBinding.kiosco_id),
    usuario_id: String(rawBinding.usuario_id),
    cuit_emisor: String(rawBinding.cuit_emisor),
    punto_venta: Number(rawBinding.punto_venta),
    credencial_id: String(rawBinding.credencial_id),
    certificado_sha256: String(rawBinding.certificado_sha256),
    revision: Number(rawBinding.revision),
  }

  const ticketLoader = createProductionTicketLoader(ctx)
  const ticket = await ctx.cache.get(binding, ticketLoader)
  const ultimoNc = await consultLastAuthorizedProduction(
    binding.cuit_emisor,
    binding.punto_venta,
    tipoNc,
    ticket,
    ctx.fetcher,
  )
  const numeroNc = ultimoNc + 1

  const cuerpoNc: ProductionVoucherBody = {
    version: 1,
    entorno: 'PRODUCCION',
    cuitEmisor: facturaOrigen.cuitEmisor,
    puntoVenta: facturaOrigen.puntoVenta,
    tipoComprobante: tipoNc,
    numero: numeroNc,
    concepto: facturaOrigen.concepto,
    tipoDocumento: facturaOrigen.tipoDocumento,
    numeroDocumento: facturaOrigen.numeroDocumento,
    condicionIvaReceptor: facturaOrigen.condicionIvaReceptor,
    fecha: fechaNc,
    servicioDesde: facturaOrigen.servicioDesde,
    servicioHasta: facturaOrigen.servicioHasta,
    vencimientoPago: facturaOrigen.vencimientoPago,
    moneda: 'PES',
    cotizacion: '1',
    importes: importesNc,
    iva: ivaNc,
    tributos: tributosNc,
    comprobantesAsociados: [
      {
        tipo: facturaOrigen.tipoComprobante,
        puntoVenta: facturaOrigen.puntoVenta,
        numero: facturaOrigen.numero,
        cuit: facturaOrigen.cuitEmisor,
        fecha: facturaOrigen.fecha,
      },
    ],
  }

  const cuerpoCanonico = canonicalJson(cuerpoNc)
  const cuerpoSha256 = await sha256Hex(cuerpoCanonico)

  const resReserva = await ctx.admin.rpc('preparar_y_reservar_nc_produccion', {
    p_actor_auth_id: actorAuthId,
    p_venta_id: params.ventaId,
    p_operacion_origen_id: params.operacionOrigenId,
    p_solicitud_id: params.solicitudId,
    p_ultimo_autorizado: ultimoNc,
    p_numero: numeroNc,
    p_importe: Number(importesNc.total),
    p_solicitud: {
      motivo: (params.entrada.motivo ?? 'Anulación / devolución fiscal').slice(0, 240),
      fecha: fechaNc,
      importe_total: importesNc.total,
    },
    p_cuerpo_canonico: cuerpoCanonico,
    p_cuerpo_sha256: cuerpoSha256,
  })
  if (resReserva.error) throw new Error(rpcErrMessage(resReserva.error, 'FISCAL_PROD_NC_RESERVA_ERROR'))

  let intencionPersistida = false
  try {
    const authXml = buildFiscalAuthForCuit(cuerpoNc.cuitEmisor, ticket)
    const detailXml = buildPrivateFiscalDetailXml(cuerpoNc as never)
    const req = buildWsfeSoapRequest(
      'FECAESolicitar',
      `${authXml}<FeCAEReq><FeCabReq><CantReg>1</CantReg><PtoVta>${cuerpoNc.puntoVenta}</PtoVta><CbteTipo>${cuerpoNc.tipoComprobante}</CbteTipo></FeCabReq><FeDetReq><FECAEDetRequest>${detailXml}</FECAEDetRequest></FeDetReq></FeCAEReq>`,
    )

    const xmlResp = await postPrivateFiscalWsfe(
      req,
      ctx.fetcher,
      15000,
      ticket.expiresAt,
      async () => {
        const ack = await ctx.admin.rpc('registrar_intencion_envio_nc_produccion', {
          p_actor_auth_id: actorAuthId,
          p_solicitud_id: params.solicitudId,
          p_intento_id: params.intentoId,
          p_cuerpo_sha256: cuerpoSha256,
        })
        if (ack.error) throw new Error(rpcErrMessage(ack.error, 'FISCAL_PROD_INTENCION_ERROR'))
        intencionPersistida = true
      },
      undefined,
      'PRODUCCION',
    )
    decodePrivateFiscalEmissionReceipt(xmlResp, cuerpoNc as never)
  } catch (err) {
    if (!intencionPersistida) throw err
  }

  return conciliarNotaCreditoProduccion(ctx, actorAuthId, params.solicitudId, params.conciliacionId)
}

export interface ProductionApplyCreditNoteInput {
  solicitudId: string
  sesionCajaId?: string | null
  reingresaStock?: boolean
  motivo?: 'CAMBIO_PRODUCTO' | 'FALLA_ROTURA' | 'VENCIDO' | 'ERROR_COBRO' | 'OTRO'
  notas?: string | null
}

const VALID_RETURN_MOTIVOS = new Set([
  'CAMBIO_PRODUCTO',
  'FALLA_ROTURA',
  'VENCIDO',
  'ERROR_COBRO',
  'OTRO',
])

export async function aplicarNotaCreditoComercialProduccion(
  ctx: ProductionServiceContext,
  actorAuthId: string,
  params: ProductionApplyCreditNoteInput,
): Promise<Record<string, unknown>> {
  const motivo = params.motivo ?? 'OTRO'
  if (!VALID_RETURN_MOTIVOS.has(motivo)) {
    throw new Error('FISCAL_PROD_NC_MOTIVO_DEVOLUCION_INVALIDO')
  }
  if (params.notas != null && (typeof params.notas !== 'string' || params.notas.length > 1000)) {
    throw new Error('FISCAL_PROD_NC_NOTAS_INVALIDAS')
  }

  const res = await ctx.admin.rpc('aplicar_comercial_nc_produccion', {
    p_actor_auth_id: actorAuthId,
    p_solicitud_id: params.solicitudId,
    p_sesion_caja_id: params.sesionCajaId ?? null,
    p_reingresa_stock: params.reingresaStock ?? true,
    p_motivo: motivo,
    p_notas: params.notas ?? null,
  })
  if (res.error || !res.data || typeof res.data !== 'object') {
    throw new Error(rpcErrMessage(res.error, 'FISCAL_PROD_NC_APLICACION_ERROR'))
  }
  return res.data as Record<string, unknown>
}
