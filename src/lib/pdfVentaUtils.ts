/**
 * Módulo de generación y compartición del Comprobante de Venta en formato PDF
 * Emula la diagramación de un ticket térmico de 80mm con soporte fiscal AFIP y comercial estándar.
 */

import jsPDF from 'jspdf'
import { formatFecha, formatNumero, formatearPromoTicket } from './utils'
import { sanitizarNombreArchivo } from './exportUtils'
import { generarImagenQRAFIP } from './afipQR'
import { generateCode128Bars } from './barcodeSvg'
import { generarEnlaceWhatsApp, abrirEnlaceExternoSeguro } from './whatsappReport'
import { getAnchoTicketGuardado, type AnchoPapelTicket } from './ticketPreferences'
import { normalizePdfUnicodeText } from './pdfUnicodeText'
import { validarTicketFiscalAutorizado } from './fiscalTicketValidator'
import { formatAlicuotaIvaLabel } from '../../supabase/functions/_shared/fiscalCanonicalRepresentation'
import toast from 'react-hot-toast'
import type { TicketData } from '../components/pos/TicketReceiptModal'

/**
 * Normaliza y limpia un número de teléfono celular argentino para WhatsApp (E.164)
 */
export function formatearTelefonoWhatsAppVenta(tel: string): string {
  let limpio = tel.replace(/\D/g, '')
  if (!limpio) return ''
  if (limpio.startsWith('0')) limpio = limpio.slice(1)
  if (limpio.length === 12 && (limpio.startsWith('1115') || limpio.slice(2, 4) === '15')) {
    limpio = limpio.slice(0, 2) + limpio.slice(4)
  }
  if (limpio.length === 10) {
    limpio = '549' + limpio
  } else if (limpio.length === 12 && limpio.startsWith('54') && !limpio.startsWith('549')) {
    limpio = '549' + limpio.slice(2)
  }
  return limpio
}

/**
 * Construye la instancia jsPDF y el nombre de archivo del ticket de venta.
 * Soporta dinámicamente rollos continuos de 58mm y 80mm.
 */
