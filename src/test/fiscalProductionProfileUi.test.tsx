import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { llamadasRpcA, resetDb, responderRpc } from './supabaseMock'

vi.mock('../lib/supabase', async () => (await import('./supabaseMock')).crearModuloSupabase())

import { FiscalProductionAdminTab } from '../components/admin/FiscalProductionAdminTab'
import { validarPayloadAdmin, validarPayloadDueno } from '../lib/fiscalProductionProfileClient'
import type { FichaFiscalProduccionAdmin } from '../types/afip'

const KIOSCO_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const KIOSCO_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const SHARED_CRED = '77777777-7777-4777-8777-777777777777'
const SHARED_SHA = 'a'.repeat(64)

function fichaAdmin(overrides: Partial<FichaFiscalProduccionAdmin> = {}): FichaFiscalProduccionAdmin {
  return {
    kiosco_id: KIOSCO_A,
    nombre_kiosco: 'Comercio Alpha',
    direccion_kiosco: 'Av. Siempre Viva 100',
    estado_comercial: 'ACTIVO',
    existe: true,
    entorno: 'PRODUCCION',
    cuit_emisor: '20123456786',
    punto_venta: 4,
    razon_social: 'Comercio Alpha SRL',
    domicilio_comercial: 'Av. Siempre Viva 100',
    condicion_iva: 'MONOTRIBUTO',
    ingresos_brutos: 'Exento',
    inicio_actividades: '20240315',
    credencial_id: null,
    certificado_sha256: null,
    revision: 1,
    habilitado: false,
    certificado_delegado_vinculado: false,
    updated_at: '2026-10-04T15:00:00Z',
    ...overrides,
  }
}

beforeEach(() => {
  resetDb()
  vi.clearAllMocks()
})

describe('Validadores puros de ficha fiscal multi-tenant (Hito 2)', () => {
  it('acepta MONOTRIBUTO, RESPONSABLE_INSCRIPTO y EXENTO y valida CUIT mod-11', () => {
    const out = validarPayloadDueno(
      {
        cuit_emisor: '30-50000173-5',
        punto_venta: 12,
        razon_social: 'Cooperativa Exenta',
        domicilio_comercial: 'Calle Falsa 200',
        condicion_iva: 'EXENTO',
        ingresos_brutos: 'Exento',
        inicio_actividades: '10/01/2023',
      },
      false,
    )
    expect(out).toMatchObject({
      cuit_emisor: '30500001735',
      punto_venta: 12,
      condicion_iva: 'EXENTO',
      inicio_actividades: '20230110',
    })
    expect(() =>
      validarPayloadDueno(
        {
          cuit_emisor: '20123456789',
          punto_venta: 2,
          razon_social: 'Malo',
          domicilio_comercial: 'Dir 123',
          condicion_iva: 'MONOTRIBUTO',
        },
        false,
      ),
    ).toThrow('FISCAL_PROD_CUIT_INVALIDO')
  })

  it('bloquea fail-closed habilitación admin sin certificado SaaS delegado o revisión < 1', () => {
    expect(() =>
      validarPayloadAdmin({
        cuit_emisor: '20123456786',
        punto_venta: 2,
        razon_social: 'Alpha SRL',
        domicilio_comercial: 'Av 100',
        condicion_iva: 'MONOTRIBUTO',
        credencial_id: null,
        certificado_sha256: null,
        revision: 1,
        habilitado: true,
      }),
    ).toThrow('FISCAL_PROD_HABILITACION_SIN_CERTIFICADO')

    expect(() =>
      validarPayloadAdmin({
        cuit_emisor: '20123456786',
        punto_venta: 2,
        razon_social: 'Alpha SRL',
        domicilio_comercial: 'Av 100',
        condicion_iva: 'MONOTRIBUTO',
        credencial_id: SHARED_CRED,
        certificado_sha256: SHARED_SHA,
        revision: 0,
        habilitado: true,
      }),
    ).toThrow('FISCAL_PROD_REVISION_INVALIDA')
  })
})

