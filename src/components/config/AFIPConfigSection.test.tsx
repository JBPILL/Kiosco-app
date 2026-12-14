import { beforeEach, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { validarCUIT } from '../../lib/cuitUtils'

const mocks = vi.hoisted(() => ({
  save: vi.fn(),
  load: vi.fn(),
  moduloDisponible: true,
  avisoDisponibilidad: null as string | null,
  usuario: { rol: 'DUEÑO', es_superadmin: false },
  config: {
    existe: false,
    habilitado: false,
    cuit: '20123456786',
    razon_social: 'Ensayo SRL',
    domicilio_comercial: 'Av. Siempre Viva 742',
    condicion_iva: 'MONOTRIBUTO',
    punto_venta: 2,
    iibb: '',
    inicio_actividades: '',
    entorno: 'PRODUCCION',
    certificado_delegado_vinculado: false,
    updated_at: null,
  },
}))

vi.mock('../../stores/afipStore', () => ({
  useAFIPStore: () => ({
    config: mocks.config,
    cargarConfiguracion: mocks.load,
    guardarConfiguracion: mocks.save,
    cargando: false,
    guardando: false,
    moduloDisponible: mocks.moduloDisponible,
    avisoDisponibilidad: mocks.avisoDisponibilidad,
    ultimoError: null,
  }),
  validarCUIT: (v: string) => validarCUIT(v),
}))

vi.mock('../../stores/authStore', () => ({
  useAuthStore: () => ({ usuario: mocks.usuario }),
}))

import { AFIPConfigSection } from './AFIPConfigSection'

beforeEach(() => {
  mocks.save.mockReset()
  mocks.save.mockResolvedValue(true)
  mocks.load.mockReset()
  mocks.moduloDisponible = true
  mocks.avisoDisponibilidad = null
  mocks.usuario = { rol: 'DUEÑO', es_superadmin: false }
  Object.assign(mocks.config, {
    existe: false,
    habilitado: false,
    cuit: '20123456786',
    razon_social: 'Ensayo SRL',
    domicilio_comercial: 'Av. Siempre Viva 742',
    condicion_iva: 'MONOTRIBUTO',
    punto_venta: 2,
    iibb: '',
    inicio_actividades: '',
    entorno: 'PRODUCCION',
    certificado_delegado_vinculado: false,
    updated_at: null,
  })
})

it('guía el ingreso día/mes/año, soporta EXENTO y guarda una ficha fiscal válida sin auto-habilitación ni claves privadas', () => {
  render(<AFIPConfigSection />)

  expect(screen.queryByRole('switch')).toBeNull()
  expect(screen.queryByText(/Emitir comprobante de prueba/i)).toBeNull()
  expect(screen.queryByLabelText(/clave privada/i)).toBeNull()
  expect(screen.queryByLabelText(/certificado \.crt/i)).toBeNull()

  const selectIva = screen.getByLabelText('Condición frente al IVA *') as HTMLSelectElement
  fireEvent.change(selectIva, { target: { value: 'EXENTO' } })
  expect(selectIva.value).toBe('EXENTO')

  const inputFecha = screen.getByRole('textbox', { name: 'Fecha Inicio de Actividades' })
  expect(inputFecha.getAttribute('placeholder')).toBe('dd/mm/aaaa')
  fireEvent.change(inputFecha, { target: { value: '20102026' } })
  expect((inputFecha as HTMLInputElement).value).toBe('20/10/2026')

  fireEvent.click(screen.getByRole('button', { name: 'Guardar configuración fiscal' }))
  expect(mocks.save).toHaveBeenCalledWith(
    expect.objectContaining({
      cuit: '20123456786',
      punto_venta: 2,
      condicion_iva: 'EXENTO',
      razon_social: 'Ensayo SRL',
      domicilio_comercial: 'Av. Siempre Viva 742',
      inicio_actividades: '20/10/2026',
    }),
  )
})

it('muestra error y no guarda si la fecha calendario o el CUIT mod-11 son inválidos', () => {
  render(<AFIPConfigSection />)

  const inputFecha = screen.getByRole('textbox', { name: 'Fecha Inicio de Actividades' })
  fireEvent.change(inputFecha, { target: { value: '31022026' } })
  fireEvent.blur(inputFecha)
  expect(screen.getByText('Ingresá una fecha válida con formato dd/mm/aaaa.')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Guardar configuración fiscal' }))
  expect(mocks.save).not.toHaveBeenCalled()

  fireEvent.change(inputFecha, { target: { value: '' } })
  const inputCuit = screen.getByRole('textbox', { name: 'CUIT Emisor *' })
  fireEvent.change(inputCuit, { target: { value: '20123456789' } })
  fireEvent.click(screen.getByRole('button', { name: 'Guardar configuración fiscal' }))
  expect(mocks.save).not.toHaveBeenCalled()
})

it('bloquea CUIT, Punto de Venta y Condición IVA cuando habilitado=true y permite editar identidad comercial', () => {
  mocks.config.habilitado = true
  mocks.config.certificado_delegado_vinculado = true

  render(<AFIPConfigSection />)

  expect((screen.getByRole('textbox', { name: 'CUIT Emisor *' }) as HTMLInputElement).disabled).toBe(true)
  expect((screen.getByRole('spinbutton', { name: 'Punto de Venta *' }) as HTMLInputElement).disabled).toBe(true)
  expect((screen.getByLabelText('Condición frente al IVA *') as HTMLSelectElement).disabled).toBe(true)
  expect(screen.getByText(/Campos fiscales bloqueados:/i)).toBeTruthy()

  const inputRazon = screen.getByRole('textbox', { name: 'Razón Social *' }) as HTMLInputElement
  expect(inputRazon.disabled).toBe(false)
  fireEvent.change(inputRazon, { target: { value: 'Ensayo Actualizado SRL' } })
  fireEvent.click(screen.getByRole('button', { name: 'Guardar configuración fiscal' }))

  expect(mocks.save).toHaveBeenCalledWith({
    razon_social: 'Ensayo Actualizado SRL',
    domicilio_comercial: 'Av. Siempre Viva 742',
    iibb: '',
    inicio_actividades: '',
  })
})

it('degrada limpiamente cuando la migración 004 todavía no está disponible', () => {
  mocks.moduloDisponible = false
  mocks.avisoDisponibilidad = 'La migración fiscal de Producción (004) todavía no está aplicada.'

  render(<AFIPConfigSection />)

  expect(screen.getByRole('status').textContent).toContain('004')
  expect((screen.getByRole('button', { name: 'Guardar configuración fiscal' }) as HTMLButtonElement).disabled).toBe(true)
})