export async function crearDocumentoPDFVenta(
  ticket: TicketData,
  anchoPapel?: AnchoPapelTicket
): Promise<{ doc: jsPDF; fileName: string }> {
  const ancho = anchoPapel || getAnchoTicketGuardado()
  const es58 = ancho === '58mm'
  const pageWidth = es58 ? 58 : 80
  const margin = es58 ? 3.5 : 5.5
  const fiscal = ticket.afip ? validarTicketFiscalAutorizado(ticket) : null
  const safeText = (s: string) => {
    try {
      return normalizePdfUnicodeText(s)
    } catch {
      return s.replace(/[^\x20-\xFF]/g, '?')
    }
  }

  // Cálculo de altura dinámica considerando saltos de línea en descripciones
  let altoMm = es58 ? 145 : 155
  const items = ticket.items || []
  for (const it of items) {
    const cantStr = it.cantidad % 1 === 0 ? `${it.cantidad}x ` : `${it.cantidad} kg x `
    const desc = `${cantStr}${it.descripcion}`
    const charPerLine = es58 ? 20 : 28
    const lineas = Math.ceil(desc.length / charPerLine) || 1
    altoMm += lineas * 3.4
    altoMm += 3.2
    if (it.promoNombre) altoMm += 3.2
  }

  if (ticket.ajuste) altoMm += 8
  if (ticket.pagos && ticket.pagos.length > 1) altoMm += ticket.pagos.length * 4
  if (ticket.pagaCon !== undefined && ticket.pagaCon > 0) altoMm += 8
  if (ticket.notas) altoMm += 8
  if (fiscal) altoMm += es58 ? 58 : 65 // Espacio para recuadro fiscal, receptor, CbteAsoc/IVA, CAE y QR
  altoMm += 18 // Espacio para código de barras y texto identificador

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: [pageWidth, Math.max(es58 ? 145 : 160, altoMm)],
  })

  let y = 7

  const colorOscuro = [20, 24, 33]
  const colorGris = [100, 116, 139]
  const colorBorde = [200, 205, 215]

  const dibujarSeparador = (curY: number) => {
    doc.setDrawColor(colorBorde[0], colorBorde[1], colorBorde[2])
    doc.setLineDashPattern([1, 1], 0)
    doc.line(margin, curY, pageWidth - margin, curY)
  }

  // 1. Encabezado institucional o fiscal ARCA
  if (fiscal && ticket.afip) {
    if (fiscal.esHomologacion) {
      doc.setFillColor(25, 35, 45)
      doc.rect(margin, y - 2, pageWidth - margin * 2, 5.5, 'F')
      doc.setFont('helvetica', 'bold')
      doc.setFontSize(es58 ? 6 : 6.8)
      doc.setTextColor(255, 255, 255)
      doc.text(safeText('HOMOLOGACIÓN - SIN VALIDEZ FISCAL'), pageWidth / 2, y + 1.8, { align: 'center' })
      y += 6.5
    }

    // Recuadro de Letra Fiscal (C, B o A) + Código ARCA
    doc.setDrawColor(0, 0, 0)
    doc.setLineDashPattern([], 0)
    doc.rect(pageWidth / 2 - 4.5, y, 9, 8)
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(11)
    doc.setTextColor(colorOscuro[0], colorOscuro[1], colorOscuro[2])
    doc.text(fiscal.letra, pageWidth / 2, y + 5.8, { align: 'center' })
    y += 10.5

    doc.setFont('helvetica', 'bold')
    doc.setFontSize(7.5)
    doc.text(safeText(`${fiscal.denominacion.toUpperCase()} (COD. ${fiscal.codigoArca})`), pageWidth / 2, y, { align: 'center' })
    y += 3.5

    doc.setFont('helvetica', 'normal')
    doc.setFontSize(6.8)
    doc.text(`P.V.: ${fiscal.puntoVentaStr} - N°: ${fiscal.nroComprobanteStr}`, pageWidth / 2, y, { align: 'center' })
    y += 4

    // Datos del Comercio Emisor (desde ficha persistente)
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(9.5)
    doc.text(safeText((ticket.afip.razonSocialEmisor || ticket.kioscoNombre || 'COMERCIO').toUpperCase()), pageWidth / 2, y, { align: 'center' })
    y += 4

    doc.setFont('helvetica', 'normal')
    doc.setFontSize(6.8)
    doc.setTextColor(colorGris[0], colorGris[1], colorGris[2])
    const domEmisor = ticket.afip.domicilioComercialEmisor || ticket.kioscoDireccion
    if (domEmisor) {
      for (const l of doc.splitTextToSize(safeText(domEmisor), pageWidth - margin * 2) as string[]) {
        doc.text(l, pageWidth / 2, y, { align: 'center' })
        y += 3.1
      }
    }
    if (ticket.kioscoTelefono) {
      doc.text(`Tel: ${ticket.kioscoTelefono}`, pageWidth / 2, y, { align: 'center' })
      y += 3.1
    }

    doc.text(safeText(`CUIT: ${ticket.afip.cuitEmisor || '-'} | ${fiscal.condicionEmisorLabel}`), pageWidth / 2, y, { align: 'center' })
    y += 3.1
    if (ticket.afip.iibb) {
      doc.text(safeText(`Ing. Brutos: ${ticket.afip.iibb}`), pageWidth / 2, y, { align: 'center' })
      y += 3.1
    }
    if (ticket.afip.inicioActividades) {
      doc.text(safeText(`Ini. Act.: ${ticket.afip.inicioActividades}`), pageWidth / 2, y, { align: 'center' })
      y += 3.1
    }

    dibujarSeparador(y)
    y += 3.8

    // Datos reales del Receptor (nunca hardcodeado a 'A CONSUMIDOR FINAL')
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(6.8)
    doc.setTextColor(colorOscuro[0], colorOscuro[1], colorOscuro[2])
    doc.text(safeText(`Cond. IVA Rec.: ${fiscal.condicionReceptorLabel}`), margin, y)
    y += 3.2

    doc.setFont('helvetica', 'normal')
    doc.text(safeText(fiscal.documentoReceptorLabel), margin, y)
    y += 3.2
    const nombreRec = ticket.afip.receptorNombre || ticket.clienteNombre
    if (nombreRec) {
      doc.text(safeText(`Receptor: ${nombreRec}`), margin, y)
      y += 3.2
    }
    doc.text(`Fecha: ${formatFecha(ticket.fecha)}`, margin, y)
    y += 3.5

    if (fiscal.cbteAsocTexto) {
      dibujarSeparador(y)
      y += 3.4
      doc.setFont('helvetica', 'bold')
      doc.text('Cbte. Asociado:', margin, y)
      y += 3
      doc.setFont('helvetica', 'normal')
      for (const l of doc.splitTextToSize(safeText(fiscal.cbteAsocTexto), pageWidth - margin * 2) as string[]) {
        doc.text(l, margin, y)
        y += 3
      }
    }

  } else {
    // Ticket no fiscal tradicional
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(11)
    doc.setTextColor(colorOscuro[0], colorOscuro[1], colorOscuro[2])
    doc.text((ticket.kioscoNombre || 'KIOSKO').toUpperCase(), pageWidth / 2, y, { align: 'center' })
    y += 4.5

    doc.setFont('helvetica', 'normal')
    doc.setFontSize(7.2)
    doc.setTextColor(colorGris[0], colorGris[1], colorGris[2])
    if (ticket.kioscoDireccion) {
      doc.text(ticket.kioscoDireccion, pageWidth / 2, y, { align: 'center' })
      y += 3.2
    }
    if (ticket.kioscoTelefono) {
      doc.text(`Tel: ${ticket.kioscoTelefono}`, pageWidth / 2, y, { align: 'center' })
      y += 3.2
    }

    doc.text(`Ticket #${ticket.ventaId.slice(0, 8).toUpperCase()}`, pageWidth / 2, y, { align: 'center' })
    y += 3.2
    doc.text(formatFecha(ticket.fecha), pageWidth / 2, y, { align: 'center' })
    y += 3.2

    if (ticket.cajeroNombre) {
      doc.text(`Cajero: ${ticket.cajeroNombre}`, pageWidth / 2, y, { align: 'center' })
      y += 3.2
    }
    if (ticket.clienteNombre) {
      doc.text(`Cliente: ${ticket.clienteNombre}`, pageWidth / 2, y, { align: 'center' })
      y += 3.2
    }
  }

  dibujarSeparador(y)
  y += 4

  // 2. Detalle de Ítems
  const colSubWidth = es58 ? 16 : 20
  const xRight = pageWidth - margin
  const xSubLeft = xRight - colSubWidth
  const contentWidth = pageWidth - margin * 2

  doc.setFont('helvetica', 'bold')
  doc.setFontSize(7)
  doc.setTextColor(colorGris[0], colorGris[1], colorGris[2])
  doc.text('ARTÍCULO', margin, y)
  doc.text('IMPORTE', xRight, y, { align: 'right' })
  y += 3.8

  doc.setFont('helvetica', 'normal')
  doc.setTextColor(colorOscuro[0], colorOscuro[1], colorOscuro[2])
  doc.setFontSize(7.2)

  for (const it of items) {
    const descCompleta = it.descripcion.toUpperCase()

    // División en múltiples líneas según el ancho disponible para evitar truncamiento
    const lineasDesc = doc.splitTextToSize(descCompleta, contentWidth)
    doc.text(lineasDesc[0] || '', margin, y)

    for (let l = 1; l < lineasDesc.length; l++) {
      y += 3.1
      doc.text(lineasDesc[l], margin, y)
    }

    y += 3.1
    doc.setFontSize(6.2)
    doc.text(`${formatNumero(it.cantidad)} x $ ${formatNumero(it.precioUnitario)}`, margin, y)
    doc.setFont('helvetica', 'bold')
    doc.text(`${it.subtotal < 0 ? '-$' : '$'} ${formatNumero(Math.abs(it.subtotal))}`, xRight, y, { align: 'right' })
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(7.2)

    if (it.promoNombre) {
      y += 2.9
      doc.setFontSize(6.2)
      doc.setTextColor(colorGris[0], colorGris[1], colorGris[2])
      doc.text(`PROMO: ${formatearPromoTicket(it.promoNombre)}`, margin, y)
      doc.setFontSize(7.2)
      doc.setTextColor(colorOscuro[0], colorOscuro[1], colorOscuro[2])
    }

    y += 3.4
  }

  dibujarSeparador(y)
  y += 4

  // 3. Discriminación IVA (en clase A), Subtotal, Ajustes y Total General
  if (fiscal && fiscal.discriminaIva && ticket.afip?.importesFiscales) {
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(6.8)
    doc.text('Neto Gravado:', margin, y)
    doc.text(`$ ${ticket.afip.importesFiscales.neto.replace('.', ',')}`, xRight, y, { align: 'right' })
    y += 3.2
    if (ticket.afip.ivaDetalle && ticket.afip.ivaDetalle.length > 0) {
      for (const alic of ticket.afip.ivaDetalle) {
        doc.text(`${safeText(formatAlicuotaIvaLabel(alic.id, alic.descripcion))}:`, margin, y)
        doc.text(`$ ${alic.importe.replace('.', ',')}`, xRight, y, { align: 'right' })
        y += 3.2
      }
    } else {
      doc.text('IVA Total:', margin, y)
      doc.text(`$ ${ticket.afip.importesFiscales.iva.replace('.', ',')}`, xRight, y, { align: 'right' })
      y += 3.2
    }
  }
  if (ticket.ajuste) {
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(7.2)
    doc.text('Subtotal:', margin, y)
    doc.text(ticket.subtotal < 0 ? '-$' : '$', xSubLeft, y)
    doc.text(formatNumero(Math.abs(ticket.subtotal)), xRight, y, { align: 'right' })
    y += 3.6

    const signoAjuste = ticket.ajuste.esDescuento ? '-$' : '+$'
    doc.text(`${ticket.ajuste.descripcion}:`, margin, y)
    doc.text(signoAjuste, xSubLeft, y)
    doc.text(formatNumero(Math.abs(ticket.ajuste.monto)), xRight, y, { align: 'right' })
    y += 3.6
  }

  doc.setFont('helvetica', 'bold')
  doc.setFontSize(8)
  doc.text('TOTAL:', margin, y)
  doc.text(ticket.total < 0 ? '-$' : '$', xSubLeft, y)
  doc.text(formatNumero(Math.abs(ticket.total)), xRight, y, { align: 'right' })
  y += 4.8

  dibujarSeparador(y)
  y += 4

  // 4. Medio de Pago, Abonó y Vuelto
  doc.setFont('helvetica', 'normal')
  doc.setFontSize(7.2)
  doc.text(`Medio de pago: ${ticket.medioPago}`, margin, y)
  y += 3.4

  if (ticket.pagos && ticket.pagos.length > 1) {
    for (const p of ticket.pagos) {
      doc.text(`  • ${p.medioPago}:`, margin, y)
      doc.text('$', xSubLeft, y)
      doc.text(formatNumero(p.monto), xRight, y, { align: 'right' })
      y += 3.2
    }
  }

  if (ticket.pagaCon !== undefined && ticket.pagaCon > 0) {
    doc.text('Abonó con:', margin, y)
    doc.text('$', xSubLeft, y)
    doc.text(formatNumero(ticket.pagaCon), xRight, y, { align: 'right' })
    y += 3.6

    doc.text('Vuelto:', margin, y)
    doc.text('$', xSubLeft, y)
    doc.text(formatNumero(ticket.vuelto || 0), xRight, y, { align: 'right' })
    y += 3.6
  }

  if (ticket.notas) {
    doc.setFontSize(6.5)
    doc.setTextColor(colorGris[0], colorGris[1], colorGris[2])
    doc.text(`Nota: ${ticket.notas}`, margin, y)
    y += 3.4
    doc.setTextColor(colorOscuro[0], colorOscuro[1], colorOscuro[2])
    doc.setFontSize(7.2)
  }

  // 5. Bloque ARCA (QR y CAE) si corresponde
  if (fiscal && ticket.afip) {
    dibujarSeparador(y)
    y += 3

    if (fiscal.qrUrl) {
      try {
        const qrDataUrl = await generarImagenQRAFIP(fiscal.qrUrl, 220)
        if (qrDataUrl) {
          const qrSize = es58 ? 24 : 28
          doc.addImage(qrDataUrl, 'PNG', pageWidth / 2 - qrSize / 2, y, qrSize, qrSize)
          y += qrSize + 2
        }
      } catch (err) {
        console.warn('No se pudo incrustar QR ARCA en el PDF:', err)
      }
    }

    doc.setFont('helvetica', 'bold')
    doc.setFontSize(es58 ? 6.5 : 7)
    doc.text(`CAE: ${fiscal.cae}  |  Vto. CAE: ${fiscal.vtoCaeFormateado}`, pageWidth / 2, y, { align: 'center' })
    y += 3.2

    doc.setFont('helvetica', 'normal')
    doc.setFontSize(es58 ? 5.5 : 6)
    doc.setTextColor(colorGris[0], colorGris[1], colorGris[2])
    doc.text(
      safeText(fiscal.esHomologacion ? 'HOMOLOGACIÓN - SIN VALIDEZ FISCAL' : 'Comprobante Autorizado por ARCA (RG 4892)'),
      pageWidth / 2,
      y,
      { align: 'center' },
    )
    y += 3.5
  }

  // 6. Código de barras del comprobante para auditoría y devoluciones
  const barcodeText = `T-${ticket.ventaId.slice(0, 8).toUpperCase()}`
  const bars = generateCode128Bars(barcodeText)
  if (bars.length > 0) {
    y += 2
    const quietModules = 10
    const totalModules = bars.length + quietModules * 2
    const targetWidth = es58 ? 40 : 50
    const moduleW = targetWidth / totalModules
    const barHeight = es58 ? 7 : 8.5
    const startX = (pageWidth - targetWidth) / 2

    doc.setFillColor(0, 0, 0)
    for (let i = 0; i < bars.length; i++) {
      if (bars[i]) {
        const bx = startX + (quietModules + i) * moduleW
        doc.rect(bx, y, moduleW, barHeight, 'F')
      }
    }
    y += barHeight + 2
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(es58 ? 6 : 6.5)
    doc.setTextColor(colorOscuro[0], colorOscuro[1], colorOscuro[2])
    doc.text(`* ${barcodeText} *`, pageWidth / 2, y, { align: 'center' })
    y += 3.5
  }

  // 7. Pie de Ticket
  y += 1
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(es58 ? 7 : 7.5)
  doc.setTextColor(colorOscuro[0], colorOscuro[1], colorOscuro[2])
  doc.text('¡Muchas gracias por su compra!', pageWidth / 2, y, { align: 'center' })
  y += 3.2

  if (!ticket.afip) {
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(es58 ? 5.5 : 6)
    doc.setTextColor(colorGris[0], colorGris[1], colorGris[2])
    doc.text('Comprobante no válido como factura', pageWidth / 2, y, { align: 'center' })
  }

  // Nombre de archivo sanitizado
  const comercioClean = sanitizarNombreArchivo(ticket.kioscoNombre || 'ticket')
  const fechaStr = new Date(ticket.fecha).toISOString().slice(0, 10)
  const idCorto = ticket.ventaId.slice(0, 6)
  const fileName = `ticket_${comercioClean}_${idCorto}_${ancho}_${fechaStr}.pdf`

  return { doc, fileName }
}

