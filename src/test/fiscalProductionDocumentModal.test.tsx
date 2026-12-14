import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { llamadasA, resetDb, responderRpc } from './supabaseMock'

vi.mock('../lib/supabase', async () => (await import('./supabaseMock')).crearModuloSupabase())

import { FiscalDocumentModal } from '../components/pos/FiscalDocumentModal'
import {
  FISCAL_PRODUCTION_SUPABASE_URL,
  assertProductionUrlIsolation,
  createFiscalProductionClient,
  type FiscalProductionClient,
  type FiscalProductionSaleState,
} from '../lib/fiscalProductionClient'
import {
  emisionFiscalProduccionActiva,
  notasCreditoFiscalProduccionActivas,
} from '../lib/pilotExpansion'
import { useAFIPStore } from '../stores/afipStore'
import { useAuthStore } from '../stores/authStore'

const SCOPE = {
  authId: 'a1111111-1111-4111-8111-111111111111',
  kioskId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  saleId: 'f1111111-1111-4111-8111-111111111111',
}

function saleState(overrides: Partial<FiscalProductionSaleState> = {}): FiscalProductionSaleState {
  return {
    entorno: 'PRODUCCION',
    venta_id: SCOPE.saleId,
    kiosco_id: SCOPE.kioskId,
    estado_venta: 'COMPLETADA',
    total_venta: '2500.00',
    incluye_recepcion_envases: false,
    emisor: {
      existe: true,
      habilitado: true,
      cuit_emisor: '20123456786',
      punto_venta: 4,
      razon_social: 'Comercio Alpha SA',
      domicilio_comercial: 'Av. Siempre Viva 100',
      condicion_iva: 'MONOTRIBUTO',
      ingresos_brutos: 'Exento',
      inicio_actividades: '20240315',
      certificado_delegado_vinculado: true,
    },
    parametros_vigentes: true,
    condiciones_iva_receptor: [{ id: 5, descripcion: 'Consumidor Final', comprobantes: [6, 11] }],
    alicuotas_iva: [{ id: 5, descripcion: '21%' }],
    factura: null,
    notas_credito: [],
    ...overrides,
  }
}

