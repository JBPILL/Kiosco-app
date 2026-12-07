// @vitest-environment node
import { describe, expect, it } from 'vitest'
import {
  buildCanonicalArcaQr,
  validateCanonicalFiscalDocument,
  type CanonicalFiscalDocument,
} from '../../supabase/functions/_shared/fiscalCanonicalRepresentation'
import { construirURLQRAFIP, construirURLQRARCA } from '../lib/afipQR'
import {
  createCanonicalFiscalPdf,
  normalizePdfUnicodeText,
} from '../lib/fiscalRepresentationPdf'

function sampleCanonicalDoc(overrides: Partial<CanonicalFiscalDocument> = {}): CanonicalFiscalDocument {
  return {
    entorno: 'PRODUCCION',
    emisor: {
      cuit: '30712345671',
      razonSocial: 'Panadería “El Ñandú” S.R.L.',
      domicilioComercial: 'Av. Pres. Perón N° 1234 — 1° «A» (2ª cuadra)',
      condicionIva: 'RESPONSABLE_INSCRIPTO',
      ingresosBrutos: '901-123456-7',
      inicioActividades: '20210510',
    },
    comprobante: {
      tipoComprobante: 1,
      puntoVenta: 4,
      numero: 25,
      fecha: '20261206',
      concepto: 1,
      moneda: 'PES',
      cotizacion: '1',
    },
    receptor: {
      condicionIvaId: 1,
      condicionIvaDescripcion: 'IVA Responsable Inscripto',
      tipoDocumento: 80,
      numeroDocumento: '20123456786',
      nombre: 'Distribuidora Río Paraná S.A.',
      domicilio: 'Calle San Martín 450 – Piso 3º',
    },
    lineas: [
      {
        descripcion: 'Café 100% Arábica – Pack × 3 • Oferta™ €12,50',
        cantidad: '2',
        precioUnitario: '605.00',
        subtotal: '1210.00',
      },
    ],
    importes: {
      total: '1210.00',
      neto: '1000.00',
      iva: '210.00',
      noGravado: '0.00',
      exento: '0.00',
      tributos: '0.00',
    },
    iva: [{ id: 5, descripcion: 'IVA 21%', base: '1000.00', importe: '210.00' }],
    tributos: [],
    cbteAsoc: null,
    autorizacion: {
      cae: '75123456789012',
      caeVencimiento: '20261216',
    },
    ...overrides,
  }
}

