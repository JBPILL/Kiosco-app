import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import toast from 'react-hot-toast'
import type { ConfiguracionAFIP, FichaFiscalProduccionDueno } from '../types/afip'
import {
  invocacionesA,
  llamadasA,
  llamadasRpcA,
  resetDb,
  responderRpc,
} from '../test/supabaseMock'

vi.mock('../lib/supabase', async () => (await import('../test/supabaseMock')).crearModuloSupabase())

import { useAFIPStore } from './afipStore'
import { useAuthStore } from './authStore'

const KIOSCO = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const CUIT_VALIDO = '20123456786'

function fichaRemota(overrides: Partial<FichaFiscalProduccionDueno> = {}): FichaFiscalProduccionDueno {
  return {
    existe: true,
    kiosco_id: KIOSCO,
    entorno: 'PRODUCCION',
    cuit_emisor: CUIT_VALIDO,
    punto_venta: 4,
    razon_social: 'Comercio Test SRL',
    domicilio_comercial: 'Av. Siempre Viva 123',
    condicion_iva: 'MONOTRIBUTO',
    ingresos_brutos: 'Exento',
    inicio_actividades: '20240315',
    habilitado: false,
    certificado_delegado_vinculado: false,
    updated_at: '2026-10-04T15:00:00Z',
    ...overrides,
  }
}

function configState(overrides: Partial<ConfiguracionAFIP> = {}): ConfiguracionAFIP {
  return {
    existe: true,
    habilitado: false,
    cuit: CUIT_VALIDO,
    razon_social: 'Comercio Test SRL',
    domicilio_comercial: 'Av. Siempre Viva 123',
    condicion_iva: 'MONOTRIBUTO',
    punto_venta: 4,
    iibb: 'Exento',
    inicio_actividades: '15/03/2024',
    entorno: 'PRODUCCION',
    certificado_delegado_vinculado: false,
    updated_at: '2026-10-04T15:00:00Z',
    ...overrides,
  }
}

function loguear(rol: string, extra: Record<string, unknown> = {}) {
  useAuthStore.setState({
    usuario: {
      id: 'u1',
      nombre: 'Dueño',
      kiosco_id: KIOSCO,
      rol,
      es_superadmin: false,
      activo: true,
      ...extra,
    } as never,
    kiosco: { id: KIOSCO, nombre: 'Mi Kiosco', direccion: 'Av. Central 100' } as never,
  })
}