beforeEach(() => {
  localStorage.clear()
  resetDb()
  vi.clearAllMocks()
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('Flags y aislamiento de cliente fiscal de Producción', () => {
  it('mantiene flags cerrados por defecto y rechaza URLs de Staging o no productivas', () => {
    expect(emisionFiscalProduccionActiva()).toBe(false)
    expect(notasCreditoFiscalProduccionActivas()).toBe(false)
    expect(() => createFiscalProductionClient(SCOPE)).toThrow('FISCAL_PRODUCCION_EMISION_DESHABILITADA')

    expect(() => assertProductionUrlIsolation('https://acoyfwwmhaeruciyedri.supabase.co')).toThrow(
      'FISCAL_PRODUCCION_CRUCE_STAGING_BLOQUEADO',
    )
    expect(() => assertProductionUrlIsolation('http://localhost')).toThrow('FISCAL_PRODUCCION_URL_NO_PERMITIDA')
    expect(() => assertProductionUrlIsolation(FISCAL_PRODUCTION_SUPABASE_URL)).not.toThrow()
  })
})

describe('FiscalDocumentModal (modo PRODUCCION)', () => {
  it('precarga ficha persistente y bloquea emisión en vivo para Consumidor Final >= umbral con DocTipo=99', async () => {
    responderRpc('leer_ficha_fiscal_produccion_dueno', {
      data: {
        existe: true,
        kiosco_id: SCOPE.kioskId,
        entorno: 'PRODUCCION',
        cuit_emisor: '20123456786',
        punto_venta: 4,
        razon_social: 'Comercio Alpha SA',
        domicilio_comercial: 'Av. Siempre Viva 100',
        condicion_iva: 'MONOTRIBUTO',
        ingresos_brutos: 'Exento',
        inicio_actividades: '20240315',
        habilitado: true,
        certificado_delegado_vinculado: true,
      },
      error: null,
    })

    const emitirFactura = vi.fn()
    const mockClient: FiscalProductionClient = {
      consultarEstadoVenta: vi.fn().mockResolvedValue(saleState({ total_venta: '10000000.00' })),
      emitirFactura,
      conciliarFactura: vi.fn(),
      emitirNotaCredito: vi.fn(),
      conciliarNotaCredito: vi.fn(),
    }

    render(
      <FiscalDocumentModal
        isOpen
        onClose={vi.fn()}
        scope={SCOPE}
        mode="PRODUCCION"
        productionClient={mockClient}
      />,
    )

    expect(await screen.findByText('Comercio Alpha SA')).toBeTruthy()
    expect(screen.getByRole('alert').textContent).toContain('$10.000.000')
    const btnEmitir = screen.getByRole('button', { name: 'Emitir Factura C' }) as HTMLButtonElement
    expect(btnEmitir.disabled).toBe(true)

    // Al seleccionar DNI (96) e ingresar un DNI válido de 8 dígitos se habilita la emisión
    fireEvent.change(screen.getByLabelText('Tipo de Documento Receptor'), { target: { value: '96' } })
    fireEvent.change(screen.getByLabelText('Número de Documento Receptor'), { target: { value: '30123456' } })
    expect(btnEmitir.disabled).toBe(false)
  })

  it('ante ENVIO_INCIERTO bloquea reemisión, ofrece Conciliar con ARCA (FECompConsultar) y habilita NC sobre factura autorizada', async () => {
    vi.stubEnv('VITE_KIOSKO_ARCA_PRODUCCION_EMISION', 'true')
    vi.stubEnv('VITE_KIOSKO_ARCA_PRODUCCION_NC', 'true')

    let currentState = saleState({
      factura: {
        operacion_id: '10000000-0000-4000-8000-000000000001',
        estado: 'ENVIO_INCIERTO',
        cuit_emisor: '20123456786',
        punto_venta: 4,
        tipo_comprobante: 11,
        numero: 7,
        solicitud_sha256: '1'.repeat(64),
        requiere_conciliacion: true,
      },
    })

    const conciliarFactura = vi.fn(async () => {
      currentState = saleState({
        factura: {
          ...currentState.factura!,
          estado: 'AUTORIZADA',
          requiere_conciliacion: false,
          cae: '75123456789012',
          cae_vencimiento: '20261216',
        },
      })
      return currentState.factura!
    })

    const emitirNotaCredito = vi.fn(async () => {
      const nc = {
        solicitud_id: '40000000-0000-4000-8000-000000000001',
        operacion_origen_id: '10000000-0000-4000-8000-000000000001',
        estado: 'AUTORIZADA' as const,
        tipo_comprobante: 13,
        punto_venta: 4,
        numero: 1,
        importe: '2500.00',
        cuerpo_sha256: '2'.repeat(64),
        requiere_conciliacion: false,
        cae: '75987654321098',
        cae_vencimiento: '20261216',
      }
      currentState = { ...currentState, notas_credito: [nc] }
      return nc
    })

    const mockClient: FiscalProductionClient = {
      consultarEstadoVenta: vi.fn(async () => currentState),
      emitirFactura: vi.fn(),
      conciliarFactura,
      emitirNotaCredito,
      conciliarNotaCredito: vi.fn(),
    }

    render(
      <FiscalDocumentModal
        isOpen
        onClose={vi.fn()}
        scope={SCOPE}
        mode="PRODUCCION"
        productionClient={mockClient}
      />,
    )

    // En ENVIO_INCIERTO no aparece botón Emitir Factura ni acciones de descarga/impresión, solo Conciliar con ARCA
    const btnConciliar = await screen.findByRole('button', { name: 'Conciliar con ARCA (FECompConsultar)' })
    expect(screen.queryByRole('button', { name: /Emitir Factura/i })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Descargar PDF A4' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Ticket Térmico (58mm / 80mm)' })).toBeNull()

    fireEvent.click(btnConciliar)
    await waitFor(() => expect(conciliarFactura).toHaveBeenCalledTimes(1))
    expect(await screen.findByText('CAE: 75123456789012')).toBeTruthy()

    // Una vez AUTORIZADA la factura, se habilitan las acciones PDF A4 y Ticket Térmico
    expect(screen.getByRole('button', { name: 'Descargar PDF A4' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Imprimir PDF A4' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Ticket Térmico (58mm / 80mm)' })).toBeTruthy()

    // Emitir Nota de Crédito asociada
    const btnNc = screen.getByRole('button', { name: 'Emitir Nota de Crédito (NC C)' })
    fireEvent.click(btnNc)
    await waitFor(() => expect(emitirNotaCredito).toHaveBeenCalledTimes(1))
    expect(await screen.findByText(/75987654321098/)).toBeTruthy()

    // Acciones de descarga/impresión para la Nota de Crédito AUTORIZADA
    expect(screen.getByRole('button', { name: 'Descargar PDF A4 (NC)' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Imprimir PDF A4 (NC)' })).toBeTruthy()
    const btnTicketNc = screen.getByRole('button', { name: 'Ticket Térmico NC (58mm / 80mm)' })
    fireEvent.click(btnTicketNc)
    expect(await screen.findByText(/Cbte\. Asociado:/i)).toBeTruthy()
    expect(screen.getByText(/Factura C \(Cód\. 11\) 00004-00000007/i)).toBeTruthy()
  })

  it('bloquea acciones de descarga e impresión de NC cuando la Nota de Crédito está en ENVIO_INCIERTO', async () => {
    vi.stubEnv('VITE_KIOSKO_ARCA_PRODUCCION_EMISION', 'true')
    vi.stubEnv('VITE_KIOSKO_ARCA_PRODUCCION_NC', 'true')

    const mockClient: FiscalProductionClient = {
      consultarEstadoVenta: vi.fn(async () =>
        saleState({
          factura: {
            operacion_id: '10000000-0000-4000-8000-000000000001',
            estado: 'AUTORIZADA',
            cuit_emisor: '20123456786',
            punto_venta: 4,
            tipo_comprobante: 11,
            numero: 7,
            solicitud_sha256: '1'.repeat(64),
            requiere_conciliacion: false,
            cae: '75123456789012',
            cae_vencimiento: '20261216',
          },
          notas_credito: [
            {
              solicitud_id: '40000000-0000-4000-8000-000000000002',
              operacion_origen_id: '10000000-0000-4000-8000-000000000001',
              estado: 'ENVIO_INCIERTO',
              tipo_comprobante: 13,
              punto_venta: 4,
              numero: 2,
              importe: '2500.00',
              cuerpo_sha256: '2'.repeat(64),
              requiere_conciliacion: true,
            },
          ],
        }),
      ),
      emitirFactura: vi.fn(),
      conciliarFactura: vi.fn(),
      emitirNotaCredito: vi.fn(),
      conciliarNotaCredito: vi.fn(),
    }

    render(
      <FiscalDocumentModal
        isOpen
        onClose={vi.fn()}
        scope={SCOPE}
        mode="PRODUCCION"
        productionClient={mockClient}
      />,
    )

    expect(await screen.findByRole('button', { name: 'Conciliar Nota de Crédito (FECompConsultar)' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Descargar PDF A4 (NC)' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Ticket Térmico NC (58mm / 80mm)' })).toBeNull()
  })

  it('mantiene checkout-manual 100% desacoplado: un error fiscal devuelve null sin mutar ventas ni lanzar excepción', async () => {
    vi.stubEnv('VITE_KIOSKO_ARCA_PRODUCCION_EMISION', 'true')
    useAuthStore.setState({
      usuario: {
        id: 'u1',
        auth_user_id: SCOPE.authId,
        kiosco_id: SCOPE.kioskId,
        rol: 'CAJERO',
        activo: true,
        es_superadmin: false,
      } as never,
      kiosco: { id: SCOPE.kioskId, nombre: 'Alpha' } as never,
    })
    useAFIPStore.setState({
      config: {
        existe: true,
        habilitado: true,
        cuit: '20123456786',
        razon_social: 'Alpha SA',
        domicilio_comercial: 'Av 100',
        condicion_iva: 'MONOTRIBUTO',
        punto_venta: 4,
        entorno: 'PRODUCCION',
        certificado_delegado_vinculado: true,
      },
    })

    // supabaseUrl en supabaseMock es http://localhost -> assertProductionUrlIsolation falla cerrado,
    // pero emitirFacturaVenta captura el fallo, devuelve null y NO altera ventas.
    const res = await useAFIPStore.getState().emitirFacturaVenta({ ventaId: SCOPE.saleId, total: 2500 })
    expect(res).toBeNull()
    expect(llamadasA('ventas', 'update')).toHaveLength(0)
  })
})
