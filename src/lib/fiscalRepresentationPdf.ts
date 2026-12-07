import jsPDF from 'jspdf'
import QRCode from 'qrcode'
import { normalizePdfUnicodeText } from './pdfUnicodeText'
export { normalizePdfUnicodeText } from './pdfUnicodeText'
import {
  formatAlicuotaIvaLabel,
  formatCondicionIvaEmisor,
  formatFiscalDateAr,
  formatTipoDocumentoFiscal,
  getFiscalVoucherDescriptor,
  validateCanonicalFiscalDocument,
  type CanonicalFiscalDocument,
} from '../../supabase/functions/_shared/fiscalCanonicalRepresentation'
import {
  fiscalRepresentationWire,
  validateFiscalRepresentation,
  type FiscalRepresentation,
} from '../../supabase/functions/_shared/fiscalRepresentation'
import { buildFiscalRepresentationQr } from '../../supabase/functions/_shared/fiscalRepresentationQr'

export interface FiscalRepresentationPdf {
  doc: jsPDF
  fileName: string
  pages: number
}

const fail = (): never => {
  throw new Error('FISCAL_PDF_NO_CONFIRMADO')
}

const date = (value: string): string => formatFiscalDateAr(value)
const money = (value: string): string => `$ ${value.replace('.', ',')}`

const issuerConditions = {
  MONOTRIBUTO: 'Responsable Monotributo',
  EXENTO: 'IVA Exento',
  RESPONSABLE_INSCRIPTO: 'IVA Responsable Inscripto',
} as const

const vouchers: Record<number, string> = {
  1: 'Factura A',
  6: 'Factura B',
  11: 'Factura C',
  3: 'Nota de Crédito A',
  8: 'Nota de Crédito B',
  13: 'Nota de Crédito C',
}

function conceptLabel(concepto: number): string {
  if (concepto === 1) return 'Productos'
  if (concepto === 2) return 'Servicios'
  if (concepto === 3) return 'Productos y Servicios'
  return String(concepto)
}