beforeEach(() => {
  localStorage.clear()
  resetDb()
  vi.clearAllMocks()
  loguear('DUEÑO')
  useAFIPStore.setState({
    config: null,
    cargando: false,
    guardando: false,
    facturando: false,
    moduloDisponible: true,
    avisoDisponibilidad: null,
    ultimoError: null,
  })
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('afipStore.cargarConfiguracion (RPC 004 Producción)', () => {
  it('devuelve null sin kiosco identificado', async () => {
    useAuthStore.setState({ usuario: null, kiosco: null })
    expect(await useAFIPStore.getState().cargarConfiguracion()).toBeNull()
  })

  it('carga ficha persistente desde leer_ficha_fiscal_produccion_dueno sin tocar tabla legacy kioscos', async () => {
    responderRpc('leer_ficha_fiscal_produccion_dueno', {
      data: fichaRemota({ condicion_iva: 'EXENTO', certificado_delegado_vinculado: true, habilitado: true }),
      error: null,
    })

    const cfg = await useAFIPStore.getState().cargarConfiguracion()

    expect(llamadasRpcA('leer_ficha_fiscal_produccion_dueno')).toHaveLength(1)
    expect(llamadasA('kioscos', 'select')).toHaveLength(0)
    expect(cfg).toMatchObject({
      existe: true,
      habilitado: true,
      cuit: CUIT_VALIDO,
      punto_venta: 4,
      condicion_iva: 'EXENTO',
      domicilio_comercial: 'Av. Siempre Viva 123',
      inicio_actividades: '15/03/2024',
      entorno: 'PRODUCCION',
      certificado_delegado_vinculado: true,
    })
  })

  it('degrada limpiamente si la migración 004 no está aplicada en la BD (42883 / PGRST202)', async () => {
    responderRpc('leer_ficha_fiscal_produccion_dueno', {
      data: null,
      error: { code: 'PGRST202', message: 'Could not find the function public.leer_ficha_fiscal_produccion_dueno' },
    })

    const cfg = await useAFIPStore.getState().cargarConfiguracion()

    expect(cfg?.habilitado).toBe(false)
    expect(useAFIPStore.getState().moduloDisponible).toBe(false)
    expect(useAFIPStore.getState().avisoDisponibilidad).toContain('004')
  })

  it('degrada limpiamente sin llamar a Supabase si el flag de entorno desactiva el módulo', async () => {
    vi.stubEnv('VITE_KIOSKO_ARCA_PRODUCCION_CONFIG', 'false')

    const cfg = await useAFIPStore.getState().cargarConfiguracion()

    expect(cfg?.habilitado).toBe(false)
    expect(useAFIPStore.getState().moduloDisponible).toBe(false)
    expect(llamadasRpcA('leer_ficha_fiscal_produccion_dueno')).toHaveLength(0)
  })

  it('para CAJERO no invoca la RPC de Dueño y mantiene habilitado=false para no romper POS', async () => {
    loguear('CAJERO')

    const cfg = await useAFIPStore.getState().cargarConfiguracion()

    expect(cfg?.habilitado).toBe(false)
    expect(llamadasRpcA('leer_ficha_fiscal_produccion_dueno')).toHaveLength(0)
  })
})

describe('afipStore.guardarConfiguracion (RBAC Dueño y validaciones)', () => {
  it('bloquea a CAJERO y SuperAdmin desde /config sin invocar RPC ni tabla legacy', async () => {
    loguear('CAJERO')
    useAFIPStore.setState({ config: configState() })

    expect(await useAFIPStore.getState().guardarConfiguracion({ razon_social: 'Otro' })).toBe(false)
    expect(llamadasRpcA('guardar_ficha_fiscal_produccion_dueno')).toHaveLength(0)
    expect(llamadasA('kioscos', 'update')).toHaveLength(0)

    loguear('DUEÑO', { es_superadmin: true })
    expect(await useAFIPStore.getState().guardarConfiguracion({ razon_social: 'Otro' })).toBe(false)
    expect(llamadasRpcA('guardar_ficha_fiscal_produccion_dueno')).toHaveLength(0)
  })

  it('impide que un Dueño se auto-habilite', async () => {
    useAFIPStore.setState({ config: configState({ habilitado: false }) })

    expect(await useAFIPStore.getState().guardarConfiguracion({ habilitado: true })).toBe(false)
    expect(toast.error).toHaveBeenCalled()
    expect(llamadasRpcA('guardar_ficha_fiscal_produccion_dueno')).toHaveLength(0)
  })

  it('rechaza CUIT inválido (mod-11) y fecha calendario inválida antes de invocar RPC', async () => {
    useAFIPStore.setState({ config: configState({ habilitado: false }) })

    expect(await useAFIPStore.getState().guardarConfiguracion({ cuit: '20123456789' })).toBe(false)
    expect(await useAFIPStore.getState().guardarConfiguracion({ inicio_actividades: '31/02/2026' })).toBe(false)
    expect(llamadasRpcA('guardar_ficha_fiscal_produccion_dueno')).toHaveLength(0)
  })

  it('persiste borrador válido (incluyendo EXENTO) vía RPC sin tocar kioscos ni enviar habilitado', async () => {
    useAFIPStore.setState({ config: configState({ habilitado: false }) })
    responderRpc('guardar_ficha_fiscal_produccion_dueno', {
      data: fichaRemota({ condicion_iva: 'EXENTO', punto_venta: 7, inicio_actividades: '20261020' }),
      error: null,
    })

    const ok = await useAFIPStore.getState().guardarConfiguracion({
      cuit: '20-12345678-6',
      punto_venta: 7,
      condicion_iva: 'EXENTO',
      razon_social: 'Asociación Exenta',
      domicilio_comercial: 'Calle 50 123',
      inicio_actividades: '20/10/2026',
    })

    expect(ok).toBe(true)
    expect(llamadasA('kioscos', 'update')).toHaveLength(0)
    const calls = llamadasRpcA('guardar_ficha_fiscal_produccion_dueno')
    expect(calls).toHaveLength(1)
    const pDatos = calls[0].args.p_datos as Record<string, unknown>
    expect(pDatos).toMatchObject({
      cuit_emisor: CUIT_VALIDO,
      punto_venta: 7,
      condicion_iva: 'EXENTO',
      inicio_actividades: '20261020',
    })
    expect(pDatos).not.toHaveProperty('habilitado')
    expect(pDatos).not.toHaveProperty('credencial_id')
    expect(pDatos).not.toHaveProperty('certificado_sha256')
  })

  it('bloquea cambios de CUIT, Punto de Venta y Condición IVA cuando habilitado=true, permitiendo identidad comercial', async () => {
    useAFIPStore.setState({ config: configState({ habilitado: true, certificado_delegado_vinculado: true }) })

    expect(await useAFIPStore.getState().guardarConfiguracion({ cuit: '30500001735' })).toBe(false)
    expect(await useAFIPStore.getState().guardarConfiguracion({ punto_venta: 9 })).toBe(false)
    expect(await useAFIPStore.getState().guardarConfiguracion({ condicion_iva: 'EXENTO' })).toBe(false)
    expect(llamadasRpcA('guardar_ficha_fiscal_produccion_dueno')).toHaveLength(0)

    responderRpc('guardar_ficha_fiscal_produccion_dueno', {
      data: fichaRemota({
        habilitado: true,
        certificado_delegado_vinculado: true,
        razon_social: 'Comercio Renombrado SRL',
        domicilio_comercial: 'Nueva Dirección 999',
      }),
      error: null,
    })

    const ok = await useAFIPStore.getState().guardarConfiguracion({
      razon_social: 'Comercio Renombrado SRL',
      domicilio_comercial: 'Nueva Dirección 999',
    })
    expect(ok).toBe(true)
    const calls = llamadasRpcA('guardar_ficha_fiscal_produccion_dueno')
    expect(calls).toHaveLength(1)
    const pDatos = calls[0].args.p_datos as Record<string, unknown>
    expect(pDatos).not.toHaveProperty('cuit_emisor')
    expect(pDatos).not.toHaveProperty('punto_venta')
    expect(pDatos).not.toHaveProperty('condicion_iva')
  })
})

describe('afipStore.emitirFacturaVenta (retiro total de afip-wsfe y CAE simulado 74...)', () => {
  it('falla cerrado sin inventar CAE 74..., sin invocar afip-wsfe y sin escribir ventas.afip_estado=SIMULADO', async () => {
    useAFIPStore.setState({ config: configState({ habilitado: true, certificado_delegado_vinculado: true }) })

    const res = await useAFIPStore.getState().emitirFacturaVenta({ ventaId: 'v1', total: 1500 })

    expect(res).toBeNull()
    expect(invocacionesA('afip-wsfe')).toHaveLength(0)
    expect(llamadasA('ventas', 'update')).toHaveLength(0)
  })

  it('en modo piloto estricto y cuando está deshabilitada también falla cerrado sin efectos secundarios', async () => {
    vi.stubEnv('VITE_KIOSKO_PILOT_STRICT_SCOPE', 'true')
    useAFIPStore.setState({ config: configState({ habilitado: false }) })

    expect(await useAFIPStore.getState().emitirFacturaVenta({ ventaId: 'v2', total: 500 })).toBeNull()
    expect(invocacionesA('afip-wsfe')).toHaveLength(0)
    expect(llamadasA('ventas', 'update')).toHaveLength(0)
  })
})
