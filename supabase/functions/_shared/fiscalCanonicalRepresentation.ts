/** Contrato canónico compartido y tipado de representación fiscal y QR oficial ARCA
 * para comprobantes autorizados en PRODUCCION y HOMOLOGACION.
 * Cubre los 6 tipos de comprobante:
 *   - Facturas: 1 (Factura A), 6 (Factura B), 11 (Factura C)
 *   - Notas de Crédito: 3 (Nota de Crédito A), 8 (Nota de Crédito B), 13 (Nota de Crédito C)
 * Valida en modo estricto fail-closed: CAE real de 14 dígitos, vencimiento de CAE,
 * número correlativo > 0, importes exactos sin coerción float y CbteAsoc obligatorio en NC. */

export type FiscalEnvironmentKind = 'PRODUCCION' | 'HOMOLOGACION'
export type FiscalInvoiceVoucherType = 1 | 6 | 11
export type FiscalCreditNoteVoucherType = 3 | 8 | 13
export type FiscalSupportedVoucherType = FiscalInvoiceVoucherType | FiscalCreditNoteVoucherType
export type FiscalEmitterIvaCondition = 'RESPONSABLE_INSCRIPTO' | 'MONOTRIBUTO' | 'EXENTO'

export interface FiscalVoucherDescriptor {
  tipo: FiscalSupportedVoucherType
  letra: 'A' | 'B' | 'C'
  codigoArca: '01' | '06' | '11' | '03' | '08' | '13'
  codigo3: '001' | '006' | '011' | '003' | '008' | '013'
  clase: 'FACTURA' | 'NOTA_CREDITO'
  denominacion: string
  denominacionMayuscula: string
  prefijoArchivo: string
  discriminaIva: boolean
  tipoOrigenEsperado: FiscalInvoiceVoucherType | null
}

const VOUCHER_DESCRIPTORS: Readonly<Record<FiscalSupportedVoucherType, Readonly<FiscalVoucherDescriptor>>> = Object.freeze({
  1: Object.freeze({
    tipo: 1,
    letra: 'A',
    codigoArca: '01',
    codigo3: '001',
    clase: 'FACTURA',
    denominacion: 'Factura A',
    denominacionMayuscula: 'FACTURA A',
    prefijoArchivo: 'factura-a',
    discriminaIva: true,
    tipoOrigenEsperado: null,
  }),
  6: Object.freeze({
    tipo: 6,
    letra: 'B',
    codigoArca: '06',
    codigo3: '006',
    clase: 'FACTURA',
    denominacion: 'Factura B',
    denominacionMayuscula: 'FACTURA B',
    prefijoArchivo: 'factura-b',
    discriminaIva: false,
    tipoOrigenEsperado: null,
  }),
  11: Object.freeze({
    tipo: 11,
    letra: 'C',
    codigoArca: '11',
    codigo3: '011',
    clase: 'FACTURA',
    denominacion: 'Factura C',
    denominacionMayuscula: 'FACTURA C',
    prefijoArchivo: 'factura-c',
    discriminaIva: false,
    tipoOrigenEsperado: null,
  }),
  3: Object.freeze({
    tipo: 3,
    letra: 'A',
    codigoArca: '03',
    codigo3: '003',
    clase: 'NOTA_CREDITO',
    denominacion: 'Nota de Crédito A',
    denominacionMayuscula: 'NOTA DE CRÉDITO A',
    prefijoArchivo: 'nota-credito-a',
    discriminaIva: true,
    tipoOrigenEsperado: 1,
  }),
  8: Object.freeze({
    tipo: 8,
    letra: 'B',
    codigoArca: '08',
    codigo3: '008',
    clase: 'NOTA_CREDITO',
    denominacion: 'Nota de Crédito B',
    denominacionMayuscula: 'NOTA DE CRÉDITO B',
    prefijoArchivo: 'nota-credito-b',
    discriminaIva: false,
    tipoOrigenEsperado: 6,
  }),
  13: Object.freeze({
    tipo: 13,
    letra: 'C',
    codigoArca: '13',
    codigo3: '013',
    clase: 'NOTA_CREDITO',
    denominacion: 'Nota de Crédito C',
    denominacionMayuscula: 'NOTA DE CRÉDITO C',
    prefijoArchivo: 'nota-credito-c',
    discriminaIva: false,
    tipoOrigenEsperado: 11,
  }),
})

