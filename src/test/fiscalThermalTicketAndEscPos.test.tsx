import { describe, expect, it } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { TicketReceiptModal, type TicketData } from '../components/pos/TicketReceiptModal'
import { construirBufferEscPos, generarComandoQrEscPos } from '../lib/escposPrinter'
import { crearDocumentoPDFVenta } from '../lib/pdfVentaUtils'

function findSubsequenceIndex(haystack: Uint8Array, needle: number[]): number {
  outer: for (let i = 0; i <= haystack.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) {
      if (haystack[i + j] !== needle[j]) continue outer
    }
    return i
  }
  return -1
}

function buildBaseTicket(afip?: TicketData['afip']): TicketData {
  return {
    ventaId: 'ab12cd34-0000-4000-8000-000000000001',
    fecha: '2026-12-06T18:30:00Z',
    items: [
      {
        descripcion: 'Yerba Mate Selección Especial 1kg',
        cantidad: 2,
        precioUnitario: 3025,
        subtotal: 6050,
      },
    ],
    subtotal: 6050,
    total: 6050,
    medioPago: 'Efectivo',
    kioscoNombre: 'Almacén Don José S.R.L.',
    kioscoDireccion: 'Av. Rivadavia 2450',
    afip: afip ?? null,
  }
}

describe('Ticket térmico 58mm/80mm y comandos nativos ESC/POS GS ( k', () => {
  it('diferencia claramente un ticket interno no fiscal de un comprobante fiscal autorizado con CAE', () => {
    const ticketNoFiscal = buildBaseTicket(null)
    const viewNoFiscal = render(
      <TicketReceiptModal isOpen onClose={() => {}} ticket={ticketNoFiscal} />,
    )
    expect(screen.getByText(/TICKET INTERNO - NO VÁLIDO COMO FACTURA/i)).toBeTruthy()
    expect(screen.getByText(/Comprobante no válido como factura/i)).toBeTruthy()
    expect(screen.queryByText(/CAE:/i)).toBeNull()
    viewNoFiscal.unmount()

    const bufNoFiscal = construirBufferEscPos(ticketNoFiscal, '58mm')
    const txtNoFiscal = new TextDecoder().decode(bufNoFiscal)
    expect(txtNoFiscal).toContain('Comprobante no valido como factura')
    expect(txtNoFiscal).not.toContain('CAE:')
    // Sin comandos QR GS ( k en ticket no fiscal
    expect(findSubsequenceIndex(bufNoFiscal, [0x1d, 0x28, 0x6b])).toBe(-1)
  })

  it('renderiza receptor real (sin "A CONSUMIDOR FINAL" fijo), discriminación IVA en Factura A y soporta 58mm/80mm', async () => {
    const ticketFacturaA = buildBaseTicket({
      entorno: 'PRODUCCION',
      cae: '75123456789012',
      vtoCae: '20261216',
      tipoComprobante: 1,
      letra: 'A',
      codigoArca: '01',
      tipoComprobanteNombre: 'Factura A',
      puntoVenta: 4,
      nroComprobante: 18,
      fechaComprobante: '20261206',
      razonSocialEmisor: 'Almacén Don José S.R.L.',
      domicilioComercialEmisor: 'Av. Rivadavia 2450',
      cuitEmisor: '30712345671',
      iibb: '901-888777-6',
      condicionIva: 'RESPONSABLE_INSCRIPTO',
      inicioActividades: '20200301',
      condicionIvaReceptorId: 1,
      condicionIvaReceptorLabel: 'IVA Responsable Inscripto',
      tipoDocCliente: 80,
      nroDocCliente: '20123456786',
      receptorNombre: 'Ferretería Industrial Sur S.A.',
      importesFiscales: {
        neto: '5000.00',
        iva: '1050.00',
        tributos: '0.00',
        total: '6050.00',
      },
      ivaDetalle: [{ id: 5, descripcion: 'IVA 21%', base: '5000.00', importe: '1050.00' }],
    })

    const { container, unmount } = render(
      <TicketReceiptModal isOpen onClose={() => {}} ticket={ticketFacturaA} />,
    )

    expect(container.textContent).not.toContain('A CONSUMIDOR FINAL')
    expect(screen.getByText(/Cond\. IVA Receptor: IVA Responsable Inscripto/i)).toBeTruthy()
    expect(screen.getByText(/CUIT: 20123456786/i)).toBeTruthy()
    expect(screen.getByText(/Receptor: Ferretería Industrial Sur S\.A\./i)).toBeTruthy()
    expect(screen.getByText(/Neto Gravado:/i)).toBeTruthy()
    expect(screen.getByText(/IVA 21%:/i)).toBeTruthy()
    expect(screen.getByText(/CAE: 75123456789012/i)).toBeTruthy()
    expect(container.textContent).not.toContain('SIN VALIDEZ FISCAL')

    // Cambiar entre 58 mm y 80 mm actualiza el atributo y el layout sin desbordes
    fireEvent.click(screen.getByRole('button', { name: '58 mm' }))
    expect(container.querySelector('#printable-ticket')?.getAttribute('data-ancho-papel')).toBe('58mm')
    fireEvent.click(screen.getByRole('button', { name: '80 mm' }))
    expect(container.querySelector('#printable-ticket')?.getAttribute('data-ancho-papel')).toBe('80mm')
    unmount()

    // Verificar también el PDF térmico de 58mm y 80mm
    const pdf58 = await crearDocumentoPDFVenta(ticketFacturaA, '58mm')
    const raw58 = pdf58.doc.output()
    expect(raw58).not.toContain('A CONSUMIDOR FINAL')
    expect(raw58).toContain('IVA Responsable Inscripto')
    expect(raw58).toContain('Neto Gravado:')
  })

  it('genera secuencia binaria ESC/POS GS ( k Modelo 2 completa (165, 167, 169, 180, 181) para 58mm y 80mm e incluye CbteAsoc en NC', () => {
    const ticketNcB = buildBaseTicket({
      entorno: 'HOMOLOGACION',
      cae: '75987654321098',
      vtoCae: '20261216',
      tipoComprobante: 8,
      letra: 'B',
      codigoArca: '08',
      tipoComprobanteNombre: 'Nota de Crédito B',
      puntoVenta: 4,
      nroComprobante: 3,
      fechaComprobante: '20261206',
      razonSocialEmisor: 'Almacén Don José S.R.L.',
      cuitEmisor: '30712345671',
      condicionIva: 'RESPONSABLE_INSCRIPTO',
      condicionIvaReceptorId: 6,
      tipoDocCliente: 80,
      nroDocCliente: '20123456786',
      cbteAsoc: { tipo: 6, puntoVenta: 4, numero: 12 },
      motivoNc: 'Devolución parcial',
    })

    const buf58 = construirBufferEscPos(ticketNcB, '58mm')
    const buf80 = construirBufferEscPos(ticketNcB, '80mm')
    const txt58 = new TextDecoder().decode(buf58)
    const txt80 = new TextDecoder().decode(buf80)

    // Separadores parametrizados: 32 columnas en 58mm vs 48 columnas en 80mm
    expect(txt58).toContain('\n' + '-'.repeat(32) + '\n')
    expect(txt80).toContain('\n' + '-'.repeat(48) + '\n')

    // En HOMOLOGACION imprime marca obligatoria; nunca 'A CONSUMIDOR FINAL' fijo
    expect(txt58).toContain('HOMOLOGACION - SIN VALIDEZ FISCAL')
    expect(txt58).not.toContain('A CONSUMIDOR FINAL')
    expect(txt80).not.toContain('A CONSUMIDOR FINAL')
    // En 58mm (32 cols) envuelve sin cortar palabras; en 80mm (48 cols) entra en una línea
    expect(txt58).toMatch(/Cond\. IVA Rec\.: Responsable\s+Monotributo/)
    expect(txt80).toContain('Cond. IVA Rec.: Responsable Monotributo')
    expect(txt58).toContain('CBTE. ASOCIADO:')
    expect(txt58).toMatch(/Factura B \(Cod\. 06\)\s+00004-00000012/)
    expect(txt80).toContain('Factura B (Cod. 06) 00004-00000012')
    expect(txt58).toContain('https://www.arca.gob.ar/fe/qr/?p=')

    // Verificar funciones binarias exactas GS ( k:
    // 165 (Model 2): 1d 28 6b 04 00 31 41 32 00
    expect(findSubsequenceIndex(buf58, [0x1d, 0x28, 0x6b, 0x04, 0x00, 0x31, 0x41, 0x32, 0x00])).toBeGreaterThan(0)
    // 167 (Tamaño módulo: 4 en 58mm, 5 en 80mm)
    expect(findSubsequenceIndex(buf58, [0x1d, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x43, 0x04])).toBeGreaterThan(0)
    expect(findSubsequenceIndex(buf80, [0x1d, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x43, 0x05])).toBeGreaterThan(0)
    // 169 (Error correction M = 0x31): 1d 28 6b 03 00 31 45 31
    expect(findSubsequenceIndex(buf58, [0x1d, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x45, 0x31])).toBeGreaterThan(0)
    // 180 (Store data header .. 31 50 30 ..) y 181 (Print symbol: 1d 28 6b 03 00 31 51 30)
    expect(findSubsequenceIndex(buf58, [0x31, 0x50, 0x30])).toBeGreaterThan(0)
    expect(findSubsequenceIndex(buf58, [0x1d, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x51, 0x30])).toBeGreaterThan(0)

    // Rechazo fail-closed si falta CAE o si es NC sin CbteAsoc
    expect(() =>
      construirBufferEscPos(buildBaseTicket({ ...ticketNcB.afip!, cae: '' }), '58mm'),
    ).toThrow('FISCAL_TICKET_CAE_REQUERIDO')
    expect(() =>
      construirBufferEscPos(buildBaseTicket({ ...ticketNcB.afip!, cbteAsoc: null }), '58mm'),
    ).toThrow('FISCAL_CBTE_ASOC_REQUERIDO')
    expect(() => generarComandoQrEscPos('https://malicioso.example.com/?p=123', '58mm')).toThrow(
      'FISCAL_ESCPOS_QR_URL_INVALIDA',
    )
  })
})