/** Representación histórica de homologación (`FiscalRepresentation`). Conserva 100% su contrato y marca de agua. */
export async function createFiscalRepresentationPdf(
  input: Readonly<FiscalRepresentation>,
): Promise<FiscalRepresentationPdf> {
  const captured = structuredClone(input)
  const qr = await buildFiscalRepresentationQr(captured)
  const value = await validateFiscalRepresentation(
    fiscalRepresentationWire(captured),
    captured.venta_id,
    captured.operacion_id,
  )
  const facts = value.hechos.datos

  const razonSocial = normalizePdfUnicodeText(facts.emisor.razon_social)
  const domicilioComercial = normalizePdfUnicodeText(facts.emisor.domicilio_comercial)
  const ingresosBrutos = normalizePdfUnicodeText(facts.emisor.ingresos_brutos)
  const receptorNombre = normalizePdfUnicodeText(facts.receptor.nombre)
  const receptorDomicilio = normalizePdfUnicodeText(facts.receptor.domicilio)
  const condicionReceptor = normalizePdfUnicodeText(value.condicion_receptor)
  const normalizedDescriptions = new Map(
    facts.lineas.map((line) => [line.detalle_id, normalizePdfUnicodeText(line.descripcion)]),
  )
  const normalizedTributos = value.constancia.solicitud.solicitud.tributos.map((line) => ({
    ...line,
    descripcion: normalizePdfUnicodeText(line.descripcion),
  }))

  const image = await QRCode.toDataURL(qr.url, { errorCorrectionLevel: 'M', margin: 4, width: 480 })
  if (!image.startsWith('data:image/png;base64,')) return fail()
  const body = value.constancia.solicitud.solicitud
  const auth = value.constancia.autorizacion
  const number = `${String(body.puntoVenta).padStart(5, '0')}-${String(body.numero).padStart(8, '0')}`
  const title = `${vouchers[body.tipoComprobante]} ${number}`
  const doc = new jsPDF({ unit: 'mm', format: 'a4', compress: true })
  doc.setProperties({
    title: `Homologación - ${title}`,
    subject: 'Comprobante de prueba sin validez fiscal',
    creator: 'KioskoPOS',
  })
  let y = 0
  const startPage = (): void => {
    doc.setFillColor(236, 240, 244)
    doc.rect(14, 12, 182, 17, 'F')
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(11)
    doc.setTextColor(25, 35, 45)
    doc.text('HOMOLOGACIÓN - SIN VALIDEZ FISCAL', 105, 19, { align: 'center' })
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(9)
    doc.text(title, 105, 25, { align: 'center' })
    y = 37
  }
  const ensure = (height: number): void => {
    if (y + height > 276) {
      doc.addPage()
      startPage()
    }
  }
  const text = (content: string, bold = false, size = 10): void => {
    doc.setFont('helvetica', bold ? 'bold' : 'normal')
    doc.setFontSize(size)
    const lines = doc.splitTextToSize(content, 180) as string[]
    for (const line of lines) {
      ensure(5)
      doc.text(line, 15, y)
      y += 5
    }
  }
  const section = (label: string): void => {
    ensure(15)
    y += 3
    text(label, true, 11)
    y += 2
  }

  startPage()
  text(razonSocial, true, 14)
  text(`Domicilio comercial: ${domicilioComercial}`)
  text(`CUIT: ${body.cuitEmisor} - ${issuerConditions[value.condicion_emisor]}`)
  text(`Ingresos Brutos: ${ingresosBrutos}`)
  text(`Inicio de actividades: ${date(facts.emisor.inicio_actividades)}`)
  text(`Fecha del comprobante: ${date(body.fecha)} - Concepto: ${body.concepto}`)
  if (body.servicioDesde) text(`Período de servicio: ${date(body.servicioDesde)} al ${date(body.servicioHasta!)}`)
  if (body.vencimientoPago) text(`Vencimiento de pago: ${date(body.vencimientoPago)}`)

  section('Receptor')
  text(receptorNombre, true)
  text(`Domicilio: ${receptorDomicilio}`)
  text(`Documento (tipo ${body.tipoDocumento}): ${body.numeroDocumento}`)
  text(`Condición ante IVA: ${condicionReceptor} (código ${body.condicionIvaReceptor})`)

  section('Detalle comercial histórico de la venta')
  text('Los subtotales finales conservan los ajustes registrados en la venta.', false, 9)
  for (const line of value.contexto.lineas) {
    const descNorm = normalizedDescriptions.get(line.detalle_id)!
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(10)
    const description = doc.splitTextToSize(descNorm, 175) as string[]
    ensure(description.length * 5 + 16)
    text(descNorm, true)
    text(`Cantidad: ${line.cantidad.replace('.', ',')} - Precio en venta: ${money(line.precio_unitario)}`, false, 9)
    text(`Subtotal final de venta: ${money(line.subtotal)}`, true)
    doc.setDrawColor(215, 218, 220)
    doc.line(15, y - 2, 195, y - 2)
    y += 2
  }

  section('Importes del cuerpo fiscal autorizado')
  for (const [label, amount] of [
    ['Neto', body.importes.neto],
    ['IVA', body.importes.iva],
    ['No gravado', body.importes.noGravado],
    ['Exento', body.importes.exento],
    ['Tributos', body.importes.tributos],
  ] as const) {
    text(`${label}: ${money(amount)}`)
  }
  for (const line of body.iva) {
    text(`IVA código ${line.id} - Base ${money(line.base)} - Importe ${money(line.importe)}`, false, 9)
  }
  for (const line of normalizedTributos) {
    text(
      `${line.descripcion} (código ${line.id}) - Base ${money(line.base)} - Alícuota ${line.alicuota} - Importe ${money(line.importe)}`,
      false,
      9,
    )
  }
  text(`TOTAL: ${money(body.importes.total)} - Moneda: ${body.moneda} - Cotización: ${body.cotizacion}`, true, 12)
  text(`Otros impuestos nacionales indirectos declarados: ${money(facts.otros_impuestos_nacionales_indirectos)}`, false, 9)

  ensure(82)
  section('Autorización de homologación')
  const top = y
  doc.addImage(image, 'PNG', 15, top, 42, 42)
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(10)
  doc.text(`CAE: ${auth.cae}`, 63, top + 8)
  doc.text(`Vencimiento del CAE: ${date(auth.vencimiento)}`, 63, top + 15)
  doc.setFont('helvetica', 'normal')
  doc.setFontSize(9)
  doc.text('QR del cuerpo autorizado en homologación.', 63, top + 23)
  doc.text('No acredita una emisión en Producción.', 63, top + 29)
  y = top + 48
  text(`Operación: ${value.operacion_id}`, false, 8)
  text(`Venta: ${value.venta_id}`, false, 8)
  text(`SHA-256 del cuerpo: ${value.constancia.solicitud.sha256}`, false, 7)
  text(`SHA-256 de representación: ${value.hechos.presentacion_sha256}`, false, 7)

  const pages = doc.getNumberOfPages()
  for (let page = 1; page <= pages; page++) {
    doc.setPage(page)
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(8)
    doc.text('Prueba de homologación - Sin validez fiscal', 15, 288)
    doc.text(`${page} / ${pages}`, 195, 288, { align: 'right' })
  }
  return { doc, fileName: `homologacion-${body.tipoComprobante}-${number}.pdf`, pages }
}