export function isSupportedFiscalVoucherType(value: unknown): value is FiscalSupportedVoucherType {
  return typeof value === 'number' && Number.isInteger(value) && Object.hasOwn(VOUCHER_DESCRIPTORS, value)
}

export function isCreditNoteVoucherType(value: unknown): value is FiscalCreditNoteVoucherType {
  return value === 3 || value === 8 || value === 13
}

export function getFiscalVoucherDescriptor(tipo: number): Readonly<FiscalVoucherDescriptor> {
  if (!isSupportedFiscalVoucherType(tipo)) {
    throw new Error('FISCAL_TIPO_COMPROBANTE_NO_SOPORTADO')
  }
  return VOUCHER_DESCRIPTORS[tipo]
}

const CONDICION_IVA_EMISOR_LABELS: Readonly<Record<FiscalEmitterIvaCondition, string>> = Object.freeze({
  RESPONSABLE_INSCRIPTO: 'IVA Responsable Inscripto',
  MONOTRIBUTO: 'Responsable Monotributo',
  EXENTO: 'IVA Sujeto Exento',
})

const CONDICION_IVA_RECEPTOR_LABELS: Readonly<Record<number, string>> = Object.freeze({
  1: 'IVA Responsable Inscripto',
  4: 'IVA Sujeto Exento',
  5: 'Consumidor Final',
  6: 'Responsable Monotributo',
  7: 'Sujeto No Categorizado',
  8: 'Proveedor del Exterior',
  9: 'Cliente del Exterior',
  10: 'IVA Liberado - Ley N° 19.640',
  13: 'Monotributista Social',
  15: 'IVA No Alcanzado',
  16: 'Monotributo Trabajador Independiente Promovido',
})

const ALICUOTA_IVA_LABELS: Readonly<Record<number, string>> = Object.freeze({
  3: 'IVA 0%',
  4: 'IVA 10,5%',
  5: 'IVA 21%',
  6: 'IVA 27%',
  8: 'IVA 5%',
  9: 'IVA 2,5%',
})

export function formatCondicionIvaEmisor(condicion: string | null | undefined): string {
  if (!condicion) return 'Responsable Monotributo'
  if (Object.hasOwn(CONDICION_IVA_EMISOR_LABELS, condicion)) {
    return CONDICION_IVA_EMISOR_LABELS[condicion as FiscalEmitterIvaCondition]
  }
  return condicion
}

export function formatCondicionIvaReceptor(
  condicionId: number | null | undefined,
  explicitLabel?: string | null,
): string {
  if (typeof explicitLabel === 'string' && explicitLabel.trim()) {
    return explicitLabel.trim()
  }
  if (typeof condicionId === 'number' && Object.hasOwn(CONDICION_IVA_RECEPTOR_LABELS, condicionId)) {
    return CONDICION_IVA_RECEPTOR_LABELS[condicionId]
  }
  if (typeof condicionId === 'number' && Number.isInteger(condicionId) && condicionId > 0) {
    return `Condición IVA (${condicionId})`
  }
  return 'Consumidor Final'
}

export function formatTipoDocumentoFiscal(tipoDoc: number | null | undefined): string {
  if (tipoDoc === 80) return 'CUIT'
  if (tipoDoc === 86) return 'CUIL'
  if (tipoDoc === 96) return 'DNI'
  if (tipoDoc === 99) return 'Sin identificar'
  if (typeof tipoDoc === 'number' && Number.isInteger(tipoDoc) && tipoDoc > 0) {
    return `Doc. (${tipoDoc})`
  }
  return 'Sin identificar'
}