describe('QR Oficial ARCA unificado (Facturas 1/6/11 y Notas de Crédito 3/8/13)', () => {
  it.each([
    { tipo: 1, esNc: false, asoc: null },
    { tipo: 6, esNc: false, asoc: null },
    { tipo: 11, esNc: false, asoc: null },
    { tipo: 3, esNc: true, asoc: { tipo: 1 as const, puntoVenta: 4, numero: 25 } },
    { tipo: 8, esNc: true, asoc: { tipo: 6 as const, puntoVenta: 4, numero: 26 } },
    { tipo: 13, esNc: true, asoc: { tipo: 11 as const, puntoVenta: 4, numero: 27 } },
  ])('codifica tipo $tipo con encodeURIComponent, precisión exacta y URL oficial ARCA', ({ tipo, asoc }) => {
    const qr = buildCanonicalArcaQr({
      entorno: 'PRODUCCION',
      fecha: '20261206',
      cuitEmisor: '30712345671',
      puntoVenta: 4,
      tipoComprobante: tipo,
      numeroComprobante: 99,
      importeTotal: '9876543.21',
      tipoDocReceptor: tipo === 1 || tipo === 3 ? 80 : 99,
      nroDocReceptor: tipo === 1 || tipo === 3 ? '20123456786' : '0',
      cae: '75999988887777',
      caeVencimiento: '20261216',
      cbteAsoc: asoc,
    })

    expect(qr.url.startsWith('https://www.arca.gob.ar/fe/qr/?p=')).toBe(true)
    const rawQueryPart = qr.url.split('?p=')[1]
    // El parámetro p debe estar URL-encoded (sin '=' crudo sin codificar si hay padding Base64)
    if (qr.base64Payload.includes('=') || qr.base64Payload.includes('+') || qr.base64Payload.includes('/')) {
      expect(rawQueryPart).toBe(encodeURIComponent(qr.base64Payload))
      expect(rawQueryPart).not.toContain('=')
    }

    const parsedUrl = new URL(qr.url)
    const decodedJson = Buffer.from(parsedUrl.searchParams.get('p')!, 'base64').toString('utf8')
    expect(decodedJson).toBe(qr.payload)
    expect(decodedJson).toContain('"importe":9876543.21')
    expect(decodedJson).toContain('"cuit":30712345671')
    expect(decodedJson).toContain('"codAut":75999988887777')

    const parsedObj = JSON.parse(decodedJson)
    expect(parsedObj).toMatchObject({
      ver: 1,
      fecha: '2026-12-06',
      cuit: 30712345671,
      ptoVta: 4,
      tipoCmp: tipo,
      nroCmp: 99,
      importe: 9876543.21,
      moneda: 'PES',
      ctz: 1,
      tipoCodAut: 'E',
      codAut: 75999988887777,
    })
  })

  it('aplica encodeURIComponent también en construirURLQRARCA y construirURLQRAFIP evitando corrupción de Base64', () => {
    const urlArca = construirURLQRARCA({
      fecha: '2026-12-06',
      cuit: '30-71234567-1',
      puntoVenta: 4,
      tipoComprobante: 8,
      numeroComprobante: 12,
      importe: '1580.75',
      tipoDocReceptor: 96,
      nroDocReceptor: '32123456',
      codigoAutorizacion: '75123456789012',
      caeVencimiento: '2026-12-16',
      cbteAsoc: { tipo: 6, puntoVenta: 4, numero: 10 },
    })
    expect(urlArca.startsWith('https://www.arca.gob.ar/fe/qr/?p=')).toBe(true)
    const decodedArca = JSON.parse(Buffer.from(new URL(urlArca).searchParams.get('p')!, 'base64').toString('utf8'))
    expect(decodedArca.tipoCmp).toBe(8)
    expect(decodedArca.importe).toBe(1580.75)

    const urlAfip = construirURLQRAFIP({
      fecha: '2026-12-06',
      cuit: '30-71234567-1',
      puntoVenta: 4,
      tipoComprobante: 6,
      numeroComprobante: 10,
      importe: '1580.75',
      codigoAutorizacion: '75123456789012',
    })
    expect(urlAfip.split('?p=')[1]).not.toContain('=')
    const decodedAfip = JSON.parse(Buffer.from(new URL(urlAfip).searchParams.get('p')!, 'base64').toString('utf8'))
    expect(decodedAfip.codAut).toBe(75123456789012)
  })

  it('rechaza en modo fail-closed comprobantes sin CAE real, sin caeVencimiento, sin cbteNro o NC sin CbteAsoc', () => {
    const validBase = {
      fecha: '20261206',
      cuitEmisor: '30712345671',
      puntoVenta: 4,
      tipoComprobante: 6,
      numeroComprobante: 10,
      importeTotal: '1500.00',
      tipoDocReceptor: 99,
      nroDocReceptor: '0',
      cae: '75123456789012',
      caeVencimiento: '20261216',
    }

    expect(() => buildCanonicalArcaQr({ ...validBase, cae: '' })).toThrow('FISCAL_QR_CAE_REQUERIDO')
    expect(() => buildCanonicalArcaQr({ ...validBase, cae: '00123456789012' })).toThrow('FISCAL_QR_CAE_REQUERIDO')
    expect(() => buildCanonicalArcaQr({ ...validBase, caeVencimiento: '' })).toThrow('FISCAL_QR_VTO_CAE_REQUERIDO')
    expect(() => buildCanonicalArcaQr({ ...validBase, numeroComprobante: 0 })).toThrow('FISCAL_QR_CBTE_NRO_REQUERIDO')

    // Nota de Crédito B (8) sin CbteAsoc o con CbteAsoc de Factura A (1) debe fallar cerrado
    expect(() =>
      buildCanonicalArcaQr({ ...validBase, tipoComprobante: 8, cbteAsoc: null }),
    ).toThrow('FISCAL_CBTE_ASOC_REQUERIDO')
    expect(() =>
      buildCanonicalArcaQr({
        ...validBase,
        tipoComprobante: 8,
        cbteAsoc: { tipo: 1, puntoVenta: 4, numero: 10 },
      }),
    ).toThrow('FISCAL_CBTE_ASOC_TIPO_INCOMPATIBLE')
  })
})

