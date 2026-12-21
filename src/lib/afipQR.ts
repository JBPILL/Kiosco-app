import {
  buildCanonicalArcaQr,
  type CanonicalCbteAsoc,
  type FiscalEnvironmentKind,
} from '../../supabase/functions/_shared/fiscalCanonicalRepresentation'

export interface DatosQRAFIP {
  fecha: string // YYYY-MM-DD o YYYYMMDD
  cuit: number | string // CUIT del emisor (11 dígitos)
  puntoVenta: number // Punto de venta (ej: 2)
  tipoComprobante: number // 1, 6, 11 (Facturas) o 3, 8, 13 (Notas de Crédito)
  numeroComprobante: number // Número correlativo de comprobante (> 0)
  importe: number | string // Importe total exacto
  moneda?: string // "PES"
  cotizacion?: number | string // 1
  tipoDocReceptor?: number // 99: Sin identificar, 96: DNI, 80: CUIT
  nroDocReceptor?: number | string // 0 o DNI/CUIT
  tipoCodigoAutorizacion?: string // "E" para CAE
  codigoAutorizacion: number | string // CAE real de 14 dígitos
  caeVencimiento?: string // YYYYMMDD o YYYY-MM-DD
  cbteAsoc?: CanonicalCbteAsoc | null // Obligatorio si tipoComprobante es 3, 8 o 13
  entorno?: FiscalEnvironmentKind
}

export interface DatosQRARCA extends Omit<DatosQRAFIP, 'caeVencimiento'> {
  caeVencimiento: string // Obligatorio fail-closed en flujo ARCA
}

function normalizarFechaEntrada(fecha: string): string {
  if (typeof fecha !== 'string' || !fecha.trim()) {
    throw new Error('FISCAL_QR_FECHA_REQUERIDA')
  }
  return fecha.trim().split('T')[0]
}

/**
 * Construye la URL oficial del código QR de ARCA (`https://www.arca.gob.ar/fe/qr/?p=<encodeURIComponent(base64(json))>`)
 * con validación fail-closed estricta (exige CAE real de 14 dígitos, caeVencimiento, cbteNro > 0 y cbteAsoc en NC).
 */
export function construirURLQRARCA(datos: DatosQRARCA): string {
  if ((datos.tipoCodigoAutorizacion ?? 'E') !== 'E') {
    throw new Error('FISCAL_QR_TIPO_COD_AUT_INVALIDO')
  }
  const tipoDoc = datos.tipoDocReceptor !== undefined ? Number(datos.tipoDocReceptor) : 99
  const nroDocRaw = tipoDoc === 99
    ? '0'
    : String(datos.nroDocReceptor ?? '').replace(/\D/g, '')
  const qr = buildCanonicalArcaQr({
    entorno: datos.entorno ?? 'PRODUCCION',
    fecha: normalizarFechaEntrada(datos.fecha),
    cuitEmisor: String(datos.cuit ?? '').replace(/\D/g, ''),
    puntoVenta: Number(datos.puntoVenta),
    tipoComprobante: Number(datos.tipoComprobante),
    numeroComprobante: Number(datos.numeroComprobante),
    importeTotal: datos.importe,
    moneda: datos.moneda ?? 'PES',
    cotizacion: datos.cotizacion ?? 1,
    tipoDocReceptor: tipoDoc,
    nroDocReceptor: nroDocRaw,
    cae: String(datos.codigoAutorizacion ?? '').replace(/\D/g, ''),
    caeVencimiento: normalizarFechaEntrada(datos.caeVencimiento),
    cbteAsoc: datos.cbteAsoc ?? null,
  })
  return qr.url
}

/**
 * Construye la URL de validación RG 4892 aplicando `encodeURIComponent(base64)` y validación fail-closed
 * de CAE, numeración y CbteAsoc (manteniendo compatibilidad con flujos legacy que consumen `construirURLQRAFIP`).
 */
export function construirURLQRAFIP(datos: DatosQRAFIP): string {
  if ((datos.tipoCodigoAutorizacion ?? 'E') !== 'E') {
    throw new Error('FISCAL_QR_TIPO_COD_AUT_INVALIDO')
  }
  const fechaNorm = normalizarFechaEntrada(datos.fecha)
  const vtoNorm = datos.caeVencimiento ? normalizarFechaEntrada(datos.caeVencimiento) : fechaNorm
  const tipoDoc = datos.tipoDocReceptor !== undefined ? Number(datos.tipoDocReceptor) : 99
  const nroDocRaw = tipoDoc === 99
    ? '0'
    : String(datos.nroDocReceptor ?? '').replace(/\D/g, '')
  const qr = buildCanonicalArcaQr(
    {
      entorno: datos.entorno ?? 'PRODUCCION',
      fecha: fechaNorm,
      cuitEmisor: String(datos.cuit ?? '').replace(/\D/g, ''),
      puntoVenta: Number(datos.puntoVenta),
      tipoComprobante: Number(datos.tipoComprobante),
      numeroComprobante: Number(datos.numeroComprobante),
      importeTotal: datos.importe,
      moneda: datos.moneda ?? 'PES',
      cotizacion: datos.cotizacion ?? 1,
      tipoDocReceptor: tipoDoc,
      nroDocReceptor: nroDocRaw,
      cae: String(datos.codigoAutorizacion ?? '').replace(/\D/g, ''),
      caeVencimiento: vtoNorm,
      cbteAsoc: datos.cbteAsoc ?? null,
    },
    { baseUrl: 'https://www.afip.gob.ar/fe/qr/?p=' },
  )
  return qr.url
}

/**
 * Genera una imagen Data URL (PNG base64) del código QR oficial de ARCA/AFIP.
 * Falla de forma segura si la cadena está vacía.
 */
export async function generarImagenQRAFIP(urlOTexto: string, ancho: number = 180): Promise<string> {
  if (!urlOTexto || !urlOTexto.trim()) {
    return ''
  }
  try {
    const { default: QRCode } = await import('qrcode')
    const dataUrl = await QRCode.toDataURL(urlOTexto, {
      width: ancho,
      margin: 2,
      color: {
        dark: '#000000',
        light: '#ffffff',
      },
      errorCorrectionLevel: 'M',
    })
    return dataUrl
  } catch (err) {
    console.error('Error generando QR fiscal ARCA:', err)
    return ''
  }
}