export function formatAlicuotaIvaLabel(id: number, explicitLabel?: string | null): string {
  if (typeof explicitLabel === 'string' && explicitLabel.trim()) {
    return explicitLabel.trim()
  }
  if (Object.hasOwn(ALICUOTA_IVA_LABELS, id)) {
    return ALICUOTA_IVA_LABELS[id]
  }
  return `IVA código ${id}`
}

export function normalizeFiscalDateToCompact(raw: string): string {
  if (typeof raw !== 'string') throw new Error('FISCAL_FECHA_INVALIDA')
  const trimmed = raw.trim()
  let yStr = ''
  let mStr = ''
  let dStr = ''
  if (/^\d{8}$/.test(trimmed)) {
    yStr = trimmed.slice(0, 4)
    mStr = trimmed.slice(4, 6)
    dStr = trimmed.slice(6, 8)
  } else if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    yStr = trimmed.slice(0, 4)
    mStr = trimmed.slice(5, 7)
    dStr = trimmed.slice(8, 10)
  } else {
    throw new Error('FISCAL_FECHA_INVALIDA')
  }
  const y = Number(yStr)
  const m = Number(mStr)
  const d = Number(dStr)
  const leap = y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0)
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
  if (y < 1900 || y > 2100 || m < 1 || m > 12 || d < 1 || d > days[m - 1]) {
    throw new Error('FISCAL_FECHA_INVALIDA')
  }
  return `${yStr}${mStr}${dStr}`
}

export function formatFiscalDateIso(raw: string): string {
  const c = normalizeFiscalDateToCompact(raw)
  return `${c.slice(0, 4)}-${c.slice(4, 6)}-${c.slice(6, 8)}`
}

export function formatFiscalDateAr(raw: string): string {
  const c = normalizeFiscalDateToCompact(raw)
  return `${c.slice(6, 8)}/${c.slice(4, 6)}/${c.slice(0, 4)}`
}

export function normalizeExactMoneyLexeme(value: string | number): string {
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value <= 0) {
      throw new Error('FISCAL_IMPORTE_INVALIDO')
    }
    return value.toFixed(2)
  }
  if (typeof value !== 'string') {
    throw new Error('FISCAL_IMPORTE_INVALIDO')
  }
  const trimmed = value.trim()
  if (!/^(0|[1-9]\d{0,12})(?:\.\d{1,2})?$/.test(trimmed)) {
    throw new Error('FISCAL_IMPORTE_INVALIDO')
  }
  const [whole, frac = ''] = trimmed.split('.')
  const norm = `${whole}.${frac.padEnd(2, '0')}`
  if (!/[1-9]/.test(norm)) {
    throw new Error('FISCAL_IMPORTE_INVALIDO')
  }
  return norm
}

export function normalizeExactZeroOrPositiveMoneyLexeme(value: string | number): string {
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value < 0) {
      throw new Error('FISCAL_IMPORTE_INVALIDO')
    }
    return value.toFixed(2)
  }
  if (typeof value !== 'string') {
    throw new Error('FISCAL_IMPORTE_INVALIDO')
  }
  const trimmed = value.trim()
  if (!/^(0|[1-9]\d{0,12})(?:\.\d{1,2})?$/.test(trimmed)) {
    throw new Error('FISCAL_IMPORTE_INVALIDO')
  }
  const [whole, frac = ''] = trimmed.split('.')
  return `${whole}.${frac.padEnd(2, '0')}`
}

function encodeBase64Utf8(text: string): string {
  const bytes = new TextEncoder().encode(text)
  let binary = ''
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i])
  }
  return btoa(binary)
}

export interface CanonicalCbteAsoc {
  tipo: FiscalInvoiceVoucherType
  puntoVenta: number
  numero: number
  cuit?: string | null
  fecha?: string | null
}

