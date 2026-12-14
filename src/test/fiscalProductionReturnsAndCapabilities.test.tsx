// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { llamadasRpcA, resetDb, responder, responderRpc } from './supabaseMock'

vi.mock('../lib/supabase', async () => (await import('./supabaseMock')).crearModuloSupabase())

import { FiscalDocumentModal } from '../components/pos/FiscalDocumentModal'
import { DevolucionEfectivoModal } from '../components/pos/DevolucionEfectivoModal'
import { ModulosComercioSection } from '../components/config/ModulosComercioSection'
import { PilotCapabilitiesAdminSection } from '../components/admin/PilotCapabilitiesAdminSection'
import { useAuthStore } from '../stores/authStore'
import { useCajaStore } from '../stores/cajaStore'
import type { FiscalProductionClient, FiscalProductionSaleState } from '../lib/fiscalProductionClient'
import type { VentaConDetalles } from '../stores/devolucionStore'

const SCOPE = {
  authId: 'a1111111-1111-4111-8111-111111111111',
  kioskId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  saleId: 'f1111111-1111-4111-8111-111111111111',
}
const CAJA_ID = 'c1111111-1111-4111-8111-111111111111'
const NC_SOL_ID = '40000000-0000-4000-8000-000000000009'

function baseSaleState(overrides: Partial<FiscalProductionSaleState> = {}): FiscalProductionSaleState {
  return {
    entorno: 'PRODUCCION',
    venta_id: SCOPE.saleId,
    kiosco_id: SCOPE.kioskId,
    estado_venta: 'COMPLETADA',
    total_venta: '1500.00',
    incluye_recepcion_envases: false,
    tiene_devolucion_comercial: false,
    actor_rol: 'DUEÑO',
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
  useAuthStore.setState({
    usuario: {
      id: 'u-dueno',
      auth_user_id: SCOPE.authId,
      kiosco_id: SCOPE.kioskId,
      rol: 'DUEÑO',
      activo: true,
      es_superadmin: false,
    } as never,
    kiosco: { id: SCOPE.kioskId, nombre: 'Comercio Alpha', rubro: 'KIOSCO' } as never,
  })
  useCajaStore.setState({
    sesionActiva: { id: CAJA_ID, kiosco_id: SCOPE.kioskId, estado: 'ABIERTA' } as never,
  })
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('Paso E1: Convivencia ARCA Producción + Devoluciones + Capacidades Piloto', () => {
  it('Brecha A (UI): bloquea emisión de factura cuando la venta ya tiene devolución comercial previa', async () => {
    const emitirFactura = vi.fn()
    const client: FiscalProductionClient = {
      consultarEstadoVenta: vi.fn().mockResolvedValue(
        baseSaleState({ tiene_devolucion_comercial: true }),
      ),
      emitirFactura,
      conciliarFactura: vi.fn(),
      emitirNotaCredito: vi.fn(),
      conciliarNotaCredito: vi.fn(),
      aplicarNotaCredito: vi.fn(),
    }

    render(
      <FiscalDocumentModal
        isOpen
        onClose={vi.fn()}
        scope={SCOPE}
        mode="PRODUCCION"
        productionClient={client}
      />,
    )

    expect(await screen.findByText(/Venta con devolución comercial previa bloqueada/i)).toBeTruthy()
    const btnEmitir = screen.getByRole('button', { name: /Emitir Factura C/i })
    expect(btnEmitir.hasAttribute('disabled')).toBe(true)
    expect(emitirFactura).not.toHaveBeenCalled()
  })

  it('Brecha C (UI): permite al Dueño aplicar comercialmente en Caja y Stock una NC autorizada y muestra estado aplicado', async () => {
    vi.stubEnv('VITE_KIOSKO_ARCA_PRODUCCION_EMISION', 'true')
    vi.stubEnv('VITE_KIOSKO_ARCA_PRODUCCION_NC', 'true')
    let aplicada = false

    const aplicarNotaCredito = vi.fn(async () => {
      aplicada = true
      return {
        estado: 'APLICACION_NC_REGISTRADA' as const,
        solicitud_id: NC_SOL_ID,
        devolucion_id: NC_SOL_ID,
        movimiento_caja_id: NC_SOL_ID,
        sesion_caja_id: CAJA_ID,
        importe: '1500.00',
        reingresa_stock: true,
        egreso_caja_registrado: true,
        idempotente: false,
      }
    })

    const client: FiscalProductionClient = {
      consultarEstadoVenta: vi.fn(async () =>
        baseSaleState({
          factura: {
            operacion_id: '10000000-0000-4000-8000-000000000001',
            estado: 'AUTORIZADA',
            cuit_emisor: '20123456786',
            punto_venta: 4,
            tipo_comprobante: 11,
            numero: 15,
            solicitud_sha256: '1'.repeat(64),
            requiere_conciliacion: false,
            cae: '75123456789012',
            cae_vencimiento: '20261224',
          },
          notas_credito: [
            {
              solicitud_id: NC_SOL_ID,
              operacion_origen_id: '10000000-0000-4000-8000-000000000001',
              estado: 'AUTORIZADA',
              cuit_emisor: '20123456786',
              tipo_comprobante: 13,
              punto_venta: 4,
              numero: 3,
              importe: '1500.00',
              cuerpo_sha256: '2'.repeat(64),
              requiere_conciliacion: false,
              cae: '75987654321098',
              cae_vencimiento: '20261224',
              cbte_asoc: { tipo: 11, puntoVenta: 4, numero: 15, cuit: '20123456786', fecha: '20261214' },
              aplicada_comercialmente: aplicada,
              aplicacion_comercial: aplicada
                ? {
                    devolucion_id: NC_SOL_ID,
                    sesion_caja_id: CAJA_ID,
                    importe: '1500.00',
                    reingresa_stock: true,
                    egreso_caja_registrado: true,
                  }
                : null,
            },
          ],
        }),
      ),
      emitirFactura: vi.fn(),
      conciliarFactura: vi.fn(),
      emitirNotaCredito: vi.fn(),
      conciliarNotaCredito: vi.fn(),
      aplicarNotaCredito,
    }

    render(
      <FiscalDocumentModal
        isOpen
        onClose={vi.fn()}
        scope={SCOPE}
        mode="PRODUCCION"
        productionClient={client}
      />,
    )

    const btnAplicar = await screen.findByRole('button', { name: 'Aplicar NC en Caja y Stock' })
    fireEvent.click(btnAplicar)

    await waitFor(() => expect(aplicarNotaCredito).toHaveBeenCalledOnce())
    expect(aplicarNotaCredito).toHaveBeenCalledWith({
      solicitudId: NC_SOL_ID,
      sesionCajaId: CAJA_ID,
      reingresaStock: true,
      motivo: 'OTRO',
      notas: 'Anulación / devolución fiscal',
    })
    expect(await screen.findByText('Aplicada comercialmente en Caja y Stock')).toBeTruthy()
  })

  it('Brecha B (UI): DevolucionEfectivoModal bloquea venta con factura en ARCA Producción e indica emitir Nota de Crédito', async () => {
    responder('devoluciones_venta.select', { data: [], error: null })
    responderRpc('consultar_estado_fiscal_venta_produccion', {
      data: {
        entorno: 'PRODUCCION',
        venta_id: SCOPE.saleId,
        factura: {
          operacion_id: '10000000-0000-4000-8000-000000000001',
          estado: 'AUTORIZADA',
          punto_venta: 4,
          numero: 15,
          cae: '75123456789012',
        },
      },
      error: null,
    })

    const ventaFacturadaProd: VentaConDetalles = {
      id: SCOPE.saleId,
      kiosco_id: SCOPE.kioskId,
      usuario_id: 'u-dueno',
      sesion_caja_id: CAJA_ID,
      fecha_hora: '2026-12-14T10:00:00Z',
      total: 1500,
      estado: 'COMPLETADA',
      notas: null,
      sincronizado: true,
      afip_cae: null,
      afip_tipo_comprobante: null,
      afip_nro_comprobante: null,
      detalles: [
        {
          id: 'd1111111-1111-4111-8111-111111111111',
          venta_id: SCOPE.saleId,
          producto_id: 'p1111111-1111-4111-8111-111111111111',
          cantidad: 1,
          precio_unitario: 1500,
          subtotal: 1500,
        },
      ],
      pagos: [
        {
          id: 'pay11111-1111-4111-8111-111111111111',
          venta_id: SCOPE.saleId,
          medio_pago: 'EFECTIVO',
          monto: 1500,
          referencia: null,
        },
      ],
    }

    render(
      <DevolucionEfectivoModal
        isOpen
        ventaInicial={ventaFacturadaProd}
        onClose={vi.fn()}
        onDevolucionExitosa={vi.fn()}
      />,
    )

    const alerta = await screen.findByText(/Comprobante fiscal ARCA detectado/i)
    expect(alerta.parentElement?.textContent).toContain('00004-00000015')
    expect(alerta.parentElement?.textContent).toContain('Nota de Crédito ARCA')
    expect(screen.getByRole('button', { name: 'Confirmar devolución' }).hasAttribute('disabled')).toBe(true)
  })

  it('/config ModulosComercioSection muestra aviso explícito cuando Envases está activo visualmente pero pendiente de SuperAdmin', async () => {
    responderRpc('leer_capacidades_piloto_dueno', {
      data: {
        kiosco_id: SCOPE.kioskId,
        envases: false,
        devoluciones_efectivo: false,
        updated_at: null,
      },
      error: null,
    })

    render(
      <ModulosComercioSection
        value={{ envases: true, balanza: true, vencimientos: true, serviciosRapidos: false }}
        onChange={vi.fn()}
      />,
    )

    expect(
      await screen.findByText('Pendiente de habilitación operativa por SuperAdmin'),
    ).toBeTruthy()
  })

  it('/admin PilotCapabilitiesAdminSection lista comercios, exige motivo >= 5 caracteres y ejecuta gestionar_capacidad_piloto_admin', async () => {
    responderRpc('listar_capacidades_piloto_admin', {
      data: [
        {
          kiosco_id: SCOPE.kioskId,
          nombre_kiosco: 'Comercio Alpha',
          rubro: 'KIOSCO',
          estado_comercial: 'ACTIVO',
          envases: false,
          devoluciones_efectivo: false,
          envases_visual_activo: true,
          updated_at: null,
        },
      ],
      error: null,
    })
    responderRpc('gestionar_capacidad_piloto_admin', {
      data: {
        kiosco_id: SCOPE.kioskId,
        nombre_kiosco: 'Comercio Alpha',
        envases: true,
        devoluciones_efectivo: true,
        updated_at: '2026-12-14T15:00:00Z',
      },
      error: null,
    })

    render(<PilotCapabilitiesAdminSection />)

    expect(await screen.findByText('UI activa (pendiente ledger)')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Configurar Módulos' }))

    fireEvent.click(screen.getByLabelText('Habilitar Envases retornables transaccionales'))
    fireEvent.click(screen.getByLabelText('Habilitar Devoluciones en efectivo'))

    // Intentar confirmar con motivo muy corto -> bloqueado
    fireEvent.change(screen.getByLabelText('Motivo de auditoría administrativa'), {
      target: { value: 'ok' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar Cambios' }))
    expect(await screen.findByRole('alert')).toBeTruthy()
    expect(llamadasRpcA('gestionar_capacidad_piloto_admin')).toHaveLength(0)

    // Ingresar motivo válido y confirmar
    fireEvent.change(screen.getByLabelText('Motivo de auditoría administrativa'), {
      target: { value: 'Habilitación piloto solicitada por el dueño de Comercio Alpha' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar Cambios' }))

    await waitFor(() => expect(llamadasRpcA('gestionar_capacidad_piloto_admin')).toHaveLength(1))
    expect(llamadasRpcA('gestionar_capacidad_piloto_admin')[0].args).toEqual({
      p_kiosco_id: SCOPE.kioskId,
      p_envases: true,
      p_devoluciones_efectivo: true,
      p_motivo: 'Habilitación piloto solicitada por el dueño de Comercio Alpha',
    })
  })
})