/**
 * Generador canónico A4 de Comprobantes Fiscales Autorizados (Facturas A/B/C: 1, 6, 11 y Notas de Crédito A/B/C: 3, 8, 13).
 * - En `PRODUCCION`: emite el PDF fiscal definitivo SIN marcas de homologación, con encabezado completo ARCA,
 *   datos reales del receptor, discriminación de IVA en clase A, bloque obligatorio `CbteAsoc` en Notas de Crédito,
 *   CAE, vencimiento de CAE y QR oficial ARCA escaneable.
 * - En `HOMOLOGACION`: mantiene obligatoria y no removible la marca `'HOMOLOGACIÓN - SIN VALIDEZ FISCAL'`.
 * - En ambos entornos: valida fail-closed CAE, vencimiento, numeración, `CbteAsoc` y textos UTF-8/Unicode.
 */
export async function createCanonicalFiscalPdf(
  input: Readonly<CanonicalFiscalDocument>,
): Promise<FiscalRepresentationPdf> {
  const captured = structuredClone(input)
  const valid = validateCanonicalFiscalDocument(captured)
  const esHomo = valid.entorno === 'HOMOLOGACION'
  const desc = valid.descriptor

  // Normalización y validación fail-closed UTF-8/Unicode de todos los textos visibles
  const razonSocial = normalizePdfUnicodeText(valid.emisor.razonSocial)
  const domicilioComercial = normalizePdfUnicodeText(valid.emisor.domicilioComercial)
  const condicionEmisorTexto = normalizePdfUnicodeText(formatCondicionIvaEmisor(valid.emisor.condicionIva))
  const ingresosBrutos = normalizePdfUnicodeText(valid.emisor.ingresosBrutos)
  const condicionReceptorTexto = normalizePdfUnicodeText(valid.receptor.condicionIvaDescripcion || 'Consumidor Final')
  const receptorNombre = valid.receptor.nombre ? normalizePdfUnicodeText(valid.receptor.nombre) : null
  const receptorDomicilio = valid.receptor.domicilio ? normalizePdfUnicodeText(valid.receptor.domicilio) : null
  const motivoNc = valid.trazabilidad?.motivoNc ? normalizePdfUnicodeText(valid.trazabilidad.motivoNc) : null

  const lineasNorm = valid.lineas.map((line) => ({
    ...line,
    descripcion: normalizePdfUnicodeText(line.descripcion),
    alicuotaIva: line.alicuotaIva ? normalizePdfUnicodeText(line.alicuotaIva) : null,
  }))

  const ivaNorm = valid.iva.map((item) => ({
    ...item,
    descripcion: normalizePdfUnicodeText(formatAlicuotaIvaLabel(item.id, item.descripcion)),
  }))

  const tributosNorm = (valid.tributos ?? []).map((t) => ({
    ...t,
    descripcion: normalizePdfUnicodeText(t.descripcion),
  }))

  const qrDataUrl = await QRCode.toDataURL(valid.qr.url, {
    errorCorrectionLevel: 'M',
    margin: 2,
    width: 480,
  })
  if (!qrDataUrl.startsWith('data:image/png;base64,')) {
    return fail()
  }

  const ptoVtaStr = String(valid.comprobante.puntoVenta).padStart(5, '0')
  const nroStr = String(valid.comprobante.numero).padStart(8, '0')
  const numeracionCompleta = `${ptoVtaStr}-${nroStr}`

  // Compresión desactivada si se requiere inspección determinística o activada para tamaño óptimo:
  // usamos compress: false en jsPDF A4 productivo para mantener rapidez, nitidez e inspeccionabilidad limpia (~12-25 KB).
  const doc = new jsPDF({ unit: 'mm', format: 'a4', compress: false })
  doc.setProperties({
    title: esHomo
      ? `Homologación - ${desc.denominacion} ${numeracionCompleta}`
      : `${desc.denominacion} ${numeracionCompleta}`,
    subject: esHomo
      ? 'Comprobante de prueba sin validez fiscal'
      : `Comprobante Electrónico Autorizado ARCA (${desc.denominacion})`,
    creator: 'KioskoPOS',
  })

  let y = 0

  const renderPageHeader = (): void => {
    let topOffset = 12
    if (esHomo) {
      doc.setFillColor(236, 240, 244)
      doc.rect(14, topOffset, 182, 11, 'F')
      doc.setFont('helvetica', 'bold')
      doc.setFontSize(10.5)
      doc.setTextColor(25, 35, 45)
      doc.text('HOMOLOGACIÓN - SIN VALIDEZ FISCAL', 105, topOffset + 7, { align: 'center' })
      topOffset += 13
    }

    // Recuadro principal de encabezado fiscal A4
    const headerHeight = 42
    doc.setDrawColor(40, 48, 60)
    doc.setLineWidth(0.35)
    doc.rect(14, topOffset, 182, headerHeight)

    // Caja central de Letra (A / B / C) + Código ARCA (01 / 06 / 11 / 03 / 08 / 13)
    const boxW = 18
    const boxH = 16
    const boxX = 105 - boxW / 2
    doc.setFillColor(255, 255, 255)
    doc.rect(boxX, topOffset, boxW, boxH, 'FD')
    doc.line(105, topOffset + boxH, 105, topOffset + headerHeight)

    doc.setTextColor(15, 23, 42)
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(20)
    doc.text(desc.letra, 105, topOffset + 9.5, { align: 'center' })
    doc.setFontSize(7.5)
    doc.text(`COD. ${desc.codigoArca}`, 105, topOffset + 14, { align: 'center' })

    // Columna izquierda: Emisor (Ficha Persistente)
    const leftMaxW = 78
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(11)
    const rsLines = (doc.splitTextToSize(razonSocial, leftMaxW) as string[]).slice(0, 2)
    let ly = topOffset + 7
    for (const rl of rsLines) {
      doc.text(rl, 17, ly)
      ly += 4.8
    }

    doc.setFont('helvetica', 'normal')
    doc.setFontSize(8.5)
    const domLines = (doc.splitTextToSize(`Domicilio Comercial: ${domicilioComercial}`, leftMaxW) as string[]).slice(0, 3)
    for (const dl of domLines) {
      doc.text(dl, 17, ly + 1)
      ly += 4
    }
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(8.5)
    doc.text(`Condición frente al IVA: ${condicionEmisorTexto}`, 17, topOffset + headerHeight - 4)

    // Columna derecha: Identificación del Comprobante y Datos Tributarios del Emisor
    const rx = 117
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(12)
    doc.text(normalizePdfUnicodeText(desc.denominacionMayuscula), rx, topOffset + 7.5)

    doc.setFontSize(9.5)
    doc.text(`Punto de Venta: ${ptoVtaStr}   Comp. Nro: ${nroStr}`, rx, topOffset + 13.5)
    doc.text(`Nro. Comprobante: ${numeracionCompleta}`, rx, topOffset + 18.2)

    doc.setFont('helvetica', 'normal')
    doc.setFontSize(8.5)
    doc.text(`Fecha de Emisión: ${date(valid.comprobante.fecha)}`, rx, topOffset + 24)
    doc.text(`CUIT: ${valid.emisor.cuit}`, rx, topOffset + 28.5)
    doc.text(`Ingresos Brutos: ${ingresosBrutos}`, rx, topOffset + 33)
    doc.text(`Fecha de Inicio de Actividades: ${date(valid.emisor.inicioActividades)}`, rx, topOffset + 37.5)

    y = topOffset + headerHeight + 3
  }

  const ensureSpace = (neededMm: number): void => {
    if (y + neededMm > 274) {
      doc.addPage()
      renderPageHeader()
    }
  }

  renderPageHeader()

  // Franja de Concepto / Período de servicio si aplica
  doc.setDrawColor(190, 198, 210)
  doc.setLineWidth(0.25)
  doc.rect(14, y, 182, 7)
  doc.setFont('helvetica', 'normal')
  doc.setFontSize(8.5)
  let conceptoStr = `Concepto: ${conceptLabel(valid.comprobante.concepto)}`
  if (valid.comprobante.servicioDesde && valid.comprobante.servicioHasta) {
    conceptoStr += `   |   Período Facturado: ${date(valid.comprobante.servicioDesde)} al ${date(valid.comprobante.servicioHasta)}`
  }
  if (valid.comprobante.vencimientoPago) {
    conceptoStr += `   |   Vto. para el Pago: ${date(valid.comprobante.vencimientoPago)}`
  }
  doc.text(normalizePdfUnicodeText(conceptoStr), 17, y + 4.8)
  y += 9.5

  // Bloque de Datos del Receptor (nunca hardcodeado a Consumidor Final)
  const docLabel = formatTipoDocumentoFiscal(valid.receptor.tipoDocumento)
  const docValor = valid.receptor.tipoDocumento === 99
    ? 'Sin identificar (99)'
    : `${docLabel}: ${valid.receptor.numeroDocumento}`
  const recHeight = receptorDomicilio ? 19 : 14.5
  doc.rect(14, y, 182, recHeight)
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(8.5)
  doc.text(`Condición frente al IVA: ${condicionReceptorTexto}`, 17, y + 5.2)
  doc.text(normalizePdfUnicodeText(docValor), 117, y + 5.2)

  doc.setFont('helvetica', 'normal')
  doc.text(
    `Apellido y Nombre / Razón Social: ${receptorNombre || condicionReceptorTexto}`,
    17,
    y + 10.5,
  )
  if (receptorDomicilio) {
    doc.text(`Domicilio: ${receptorDomicilio}`, 17, y + 15.5)
  }
  y += recHeight + 2.5

  // Bloque obligatorio de Comprobante Asociado (CbteAsoc) en Notas de Crédito (3, 8, 13)
  if (valid.cbteAsoc) {
    const origenDesc = getFiscalVoucherDescriptor(valid.cbteAsoc.tipo)
    const asocNro = `${String(valid.cbteAsoc.puntoVenta).padStart(5, '0')}-${String(valid.cbteAsoc.numero).padStart(8, '0')}`
    const asocExtras: string[] = []
    if (valid.cbteAsoc.fecha) asocExtras.push(`Fecha: ${date(valid.cbteAsoc.fecha)}`)
    if (valid.cbteAsoc.cuit) asocExtras.push(`CUIT: ${valid.cbteAsoc.cuit}`)
    const asocLine = `Comprobante Asociado (CbteAsoc): ${origenDesc.denominacion} (Cód. ${origenDesc.codigoArca}) N° ${asocNro}${asocExtras.length ? `  |  ${asocExtras.join('  |  ')}` : ''}`

    const asocBoxH = motivoNc ? 14 : 9.5
    doc.setFillColor(248, 250, 252)
    doc.setDrawColor(100, 116, 139)
    doc.rect(14, y, 182, asocBoxH, 'FD')
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(8.5)
    doc.text(normalizePdfUnicodeText(asocLine), 17, y + 5.5)
    if (motivoNc) {
      doc.setFont('helvetica', 'normal')
      doc.setFontSize(8)
      doc.text(`Motivo: ${motivoNc}`, 17, y + 10.5)
    }
    y += asocBoxH + 3
  }

  // Encabezado de Tabla de Ítems
  const renderItemsTableHeader = (): void => {
    doc.setFillColor(241, 245, 249)
    doc.setDrawColor(180, 190, 205)
    doc.rect(14, y, 182, 7.5, 'FD')
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(8.5)
    doc.setTextColor(15, 23, 42)
    doc.text('Producto / Servicio', 17, y + 5)
    doc.text('Cantidad', 128, y + 5, { align: 'right' })
    doc.text('Precio Unit.', 160, y + 5, { align: 'right' })
    doc.text('Subtotal', 193, y + 5, { align: 'right' })
    y += 9.5
  }

  renderItemsTableHeader()

  for (const item of lineasNorm) {
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(8.8)
    const descWrapped = doc.splitTextToSize(item.descripcion, 94) as string[]
    const rowH = Math.max(1, descWrapped.length) * 4.4 + 2.2
    if (y + rowH > 268) {
      doc.addPage()
      renderPageHeader()
      renderItemsTableHeader()
    }
    let rowY = y + 3.2
    for (let idx = 0; idx < descWrapped.length; idx++) {
      doc.text(descWrapped[idx], 17, rowY)
      if (idx === 0) {
        doc.text(item.cantidad.replace('.', ','), 128, rowY, { align: 'right' })
        doc.text(money(item.precioUnitario), 160, rowY, { align: 'right' })
        doc.setFont('helvetica', 'bold')
        doc.text(money(item.subtotal), 193, rowY, { align: 'right' })
        doc.setFont('helvetica', 'normal')
      }
      rowY += 4.4
    }
    doc.setDrawColor(226, 232, 240)
    doc.line(14, y + rowH, 196, y + rowH)
    y += rowH + 0.8
  }

  // Bloque de Subtotales, Discriminación de IVA (en clase A) y Total
  const extraIvaRows = desc.discriminaIva ? Math.max(1, ivaNorm.length) + 4 : 3
  const totalsBlockHeight = extraIvaRows * 5 + tributosNorm.length * 4.5 + 14
  ensureSpace(totalsBlockHeight + 52)

  y += 3
  doc.setDrawColor(148, 163, 184)
  doc.rect(14, y, 182, totalsBlockHeight)
  let ty = y + 5.5

  const renderTotalRow = (label: string, val: string, bold = false, fontSize = 9): void => {
    doc.setFont('helvetica', bold ? 'bold' : 'normal')
    doc.setFontSize(fontSize)
    doc.text(normalizePdfUnicodeText(label), 148, ty, { align: 'right' })
    doc.text(money(val), 193, ty, { align: 'right' })
    ty += bold ? 6 : 4.8
  }

  if (desc.discriminaIva) {
    renderTotalRow('Importe Neto Gravado:', valid.importes.neto)
    if (valid.importes.noGravado !== '0.00') {
      renderTotalRow('Importe No Gravado:', valid.importes.noGravado)
    }
    if (valid.importes.exento !== '0.00') {
      renderTotalRow('Importe Exento:', valid.importes.exento)
    }
    if (ivaNorm.length > 0) {
      for (const alic of ivaNorm) {
        renderTotalRow(`${alic.descripcion} (Base ${money(alic.base)}):`, alic.importe)
      }
    } else {
      renderTotalRow('IVA Total:', valid.importes.iva)
    }
    renderTotalRow('Importe Otros Tributos:', valid.importes.tributos)
  } else {
    renderTotalRow('Subtotal:', valid.importes.total)
    if (valid.importes.tributos !== '0.00') {
      renderTotalRow('Importe Otros Tributos:', valid.importes.tributos)
    }
    if ((desc.tipo === 6 || desc.tipo === 8) && valid.importes.iva !== '0.00') {
      doc.setFont('helvetica', 'normal')
      doc.setFontSize(8)
      doc.text(
        normalizePdfUnicodeText(`Régimen de Transparencia Fiscal al Consumidor (Ley 27.743) - IVA Contenido: ${money(valid.importes.iva)}`),
        17,
        ty,
      )
      ty += 4.8
    }
  }

  for (const trib of tributosNorm) {
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(8)
    doc.text(
      normalizePdfUnicodeText(`${trib.descripcion} (Alíc. ${trib.alicuota}%): ${money(trib.importe)}`),
      17,
      ty,
    )
    ty += 4.5
  }

  doc.setDrawColor(100, 116, 139)
  doc.line(110, ty - 2, 193, ty - 2)
  ty += 2.5
  renderTotalRow('IMPORTE TOTAL:', valid.importes.total, true, 11.5)

  y += totalsBlockHeight + 4

  // Pie de Autorización Fiscal con QR Oficial ARCA, CAE y Vencimiento de CAE
  ensureSpace(48)
  const footerTop = y
  doc.setDrawColor(40, 48, 60)
  doc.rect(14, footerTop, 182, 42)
  doc.addImage(qrDataUrl, 'PNG', 17, footerTop + 2, 38, 38, undefined, 'FAST')

  doc.setFont('helvetica', 'bold')
  doc.setFontSize(10.5)
  doc.setTextColor(15, 23, 42)
  doc.text('Comprobante Autorizado', 60, footerTop + 9)

  doc.setFont('helvetica', 'normal')
  doc.setFontSize(8)
  doc.text(
    esHomo
      ? 'Comprobante emitido en entorno de Homologación ARCA - Sin validez fiscal.'
      : 'Esta Administración Federal no se responsabiliza por los datos ingresados en el detalle de la operación.',
    60,
    footerTop + 14.5,
  )

  doc.setFont('helvetica', 'bold')
  doc.setFontSize(10)
  doc.text(`CAE N°: ${valid.autorizacion.cae}`, 192, footerTop + 26, { align: 'right' })
  doc.text(`Fecha de Vto. de CAE: ${date(valid.autorizacion.caeVencimiento)}`, 192, footerTop + 33, {
    align: 'right',
  })

  const pages = doc.getNumberOfPages()
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p)
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(8)
    doc.setTextColor(71, 85, 105)
    if (esHomo) {
      doc.text('Prueba de homologación - Sin validez fiscal', 15, 289)
    } else {
      doc.text(`ARCA · ${desc.denominacion} ${numeracionCompleta}`, 15, 289)
    }
    doc.text(`Página ${p} / ${pages}`, 195, 289, { align: 'right' })
  }

  const fileName = esHomo
    ? `homologacion-${desc.prefijoArchivo}-${numeracionCompleta}.pdf`
    : `${desc.prefijoArchivo}-${numeracionCompleta}.pdf`

  return { doc, fileName, pages }
}