export interface CanonicalArcaQrInput {
  entorno?: FiscalEnvironmentKind
  fecha: string // YYYYMMDD o YYYY-MM-DD
  cuitEmisor: string | number
  puntoVenta: number
  tipoComprobante: number
  numeroComprobante: number
  importeTotal: string | number
  moneda?: string
  cotizacion?: string | number
  tipoDocReceptor: number
  nroDocReceptor: string | number
  cae: string | number
  caeVencimiento: string // YYYYMMDD o YYYY-MM-DD (requerido fail-closed)
  cbteAsoc?: CanonicalCbteAsoc | null
}

export interface CanonicalArcaQrResult {
  entorno: FiscalEnvironmentKind
  validezFiscal: boolean
  payload: string
  base64Payload: string
  encodedPayload: string
  url: string
}

export function validateCanonicalCbteAsoc(
  tipoComprobante: FiscalSupportedVoucherType,
  cbteAsoc: CanonicalCbteAsoc | null | undefined,
): Readonly<CanonicalCbteAsoc> | null {
  const descriptor = getFiscalVoucherDescriptor(tipoComprobante)
  if (descriptor.clase === 'NOTA_CREDITO') {
    if (!cbteAsoc || typeof cbteAsoc !== 'object') {
      throw new Error('FISCAL_CBTE_ASOC_REQUERIDO')
    }
    if (cbteAsoc.tipo !== descriptor.tipoOrigenEsperado) {
      throw new Error('FISCAL_CBTE_ASOC_TIPO_INCOMPATIBLE')
    }
    if (
      !Number.isInteger(cbteAsoc.puntoVenta)
      || cbteAsoc.puntoVenta < 1
      || cbteAsoc.puntoVenta > 99998
      || !Number.isInteger(cbteAsoc.numero)
      || cbteAsoc.numero < 1
      || cbteAsoc.numero > 99999999
    ) {
      throw new Error('FISCAL_CBTE_ASOC_NUMERACION_INVALIDA')
    }
    const cuitNorm = cbteAsoc.cuit ? String(cbteAsoc.cuit).replace(/\D/g, '') : null
    if (cuitNorm !== null && !/^[1-9]\d{10}$/.test(cuitNorm)) {
      throw new Error('FISCAL_CBTE_ASOC_CUIT_INVALIDO')
    }
    const fechaNorm = cbteAsoc.fecha ? normalizeFiscalDateToCompact(cbteAsoc.fecha) : null
    return Object.freeze({
      tipo: cbteAsoc.tipo,
      puntoVenta: cbteAsoc.puntoVenta,
      numero: cbteAsoc.numero,
      cuit: cuitNorm,
      fecha: fechaNorm,
    })
  }
  if (cbteAsoc !== null && cbteAsoc !== undefined) {
    throw new Error('FISCAL_CBTE_ASOC_NO_PERMITIDO_EN_FACTURA')
  }
  return null
}

/**
 * Construye el QR oficial de ARCA (`https://www.arca.gob.ar/fe/qr/?p=<encodeURIComponent(base64(json))>`)
 * sin coerción float imprecisa ni pérdida de dígitos en CUIT/CAE, rechazando fail-closed
 * comprobantes sin CAE real, sin vencimiento de CAE, sin número o NC sin CbteAsoc.
 */