describe('PDF A4 Canónico Productivo vs Homologación y Soporte UTF-8/Unicode', () => {
  it('soporta español NFC/NFD, comillas tipográficas, guiones largos, símbolos comerciales y rechaza CJK', () => {
    const complex =
      'Camio\u0301n N\u0303andú “Oferta” — Pack № 1ª/2º • Cable 500 μF / 10 Ω – €99™ Żubrówka'
    const norm = normalizePdfUnicodeText(complex)
    expect(norm).toContain('Camión Ñandú')
    expect(norm).toContain('“Oferta”')
    expect(norm).toContain('—')
    expect(norm).toContain('N° 1ª/2º')
    expect(norm).toContain('500 µF / 10 Ohm')
    expect(norm).toContain('€99™')
    expect(norm).toContain('Zubrówka')

    expect(() => normalizePdfUnicodeText('Comercio 中文')).toThrow('FISCAL_PDF_FUENTE_NO_COMPATIBLE')
  })

  it('en PRODUCCION omite toda marca de homologación, discrimina IVA en Factura A e incluye CAE y QR', async () => {
    const docData = sampleCanonicalDoc()
    const pdf = await createCanonicalFiscalPdf(docData)
    const rawPdf = pdf.doc.output()

    expect(pdf.fileName).toBe('factura-a-00004-00000025.pdf')
    expect(pdf.pages).toBe(1)
    expect(rawPdf).not.toContain('SIN VALIDEZ FISCAL')
    expect(rawPdf).not.toContain('Prueba de homologaci')
    expect(rawPdf).toContain('FACTURA A')
    expect(rawPdf).toContain('COD. 01')
    expect(rawPdf).toContain('00004-00000025')
    expect(rawPdf).toContain('IVA Responsable Inscripto')
    expect(rawPdf).toContain('CUIT: 20123456786')
    expect(rawPdf).not.toContain('A CONSUMIDOR FINAL')
    expect(rawPdf).toContain('Importe Neto Gravado:')
    expect(rawPdf).toContain('IVA 21%')
    expect(rawPdf).toContain('CAE N')
    expect(rawPdf).toContain('75123456789012')
  })

  it('en HOMOLOGACION mantiene obligatoria la marca HOMOLOGACIÓN - SIN VALIDEZ FISCAL', async () => {
    const homoDoc = sampleCanonicalDoc({ entorno: 'HOMOLOGACION' })
    const pdf = await createCanonicalFiscalPdf(homoDoc)
    const rawPdf = pdf.doc.output()

    expect(pdf.fileName).toBe('homologacion-factura-a-00004-00000025.pdf')
    expect(rawPdf).toContain('SIN VALIDEZ FISCAL')
  })

  it.each([
    { tipoNc: 3 as const, tipoOrig: 1 as const, condEmisor: 'RESPONSABLE_INSCRIPTO' as const, docTipo: 80, docNro: '20123456786', pref: 'nota-credito-a', codOrig: '01' },
    { tipoNc: 8 as const, tipoOrig: 6 as const, condEmisor: 'RESPONSABLE_INSCRIPTO' as const, docTipo: 96, docNro: '30123456', pref: 'nota-credito-b', codOrig: '06' },
    { tipoNc: 13 as const, tipoOrig: 11 as const, condEmisor: 'MONOTRIBUTO' as const, docTipo: 99, docNro: '0', pref: 'nota-credito-c', codOrig: '11' },
  ])('renderiza Nota de Crédito tipo $tipoNc con bloque CbteAsoc obligatorio', async ({ tipoNc, tipoOrig, condEmisor, docTipo, docNro, pref, codOrig }) => {
    const esClaseA = tipoNc === 3
    const ncDoc = sampleCanonicalDoc({
      emisor: {
        ...sampleCanonicalDoc().emisor,
        condicionIva: condEmisor,
      },
      comprobante: {
        tipoComprobante: tipoNc,
        puntoVenta: 4,
        numero: 3,
        fecha: '20261206',
        concepto: 1,
      },
      receptor: {
        condicionIvaId: esClaseA ? 1 : 5,
        tipoDocumento: docTipo,
        numeroDocumento: docNro,
      },
      importes: esClaseA
        ? { total: '1210.00', neto: '1000.00', iva: '210.00', noGravado: '0.00', exento: '0.00', tributos: '0.00' }
        : { total: '1210.00', neto: '1210.00', iva: '0.00', noGravado: '0.00', exento: '0.00', tributos: '0.00' },
      iva: esClaseA ? [{ id: 5, base: '1000.00', importe: '210.00' }] : [],
      cbteAsoc: {
        tipo: tipoOrig,
        puntoVenta: 4,
        numero: 25,
        cuit: '30712345671',
        fecha: '20261206',
      },
      trazabilidad: {
        motivoNc: 'Devolución de mercadería',
      },
    })

    const pdf = await createCanonicalFiscalPdf(ncDoc)
    const rawPdf = pdf.doc.output()
    expect(pdf.fileName).toBe(`${pref}-00004-00000003.pdf`)
    // En sintaxis PDF literal (...), los paréntesis se escapan como \( y \)
    expect(rawPdf).toContain('Comprobante Asociado \\(CbteAsoc\\):')
    expect(rawPdf).toContain(`\\(C\xf3d. ${codOrig}\\) N\xb0 00004-00000025`)

    // Si se quita cbteAsoc en una NC, validateCanonicalFiscalDocument y createCanonicalFiscalPdf fallan cerrado
    expect(() => validateCanonicalFiscalDocument({ ...ncDoc, cbteAsoc: null })).toThrow('FISCAL_CBTE_ASOC_REQUERIDO')
  })
})
