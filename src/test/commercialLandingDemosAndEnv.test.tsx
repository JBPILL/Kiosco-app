import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.unmock('../lib/supabase')
vi.stubEnv('VITE_SUPABASE_URL', 'http://localhost:54321')
vi.stubEnv('VITE_SUPABASE_PUBLISHABLE_KEY', 'test-publishable-key')

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { LandingPage } from '../pages/LandingPage'
import { DemoModeBanner } from '../components/demo/DemoModeBanner'
import {
  DEMO_COMERCIOS,
  autenticarComercioDemo,
  esCuentaDemo,
  reiniciarComercioDemoActual,
} from '../lib/demoComercios'
import {
  deactivateEphemeralDemo,
  getActiveDemoProfileId,
  isEphemeralDemoActive,
} from '../lib/demoSandboxEngine'
import { supabase } from '../lib/supabase'
import { enviarCheckoutManual } from '../lib/manualCheckoutClient'
import { saveCachedProductos } from '../lib/utils'
import {
  __resetErrorMonitorForTests,
  parseSentryDsn,
  reportCapturedError,
  scrubSensitiveText,
} from '../lib/errorMonitoring'
import {
  esUrlCheckoutMercadoPagoValida,
  mpSuscripcionesAutomaticasActivas,
} from '../lib/mpSubscriptionClient'
import { useAuthStore } from '../stores/authStore'