export function buildCanonicalArcaQr(
  input: Readonly<CanonicalArcaQrInput>,
  options?: { baseUrl?: string },
): Readonly<CanonicalArcaQrResult> {
  if (!input || typeof input !== 'object') {
    throw new Error('FISCAL_QR_ENTRADA_INVALIDA')
  }
  const entorno: FiscalEnvironmentKind = input.entorno ?? 'PRODUCCION'
  if (entorno !== 'PRODUCCION' && entorno !== 'HOMOLOGACION') {
    throw new Error('FISCAL_QR_ENTORNO_INVALIDO')
  }
  if (!isSupportedFiscalVoucherType(input.tipoComprobante)) {
    throw new Error('FISCAL_QR_TIPO_COMPROBANTE_INVALIDO')
  }
  if (!Number.isInteger(input.puntoVenta) || input.puntoVenta < 1 || input.puntoVenta > 99998) {
    throw new Error('FISCAL_QR_PUNTO_VENTA_INVALIDO')
  }
  if (
    !Number.isInteger(input.numeroComprobante)
    || input.numeroComprobante < 1
    || input.numeroComprobante > 99999999
  ) {
    throw new Error('FISCAL_QR_CBTE_NRO_REQUERIDO')
  }

  const caeStr = String(input.cae ?? '').trim()
  if (!/^[1-9]\d{13}$/.test(caeStr)) {
    throw new Error('FISCAL_QR_CAE_REQUERIDO')
  }

  if (typeof input.caeVencimiento !== 'string' || !input.caeVencimiento.trim()) {
    throw new Error('FISCAL_QR_VTO_CAE_REQUERIDO')
  }
  normalizeFiscalDateToCompact(input.caeVencimiento)

  // Validación fail-closed de CbteAsoc en Notas de Crédito (3, 8, 13)
  validateCanonicalCbteAsoc(input.tipoComprobante, input.cbteAsoc)

  const fechaIso = formatFiscalDateIso(input.fecha)
  const cuitStr = String(input.cuitEmisor ?? '').replace(/-/g, '').trim()
  if (!/^[1-9]\d{10}$/.test(cuitStr)) {
    throw new Error('FISCAL_QR_CUIT_INVALIDO')
  }

  const importeLexeme = normalizeExactMoneyLexeme(input.importeTotal)
  const moneda = input.moneda ?? 'PES'
  if (moneda !== 'PES') {
    throw new Error('FISCAL_QR_MONEDA_NO_SOPORTADA')
  }

  const ctzRaw = input.cotizacion !== undefined ? String(input.cotizacion).trim() : '1'
  if (!/^(0|[1-9]\d{0,12})(?:\.\d{1,6})?$/.test(ctzRaw) || !/[1-9]/.test(ctzRaw)) {
    throw new Error('FISCAL_QR_COTIZACION_INVALIDA')
  }

  if (!Number.isInteger(input.tipoDocReceptor) || input.tipoDocReceptor < 1 || input.tipoDocReceptor > 99) {
    throw new Error('FISCAL_QR_TIPO_DOC_RECEPTOR_INVALIDO')
  }

  const nroDocClean = String(input.nroDocReceptor ?? '').replace(/-/g, '').trim()
  if (!/^\d{1,20}$/.test(nroDocClean)) {
    throw new Error('FISCAL_QR_NRO_DOC_RECEPTOR_INVALIDO')
  }
  const nroDocLexeme = input.tipoDocReceptor === 99 ? '0' : nroDocClean.replace(/^0+(?=\d)/, '')
  if (input.tipoDocReceptor !== 99 && nroDocLexeme === '0') {
    throw new Error('FISCAL_QR_NRO_DOC_RECEPTOR_INVALIDO')
  }

  const payload = `{"ver":1,"fecha":${JSON.stringify(fechaIso)},"cuit":${cuitStr},"ptoVta":${input.puntoVenta},"tipoCmp":${input.tipoComprobante},"nroCmp":${input.numeroComprobante},"importe":${importeLexeme},"moneda":"PES","ctz":${ctzRaw},"tipoDocRec":${input.tipoDocReceptor},"nroDocRec":${nroDocLexeme},"tipoCodAut":"E","codAut":${caeStr}}`
  const base64Payload = encodeBase64Utf8(payload)
  const encodedPayload = encodeURIComponent(base64Payload)
  const prefix = options?.baseUrl ?? 'https://www.arca.gob.ar/fe/qr/?p='

  return Object.freeze({
    entorno,
    validezFiscal: entorno === 'PRODUCCION',
    payload,
    base64Payload,
    encodedPayload,
    url: `${prefix}${encodedPayload}`,
  })
}

