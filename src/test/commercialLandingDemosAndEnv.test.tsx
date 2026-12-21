import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { LandingPage } from '../pages/LandingPage'
import { DemoModeBanner } from '../components/demo/DemoModeBanner'
import { esCuentaDemo } from '../lib/demoComercios'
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

describe('Punto 9: Landing pública y 4 Comercios de Demostración', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubEnv('VITE_KIOSKO_DEMO_EDGE_AUTH', 'false')
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllEnvs()
  })

  it('renderiza los 4 comercios de demostración y dispara ingreso en 1 clic', async () => {
    const loginMock = vi.fn().mockResolvedValue(undefined)
    useAuthStore.setState({ login: loginMock } as never)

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
      expect(loginMock).toHaveBeenCalledWith('kiosco.don.pedro@gmail.com', 'DonPedro2026!')
    })
  })

  it('muestra DemoModeBanner solo en cuentas demo y lo oculta en comercios reales', () => {
    expect(esCuentaDemo('kiosco.don.pedro@gmail.com')).toBe(true)
    expect(esCuentaDemo('cliente.real@micomercio.com.ar')).toBe(false)

    useAuthStore.setState({
      usuario: { id: 'u1', email: 'cliente.real@micomercio.com.ar', nombre: 'Cliente', rol: 'DUEÑO', activo: true },
    } as never)
    const { rerender } = render(<DemoModeBanner />)
    expect(screen.queryByLabelText('Modo demostración activo')).toBeNull()

    useAuthStore.setState({
      usuario: { id: 'u2', email: 'libreria.sol.demo@gmail.com', nombre: 'Demo', rol: 'DUEÑO', activo: true },
    } as never)
    rerender(<DemoModeBanner />)
    expect(screen.getByLabelText('Modo demostración activo')).toBeTruthy()
    expect(screen.getByText(/Papelera Sol/)).toBeTruthy()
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
