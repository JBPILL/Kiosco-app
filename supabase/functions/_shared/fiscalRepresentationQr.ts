import { buildCanonicalArcaQr } from './fiscalCanonicalRepresentation.ts'
import { fiscalRepresentationWire, validateFiscalRepresentation } from './fiscalRepresentation.ts'
import type { FiscalRepresentation } from './fiscalRepresentation.ts'

export interface FiscalRepresentationQr {
  entorno: 'HOMOLOGACION'
  validez_fiscal: false
  payload: string
  url: string
}

const fail = (): never => {
  throw new Error('FISCAL_QR_NO_CONFIRMADO')
}

/** JSON numérico exacto: sin red ni coerción de importes/cotización a float. */
export async function buildFiscalRepresentationQr(
  input: Readonly<FiscalRepresentation>,
): Promise<Readonly<FiscalRepresentationQr>> {
  try {
    const captured = structuredClone(input)
    const keys = [
      'version',
      'entorno',
      'estado',
      'venta_id',
      'operacion_id',
      'condicion_emisor',
      'condicion_receptor',
      'constancia',
      'hechos',
      'contexto',
    ]
    if (
      !captured
      || Object.keys(captured).length !== keys.length
      || keys.some((key) => !Object.hasOwn(captured, key))
    ) {
      return fail()
    }
    const value = await validateFiscalRepresentation(
      fiscalRepresentationWire(captured),
      captured.venta_id,
      captured.operacion_id,
    )
    const s = value.constancia.solicitud.solicitud
    const auth = value.constancia.autorizacion
    if (!/^(0|[1-9]\d{0,12})\.\d{2}$/.test(s.importes.total)) {
      return fail()
    }
    const qr = buildCanonicalArcaQr({
      entorno: 'HOMOLOGACION',
      fecha: s.fecha,
      cuitEmisor: s.cuitEmisor,
      puntoVenta: s.puntoVenta,
      tipoComprobante: s.tipoComprobante,
      numeroComprobante: s.numero,
      importeTotal: s.importes.total,
      moneda: s.moneda,
      cotizacion: s.cotizacion,
      tipoDocReceptor: s.tipoDocumento,
      nroDocReceptor: s.numeroDocumento,
      cae: auth.cae,
      caeVencimiento: auth.vencimiento,
    })
    return Object.freeze({
      entorno: 'HOMOLOGACION',
      validez_fiscal: false,
      payload: qr.payload,
      url: qr.url,
    })
  } catch {
    return fail()
  }
}