/**
 * Descarga directamente el ticket de venta en PDF en el equipo respetando el ancho de papel térmico.
 */
export async function exportarTicketVentaPDF(
  ticket: TicketData,
  anchoPapel?: AnchoPapelTicket
): Promise<boolean> {
  try {
    const { doc, fileName } = await crearDocumentoPDFVenta(ticket, anchoPapel)
    doc.save(fileName)
    return true
  } catch (error) {
    console.error('Error al descargar ticket de venta en PDF:', error)
    return false
  }
}

/**
 * Comparte el comprobante PDF de venta por WhatsApp en la medida térmica configurada (58mm u 80mm):
 * - En celulares o navegadores compatibles: abre el menú nativo compartiendo directamente el archivo PDF sin texto preestablecido.
 * - En computadoras de escritorio (Windows PWA / Brave / Chrome):
 *   1. Descarga el archivo PDF localmente en la máquina.
 *   2. Abre el chat de WhatsApp con el número del cliente limpio, sin mensajes preestablecidos.
 */
export async function compartirTicketVentaWhatsApp(
  ticket: TicketData,
  telefonoCliente?: string,
  anchoPapel?: AnchoPapelTicket
): Promise<{ ok: boolean; metodo: 'share' | 'whatsapp_web' | 'cancelado' }> {
  try {
    const { doc, fileName } = await crearDocumentoPDFVenta(ticket, anchoPapel)
    const pdfBlob = doc.output('blob')
    const pdfFile = new File([pdfBlob], fileName, { type: 'application/pdf' })

    // Intentar Web Share API con archivo adjunto
    if (
      typeof navigator !== 'undefined' &&
      navigator.canShare &&
      navigator.canShare({ files: [pdfFile] })
    ) {
      try {
        await navigator.share({
          files: [pdfFile],
          title: `Ticket de Compra - ${ticket.kioscoNombre || 'Kiosco'}`,
        })
        return { ok: true, metodo: 'share' }
      } catch (err: any) {
        if (err?.name === 'AbortError') {
          return { ok: true, metodo: 'cancelado' }
        }
        console.warn('Fallback Web Share en ticket:', err)
      }
    }

    // Fallback para escritorio (Windows / PWA): Descargar el PDF y abrir el chat de WhatsApp sin texto preestablecido
    doc.save(fileName)

    const telLimpio = formatearTelefonoWhatsAppVenta(telefonoCliente || ticket.clienteTelefono || '')
    const url = generarEnlaceWhatsApp(telLimpio, '')
    abrirEnlaceExternoSeguro(url)

    toast.success('Ticket PDF descargado y WhatsApp abierto.', {
      duration: 4000,
    })

    return { ok: true, metodo: 'whatsapp_web' }
  } catch (error: any) {
    console.error('Error al compartir ticket de venta por WhatsApp:', error)
    toast.error('Error al generar el comprobante PDF: ' + (error?.message || 'Error'))
    return { ok: false, metodo: 'whatsapp_web' }
  }
}