describe('Punto 9: Landing pública y 4 Perfiles Efímeros de Demostración (Sin Cuenta)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubEnv('VITE_KIOSKO_DEMO_EDGE_AUTH', 'false')
    deactivateEphemeralDemo()
    useAuthStore.setState({
      usuario: null,
      kiosco: null,
      suscripcion: null,
      diasRestantes: null,
      cargando: false,
      error: null,
    })
  })

  afterEach(() => {
    cleanup()
    deactivateEphemeralDemo()
    useAuthStore.setState({
      usuario: null,
      kiosco: null,
      suscripcion: null,
      diasRestantes: null,
      cargando: false,
      error: null,
    })
    vi.unstubAllEnvs()
    vi.stubEnv('VITE_SUPABASE_URL', 'http://localhost:54321')
    vi.stubEnv('VITE_SUPABASE_PUBLISHABLE_KEY', 'test-publishable-key')
  })

  it('no expone ningún correo electrónico ni contraseña en DEMO_COMERCIOS e ingresa en 1 clic sin llamar a Supabase Auth', async () => {
    for (const demo of DEMO_COMERCIOS) {
      expect('email' in demo).toBe(false)
      expect('fallbackKey' in demo).toBe(false)
    }

    const signInSpy = vi.spyOn(supabase.auth, 'signInWithPassword')

    render(
      <MemoryRouter>
        <LandingPage />
      </MemoryRouter>
    )

    expect(screen.getByText('Don Pedro')).toBeTruthy()
    expect(screen.getByText('Papelera Sol')).toBeTruthy()
    expect(screen.getByText('Pet Shop Huellas')).toBeTruthy()
    expect(screen.getByText('Hogar Prisma')).toBeTruthy()
    expect(screen.getByText('Ya soy cliente · Ingresar')).toBeTruthy()

    // Showcase interactivo cambia de módulo en el marco de vista previa
    fireEvent.click(screen.getByRole('tab', { name: /02 · Control de Efectivo/i }))
    expect(screen.getByText('alpasopos.com.ar/caja-y-arqueo')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Entrar a Kiosco' }))
    await waitFor(() => {
      expect(isEphemeralDemoActive()).toBe(true)
    })

    expect(signInSpy).not.toHaveBeenCalled()
    expect(getActiveDemoProfileId()).toBe('kiosco')
    const state = useAuthStore.getState()
    expect(state.usuario?.email).toBeNull()
    expect(state.usuario?.nombre).toBe('Mostrador de Prueba')
    expect(state.kiosco?.nombre).toBe('Kiosco Don Pedro')
    expect(state.kiosco?.rubro).toBe('KIOSCO')
    expect(esCuentaDemo()).toBe(true)
  })

  it('permite operar en memoria (crear productos, cobrar ventas, cambiar entre los 4 rubros) y borra todo al cerrar la pestaña', async () => {
    // 1. Ingresar a Bazar · Hogar Prisma
    await autenticarComercioDemo('bazar')
    const { kiosco, usuario } = useAuthStore.getState()
    expect(kiosco?.nombre).toBe('Bazar Hogar Prisma')
    expect(kiosco?.rubro).toBe('BAZAR')
    expect(usuario?.email).toBeNull()

    // Simular escritura en caché local asociada al kiosco efímero
    saveCachedProductos([{ id: 'tmp-1', descripcion: 'Tmp', precio_venta: 100 }], kiosco!.id)
    expect(
      Object.keys(localStorage).some((k) => /d3000004-/i.test(k))
    ).toBe(true)

    // 2. Consultar productos precargados y crear uno nuevo en el sandbox
    const { data: prodsAntes } = await supabase
      .from('productos')
      .select('*')
      .eq('kiosco_id', kiosco!.id)
    expect(Array.isArray(prodsAntes)).toBe(true)
    const cantidadInicial = prodsAntes!.length
    expect(cantidadInicial).toBeGreaterThanOrEqual(4)

    const { data: rpcResp, error: errProd } = await supabase.rpc('guardar_producto_transaccional', {
      p_operacion_id: '11111111-1111-4111-8111-111111111111',
      p_producto_id: '12121212-1212-4212-8212-121212121212',
      p_datos: {
        descripcion: 'Jarra Térmica Demo Efímera',
        precio_costo: 4500,
        precio_venta: 7900,
        stock_actual: 12,
        stock_minimo: 3,
        es_favorito: true,
      },
    })
    expect(errProd).toBeNull()
    const nuevoProd = rpcResp.producto
    expect(nuevoProd?.descripcion).toBe('Jarra Térmica Demo Efímera')

    // 3. Ejecutar un cobro real pasando por la validación estricta de enviarCheckoutManual
    const { data: sesionCaja } = await supabase
      .from('sesiones_caja')
      .select('*')
      .eq('kiosco_id', kiosco!.id)
      .eq('estado', 'ABIERTA')
      .maybeSingle()
    expect(sesionCaja?.id).toBeTruthy()

    const resultadoVenta = (await enviarCheckoutManual({
      version: 1,
      checkoutId: '22222222-2222-4222-8222-222222222222',
      kioscoId: kiosco!.id,
      usuarioId: usuario!.id,
      sesionCajaId: sesionCaja!.id,
      fechaHora: new Date().toISOString(),
      clienteId: null,
      notas: 'Venta de prueba efímera',
      tipoAjuste: 'NINGUNO',
      valorAjuste: 0,
      totalEsperado: 15800,
      subtotalesEsperados: [15800],
      componentesEsperados: [],
      lineas: [
        {
          tipo: 'PRODUCTO',
          id: '33333333-3333-4333-8333-333333333333',
          productoId: nuevoProd.id,
          cantidad: 2,
          sinEnvase: false,
        },
      ],
      pagos: [
        {
          id: '44444444-4444-4444-8444-444444444444',
          medio: 'EFECTIVO',
          montoCentavos: 1580000,
          referencia: null,
        },
      ],
    })) as { venta_id: string; total: number; stock: { producto_id: string; stock_actual: number }[] }

    expect(resultadoVenta.total).toBe(15800)
    expect(resultadoVenta.stock[0]?.stock_actual).toBe(10) // 12 - 2

    // 4. Cambiar a Veterinaria y Librería verificando rubros y capacidades propias
    await autenticarComercioDemo('veterinaria')
    expect(useAuthStore.getState().kiosco?.rubro).toBe('PETSHOP_VETERINARIA')
    expect(useAuthStore.getState().kiosco?.capacidades_operativas?.balanza).toBe(true)
    expect(useAuthStore.getState().kiosco?.capacidades_operativas?.vencimientos).toBe(true)

    await autenticarComercioDemo('libreria')
    expect(useAuthStore.getState().kiosco?.rubro).toBe('FOTOCOPIADORA_LIBRERIA')
    expect(useAuthStore.getState().kiosco?.capacidades_operativas?.serviciosRapidos).toBe(true)

    // 5. Simular cierre de pestaña / ventana (pagehide): borra estado en memoria y artefactos locales
    window.dispatchEvent(new Event('pagehide'))
    expect(isEphemeralDemoActive()).toBe(false)
    expect(
      Object.keys(localStorage).some((k) => /d300000[1-4]-/i.test(k))
    ).toBe(false)

    // 6. Al reabrir Bazar en una nueva sesión, la venta y el producto temporal ya no existen
    await autenticarComercioDemo('bazar')
    const { data: prodsReabiertos } = await supabase
      .from('productos')
      .select('*')
      .eq('kiosco_id', useAuthStore.getState().kiosco!.id)
    expect(prodsReabiertos!.length).toBe(cantidadInicial)
    expect(prodsReabiertos!.some((p: any) => p.descripcion === 'Jarra Térmica Demo Efímera')).toBe(false)
  })

  it('muestra DemoModeBanner solo en perfiles demo activos, soporta Reiniciar datos y lo oculta en comercios reales', async () => {
    useAuthStore.setState({
      usuario: { id: 'u1', email: 'cliente.real@micomercio.com.ar', nombre: 'Cliente', rol: 'DUEÑO', activo: true },
      kiosco: { id: '99999999-9999-4999-8999-999999999999', nombre: 'Comercio Real', estado_suscripcion: 'ACTIVO' },
    } as never)
    expect(esCuentaDemo('99999999-9999-4999-8999-999999999999')).toBe(false)

    const { rerender } = render(<DemoModeBanner />)
    expect(screen.queryByLabelText('Modo demostración activo')).toBeNull()

    await autenticarComercioDemo('libreria')
    rerender(<DemoModeBanner />)
    expect(screen.getByLabelText('Modo demostración activo')).toBeTruthy()
    expect(screen.getByText(/Prueba sin cuenta · 📚 Librería Papelera Sol/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Reiniciar datos' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Salir de la Demo' })).toBeTruthy()

    await reiniciarComercioDemoActual()
    expect(getActiveDemoProfileId()).toBe('libreria')
  })
})