describe('FiscalProductionAdminTab (/admin Gestión Fiscal ARCA Multi-Tenant)', () => {
  it('lista comercios, impide habilitar sin certificado delegado y habilita 2 comercios compartiendo mismo cert SaaS', async () => {
    responderRpc('listar_fichas_fiscales_produccion_admin', {
      data: [
        fichaAdmin(),
        fichaAdmin({
          kiosco_id: KIOSCO_B,
          nombre_kiosco: 'Comercio Beta',
          existe: false,
          cuit_emisor: null,
          punto_venta: null,
          razon_social: null,
          domicilio_comercial: null,
          condicion_iva: null,
        }),
      ],
      error: null,
    })

    responderRpc('gestionar_ficha_fiscal_produccion_admin', {
      data: fichaAdmin({ credencial_id: SHARED_CRED, certificado_sha256: SHARED_SHA, habilitado: true }),
      error: null,
    })

    render(<FiscalProductionAdminTab />)

    expect(await screen.findByText('Comercio Alpha')).toBeTruthy()
    expect(screen.getByText('Comercio Beta')).toBeTruthy()

    // Abrir editor de Comercio Alpha e intentar habilitar SIN certificado delegado -> bloqueado fail-closed
    const botones = screen.getAllByRole('button', { name: 'Gestionar Ficha' })
    fireEvent.click(botones[0])

    expect(screen.queryByLabelText(/clave privada/i)).toBeNull()
    fireEvent.click(screen.getByLabelText('Habilitar comercio para ARCA Producción'))
    fireEvent.click(screen.getByRole('button', { name: 'Guardar Ficha Fiscal' }))

    expect(await screen.findByRole('alert')).toBeTruthy()
    expect(llamadasRpcA('gestionar_ficha_fiscal_produccion_admin')).toHaveLength(0)

    // Completar referencias del certificado SaaS delegado compartido y guardar Comercio Alpha
    fireEvent.change(screen.getByRole('textbox', { name: 'Credencial ID (UUID)' }), { target: { value: SHARED_CRED } })
    fireEvent.change(screen.getByRole('textbox', { name: 'Huella Certificado SHA-256 (64 hex)' }), { target: { value: SHARED_SHA } })
    fireEvent.click(screen.getByRole('button', { name: 'Guardar Ficha Fiscal' }))

    await waitFor(() => expect(llamadasRpcA('gestionar_ficha_fiscal_produccion_admin')).toHaveLength(1))
    expect(llamadasRpcA('gestionar_ficha_fiscal_produccion_admin')[0].args).toMatchObject({
      p_kiosco_id: KIOSCO_A,
      p_datos: expect.objectContaining({
        credencial_id: SHARED_CRED,
        certificado_sha256: SHARED_SHA,
        habilitado: true,
      }),
    })

    // Habilitar Comercio Beta (EXENTO) compartiendo el mismo certificado SaaS delegado
    const botonesActualizados = screen.getAllByRole('button', { name: 'Gestionar Ficha' })
    fireEvent.click(botonesActualizados[1])
    fireEvent.change(screen.getByRole('textbox', { name: 'CUIT Emisor *' }), { target: { value: '30500001735' } })
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Punto de Venta *' }), { target: { value: '12' } })
    fireEvent.change(screen.getByLabelText('Condición frente al IVA *'), { target: { value: 'EXENTO' } })
    fireEvent.change(screen.getByRole('textbox', { name: 'Razón Social *' }), { target: { value: 'Asociación Beta Exenta' } })
    fireEvent.change(screen.getByRole('textbox', { name: 'Domicilio Comercial *' }), { target: { value: 'Calle Falsa 200' } })
    fireEvent.change(screen.getByRole('textbox', { name: 'Credencial ID (UUID)' }), { target: { value: SHARED_CRED } })
    fireEvent.change(screen.getByRole('textbox', { name: 'Huella Certificado SHA-256 (64 hex)' }), { target: { value: SHARED_SHA } })
    fireEvent.click(screen.getByLabelText('Habilitar comercio para ARCA Producción'))
    fireEvent.click(screen.getByRole('button', { name: 'Guardar Ficha Fiscal' }))

    await waitFor(() => expect(llamadasRpcA('gestionar_ficha_fiscal_produccion_admin')).toHaveLength(2))
    expect(llamadasRpcA('gestionar_ficha_fiscal_produccion_admin')[1].args).toMatchObject({
      p_kiosco_id: KIOSCO_B,
      p_datos: expect.objectContaining({
        cuit_emisor: '30500001735',
        condicion_iva: 'EXENTO',
        credencial_id: SHARED_CRED,
        certificado_sha256: SHARED_SHA,
        habilitado: true,
      }),
    })
  })

  it('degrada limpiamente cuando la migración 004 aún no está aplicada en la BD', async () => {
    responderRpc('listar_fichas_fiscales_produccion_admin', {
      data: null,
      error: { code: '42883', message: 'function public.listar_fichas_fiscales_produccion_admin() does not exist' },
    })

    render(<FiscalProductionAdminTab />)

    expect(
      (await screen.findAllByRole('status')).some((el) => el.textContent?.includes('004')),
    ).toBe(true)
  })
})