export interface CanonicalFiscalEmitter {
  cuit: string
  razonSocial: string
  domicilioComercial: string
  condicionIva: FiscalEmitterIvaCondition
  ingresosBrutos: string
  inicioActividades: string // YYYYMMDD o YYYY-MM-DD
}

export interface CanonicalFiscalReceptor {
  condicionIvaId: number
  condicionIvaDescripcion?: string | null
  tipoDocumento: number
  numeroDocumento: string
  nombre?: string | null
  domicilio?: string | null
}

export interface CanonicalFiscalLineItem {
  descripcion: string
  cantidad: string
  precioUnitario: string
  subtotal: string
  alicuotaIva?: string | null
}

export interface CanonicalFiscalIvaBreakdown {
  id: number
  descripcion?: string | null
  base: string
  importe: string
}

export interface CanonicalFiscalTributoBreakdown {
  id: number
  descripcion: string
  base: string
  alicuota: string
  importe: string
}

export interface CanonicalFiscalDocument {
  entorno: FiscalEnvironmentKind
  emisor: CanonicalFiscalEmitter
  comprobante: {
    tipoComprobante: FiscalSupportedVoucherType
    puntoVenta: number
    numero: number
    fecha: string // YYYYMMDD o YYYY-MM-DD
    concepto: 1 | 2 | 3
    servicioDesde?: string | null
    servicioHasta?: string | null
    vencimientoPago?: string | null
    moneda?: 'PES'
    cotizacion?: string
  }
  receptor: CanonicalFiscalReceptor
  lineas: CanonicalFiscalLineItem[]
  importes: {
    total: string
    neto: string
    iva: string
    noGravado: string
    exento: string
    tributos: string
    otrosImpuestosNacionalesIndirectos?: string | null
  }
  iva: CanonicalFiscalIvaBreakdown[]
  tributos?: CanonicalFiscalTributoBreakdown[]
  cbteAsoc?: CanonicalCbteAsoc | null
  autorizacion: {
    cae: string
    caeVencimiento: string // YYYYMMDD o YYYY-MM-DD
  }
  trazabilidad?: {
    ventaId?: string | null
    operacionId?: string | null
    solicitudSha256?: string | null
    presentacionSha256?: string | null
    motivoNc?: string | null
  }
}

export interface ValidatedCanonicalFiscalDocument extends CanonicalFiscalDocument {
  validezFiscal: boolean
  descriptor: Readonly<FiscalVoucherDescriptor>
  qr: Readonly<CanonicalArcaQrResult>
}