describe('Punto 6: Monitoreo Sentry env-ready y sanitización PII', () => {
  beforeEach(() => {
    __resetErrorMonitorForTests()
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it('es no-op total cuando VITE_SENTRY_DSN está vacío', () => {
    vi.stubEnv('VITE_SENTRY_DSN', '')
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    expect(reportCapturedError(new Error('Fallo local'))).toBe(false)
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('parsea DSN válido, redacta secretos/PII y envía envelope sin exponer tokens ni emails', () => {
    const parsed = parseSentryDsn('https://abc123pub@o999.ingest.us.sentry.io/456789')
    expect(parsed?.endpointUrl).toBe(
      'https://o999.ingest.us.sentry.io/api/456789/envelope/?sentry_key=abc123pub&sentry_version=7'
    )

    const sucio =
      'Error para juan@kiosco.com CUIT 20-41500596-3 Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig12345678 postgresql://postgres:clave@db.host:5432/postgres APP_USR-998877'
    const limpio = scrubSensitiveText(sucio)
    expect(limpio).not.toContain('juan@kiosco.com')
    expect(limpio).not.toContain('41500596')
    expect(limpio).not.toContain('eyJhbGci')
    expect(limpio).not.toContain('clave@db')
    expect(limpio).not.toContain('998877')

    vi.stubEnv('VITE_SENTRY_DSN', 'https://abc123pub@o999.ingest.us.sentry.io/456789')
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('', { status: 200 }))

    const enviado = reportCapturedError(new Error(sucio), {
      source: 'ErrorBoundary',
      kioscoId: 'k-uuid-1',
      rol: 'DUEÑO',
    })
    expect(enviado).toBe(true)
    expect(fetchSpy).toHaveBeenCalledOnce()
    const payload = String(fetchSpy.mock.calls[0]?.[1]?.body || '')
    expect(payload).not.toContain('juan@kiosco.com')
    expect(payload).not.toContain('41500596')
    expect(payload).toContain('[REDACTED_EMAIL]')

    // Deduplicación: el mismo error no vuelve a enviarse en la misma sesión
    expect(reportCapturedError(new Error(sucio))).toBe(false)
    expect(fetchSpy).toHaveBeenCalledOnce()
  })
})

describe('Punto 8: Suscripciones Mercado Pago env-ready (fail-closed)', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('permanece cerrado por defecto y valida estrictamente dominios HTTPS oficiales de Mercado Pago', () => {
    vi.stubEnv('VITE_KIOSKO_MP_SUBSCRIPTIONS_ENABLED', 'false')
    expect(mpSuscripcionesAutomaticasActivas()).toBe(false)

    vi.stubEnv('VITE_KIOSKO_MP_SUBSCRIPTIONS_ENABLED', 'true')
    expect(mpSuscripcionesAutomaticasActivas()).toBe(true)

    expect(esUrlCheckoutMercadoPagoValida('https://www.mercadopago.com.ar/subscriptions/checkout?preapproval_id=123')).toBe(true)
    expect(esUrlCheckoutMercadoPagoValida('http://www.mercadopago.com.ar/subscriptions/checkout')).toBe(false)
    expect(esUrlCheckoutMercadoPagoValida('https://sitio-malicioso.com/mercadopago.com.ar')).toBe(false)
  })
})