export function validateCanonicalFiscalDocument(
  raw: Readonly<CanonicalFiscalDocument>,
): Readonly<ValidatedCanonicalFiscalDocument> {
  if (!raw || typeof raw !== 'object') {
    throw new Error('FISCAL_REPRESENTACION_CANONICA_INVALIDA')
  }
  if (raw.entorno !== 'PRODUCCION' && raw.entorno !== 'HOMOLOGACION') {
    throw new Error('FISCAL_REPRESENTACION_ENTORNO_INVALIDO')
  }
  const descriptor = getFiscalVoucherDescriptor(raw.comprobante?.tipoComprobante)
  const cuitEmisor = String(raw.emisor?.cuit ?? '').replace(/-/g, '').trim()
  if (!/^[1-9]\d{10}$/.test(cuitEmisor)) {
    throw new Error('FISCAL_REPRESENTACION_CUIT_EMISOR_INVALIDO')
  }
  if (
    typeof raw.emisor?.razonSocial !== 'string'
    || !raw.emisor.razonSocial.trim()
    || typeof raw.emisor?.domicilioComercial !== 'string'
    || !raw.emisor.domicilioComercial.trim()
    || typeof raw.emisor?.ingresosBrutos !== 'string'
    || !raw.emisor.ingresosBrutos.trim()
  ) {
    throw new Error('FISCAL_REPRESENTACION_EMISOR_INCOMPLETO')
  }
  if (!['RESPONSABLE_INSCRIPTO', 'MONOTRIBUTO', 'EXENTO'].includes(raw.emisor.condicionIva)) {
    throw new Error('FISCAL_REPRESENTACION_CONDICION_EMISOR_INVALIDA')
  }
  const inicioActCompact = normalizeFiscalDateToCompact(raw.emisor.inicioActividades)
  const fechaCmpCompact = normalizeFiscalDateToCompact(raw.comprobante.fecha)
  const vtoCaeCompact = normalizeFiscalDateToCompact(raw.autorizacion?.caeVencimiento ?? '')

  // Coherencia condición IVA emisor vs letra de comprobante
  if (raw.emisor.condicionIva === 'RESPONSABLE_INSCRIPTO') {
    if (![1, 6, 3, 8].includes(descriptor.tipo)) {
      throw new Error('FISCAL_REPRESENTACION_TIPO_INCOMPATIBLE_EMISOR')
    }
  } else if (![11, 13].includes(descriptor.tipo)) {
    throw new Error('FISCAL_REPRESENTACION_TIPO_INCOMPATIBLE_EMISOR')
  }

  // En Factura A (1) o Nota de Crédito A (3), receptor debe tener CUIT (80)
  if ((descriptor.tipo === 1 || descriptor.tipo === 3) && raw.receptor?.tipoDocumento !== 80) {
    throw new Error('FISCAL_REPRESENTACION_COMPROBANTE_A_REQUIERE_CUIT')
  }

  const cbteAsocValid = validateCanonicalCbteAsoc(descriptor.tipo, raw.cbteAsoc)

  const totalNorm = normalizeExactMoneyLexeme(raw.importes?.total)
  const netoNorm = normalizeExactZeroOrPositiveMoneyLexeme(raw.importes?.neto)
  const ivaNorm = normalizeExactZeroOrPositiveMoneyLexeme(raw.importes?.iva)
  const noGravNorm = normalizeExactZeroOrPositiveMoneyLexeme(raw.importes?.noGravado)
  const exentoNorm = normalizeExactZeroOrPositiveMoneyLexeme(raw.importes?.exento)
  const tribNorm = normalizeExactZeroOrPositiveMoneyLexeme(raw.importes?.tributos)

  const toCents = (v: string) => BigInt(v.replace('.', ''))
  if (
    toCents(netoNorm) + toCents(ivaNorm) + toCents(noGravNorm) + toCents(exentoNorm) + toCents(tribNorm)
    !== toCents(totalNorm)
  ) {
    throw new Error('FISCAL_REPRESENTACION_IMPORTES_INCONSISTENTES')
  }

  if (!Array.isArray(raw.lineas) || raw.lineas.length === 0) {
    throw new Error('FISCAL_REPRESENTACION_SIN_LINEAS')
  }

  const qr = buildCanonicalArcaQr({
    entorno: raw.entorno,
    fecha: fechaCmpCompact,
    cuitEmisor,
    puntoVenta: raw.comprobante.puntoVenta,
    tipoComprobante: descriptor.tipo,
    numeroComprobante: raw.comprobante.numero,
    importeTotal: totalNorm,
    moneda: raw.comprobante.moneda ?? 'PES',
    cotizacion: raw.comprobante.cotizacion ?? '1',
    tipoDocReceptor: raw.receptor.tipoDocumento,
    nroDocReceptor: raw.receptor.numeroDocumento,
    cae: raw.autorizacion.cae,
    caeVencimiento: vtoCaeCompact,
    cbteAsoc: cbteAsocValid,
  })

  return Object.freeze({
    entorno: raw.entorno,
    validezFiscal: raw.entorno === 'PRODUCCION',
    descriptor,
    qr,
    emisor: Object.freeze({
      cuit: cuitEmisor,
      razonSocial: raw.emisor.razonSocial.trim(),
      domicilioComercial: raw.emisor.domicilioComercial.trim(),
      condicionIva: raw.emisor.condicionIva,
      ingresosBrutos: raw.emisor.ingresosBrutos.trim(),
      inicioActividades: inicioActCompact,
    }),
    comprobante: Object.freeze({
      tipoComprobante: descriptor.tipo,
      puntoVenta: raw.comprobante.puntoVenta,
      numero: raw.comprobante.numero,
      fecha: fechaCmpCompact,
      concepto: raw.comprobante.concepto,
      servicioDesde: raw.comprobante.servicioDesde ? normalizeFiscalDateToCompact(raw.comprobante.servicioDesde) : null,
      servicioHasta: raw.comprobante.servicioHasta ? normalizeFiscalDateToCompact(raw.comprobante.servicioHasta) : null,
      vencimientoPago: raw.comprobante.vencimientoPago ? normalizeFiscalDateToCompact(raw.comprobante.vencimientoPago) : null,
      moneda: 'PES' as const,
      cotizacion: raw.comprobante.cotizacion ?? '1',
    }),
    receptor: Object.freeze({
      condicionIvaId: raw.receptor.condicionIvaId,
      condicionIvaDescripcion: formatCondicionIvaReceptor(
        raw.receptor.condicionIvaId,
        raw.receptor.condicionIvaDescripcion,
      ),
      tipoDocumento: raw.receptor.tipoDocumento,
      numeroDocumento: raw.receptor.tipoDocumento === 99
        ? '0'
        : String(raw.receptor.numeroDocumento).replace(/-/g, '').trim(),
      nombre: raw.receptor.nombre?.trim() || null,
      domicilio: raw.receptor.domicilio?.trim() || null,
    }),
    lineas: raw.lineas.map((l) =>
      Object.freeze({
        descripcion: String(l.descripcion ?? '').trim() || 'Artículo',
        cantidad: String(l.cantidad ?? '1').trim(),
        precioUnitario: normalizeExactZeroOrPositiveMoneyLexeme(l.precioUnitario),
        subtotal: normalizeExactZeroOrPositiveMoneyLexeme(l.subtotal),
        alicuotaIva: l.alicuotaIva ?? null,
      }),
    ),
    importes: Object.freeze({
      total: totalNorm,
      neto: netoNorm,
      iva: ivaNorm,
      noGravado: noGravNorm,
      exento: exentoNorm,
      tributos: tribNorm,
      otrosImpuestosNacionalesIndirectos: raw.importes.otrosImpuestosNacionalesIndirectos
        ? normalizeExactZeroOrPositiveMoneyLexeme(raw.importes.otrosImpuestosNacionalesIndirectos)
        : null,
    }),
    iva: (raw.iva ?? []).map((item) =>
      Object.freeze({
        id: item.id,
        descripcion: formatAlicuotaIvaLabel(item.id, item.descripcion),
        base: normalizeExactZeroOrPositiveMoneyLexeme(item.base),
        importe: normalizeExactZeroOrPositiveMoneyLexeme(item.importe),
      }),
    ),
    tributos: (raw.tributos ?? []).map((t) =>
      Object.freeze({
        id: t.id,
        descripcion: String(t.descripcion ?? '').trim() || `Tributo ${t.id}`,
        base: normalizeExactZeroOrPositiveMoneyLexeme(t.base),
        alicuota: String(t.alicuota ?? '0'),
        importe: normalizeExactZeroOrPositiveMoneyLexeme(t.importe),
      }),
    ),
    cbteAsoc: cbteAsocValid,
    autorizacion: Object.freeze({
      cae: String(raw.autorizacion.cae).trim(),
      caeVencimiento: vtoCaeCompact,
    }),
    trazabilidad: raw.trazabilidad ? Object.freeze({ ...raw.trazabilidad }) : undefined,
  })
}
