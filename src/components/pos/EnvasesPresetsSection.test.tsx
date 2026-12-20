// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ENVASES_PRESETS, normalizarNombreEnvase } from '../../lib/envasesPresets'

const mocks = vi.hoisted(() => ({
  rol: 'DUEÑO',
  cargar: vi.fn(),
  envase: vi.fn(),
  entregar: vi.fn(),
  movimientos: vi.fn(),
  agregar: vi.fn(),
}))

vi.mock('../../stores/authStore', () => ({
  useAuthStore: (selector: (s: unknown) => unknown) =>
    selector({ usuario: { id: 'uid', kiosco_id: 'kid', rol: mocks.rol, activo: true } }),
}))
vi.mock('../../stores/cajaStore', () => ({
  useCajaStore: { getState: () => ({ sesionActiva: { id: 'caja', kiosco_id: 'kid' } }) },
}))
vi.mock('../../stores/cartStore', () => ({
  useCartStore: { getState: () => ({ agregarDevolucionEnvase: mocks.agregar, tabActivaId: 'tab', cobrosBloqueados: {} }) },
}))
vi.mock('../../lib/envasesData', () => ({ cargarEnvasesCompartidos: mocks.cargar }))
vi.mock('../../lib/pilotOperationHistory', () => ({
  cargarMovimientosEnvases: mocks.movimientos,
}))
vi.mock('../../lib/pilotOperationClient', () => ({
  contextoOperacionPiloto: () => ({ usuarioId: 'uid', kioscoId: 'kid', authId: 'auth' }),
  ejecutarOperacionEnvase: mocks.envase,
  confirmarEntregaPiloto: mocks.entregar,
}))

import { EnvasesOperativosModal } from './EnvasesOperativosModal'

beforeEach(() => {
  vi.clearAllMocks()
  mocks.rol = 'DUEÑO'
  mocks.movimientos.mockResolvedValue([])
  mocks.cargar.mockResolvedValue([])
  mocks.envase.mockResolvedValue({ id: 'op', stock_vacios: 0, precio: 2000 })
})

describe('Envases precargados y UX compacta en EnvasesOperativosModal', () => {
  it('normaliza nombres ignorando mayúsculas, tildes y espacios múltiples', () => {
    expect(normalizarNombreEnvase('  Cajón / Esqueleto   Cerveza (x12) ')).toBe(
      normalizarNombreEnvase('cajon / esqueleto cerveza (x12)'),
    )
    expect(normalizarNombreEnvase('Sifón de Soda Retornable')).toBe(
      normalizarNombreEnvase('SIFON DE SODA RETORNABLE'),
    )
    expect(ENVASES_PRESETS).toHaveLength(9)
  })

  it('renderiza las 9 plantillas en Tipos y precios, detecta duplicados sin tildes/mayúsculas y permite editar precio antes de habilitar individualmente', async () => {
    const listaActual = [
      {
        id: 'ya-1',
        nombre: 'SIFON DE SODA RETORNABLE',
        precio: 1600,
        activo: true,
        stockVacios: 3,
        pendientes: 0,
      },
    ]
    mocks.cargar.mockImplementation(async () => [...listaActual])
    mocks.envase.mockImplementation(async (_ctx, sol) => {
      listaActual.push({
        id: sol.tipoId,
        nombre: sol.datos.nombre,
        precio: sol.datos.precio,
        activo: true,
        stockVacios: 0,
        pendientes: 0,
      })
      return { id: sol.id, stock_vacios: 0, precio: sol.datos.precio }
    })

    render(<EnvasesOperativosModal administracion isOpen onClose={vi.fn()} />)
    fireEvent.click(await screen.findByRole('tab', { name: 'Tipos y precios' }))

    // Abrir sección de precargados
    fireEvent.click(screen.getByText('Envases precargados (habilitación rápida)'))
    const items = screen.getAllByRole('listitem')
    expect(items).toHaveLength(9)

    // El duplicado por nombre normalizado figura como "Ya habilitado" y su checkbox está deshabilitado
    expect(screen.getByText('Ya habilitado')).toBeTruthy()
    expect(
      (screen.getByLabelText('Seleccionar Sifón de Soda Retornable') as HTMLInputElement).disabled,
    ).toBe(true)

    // Editar precio sugerido de Coca-Cola Retornable 2L / 2.25L y habilitar individualmente
    const inputPrecio = screen.getByLabelText('Precio sugerido Coca-Cola Retornable 2L / 2.25L')
    expect((inputPrecio as HTMLInputElement).value).toBe('2000')
    fireEvent.change(inputPrecio, { target: { value: '2350' } })
    fireEvent.click(screen.getByRole('button', { name: 'Habilitar Coca-Cola Retornable 2L / 2.25L' }))

    await waitFor(() => expect(mocks.envase).toHaveBeenCalledOnce())
    expect(mocks.envase.mock.calls[0][1]).toMatchObject({
      version: 1,
      accion: 'CONFIGURAR_TIPO',
      datos: {
        nombre: 'Coca-Cola Retornable 2L / 2.25L',
        precio: 2350,
        activo: true,
      },
    })

    // Tras recarga automática, ahora hay 2 marcados como "Ya habilitado"
    await waitFor(() => expect(screen.getAllByText('Ya habilitado')).toHaveLength(2))
  })

  it('permite seleccionar múltiples plantillas y habilitarlas en lote con Habilitar seleccionados', async () => {
    const listaActual: Array<{
      id: string
      nombre: string
      precio: number
      activo: boolean
      stockVacios: number
      pendientes: number
    }> = []
    mocks.cargar.mockImplementation(async () => [...listaActual])
    mocks.envase.mockImplementation(async (_ctx, sol) => {
      listaActual.push({
        id: sol.tipoId,
        nombre: sol.datos.nombre,
        precio: sol.datos.precio,
        activo: true,
        stockVacios: 0,
        pendientes: 0,
      })
      return { id: sol.id, stock_vacios: 0, precio: sol.datos.precio }
    })

    render(<EnvasesOperativosModal administracion isOpen onClose={vi.fn()} />)
    fireEvent.click(await screen.findByRole('tab', { name: 'Tipos y precios' }))

    fireEvent.click(screen.getByLabelText('Seleccionar Bidón de Agua Retornable'))
    fireEvent.click(screen.getByLabelText('Seleccionar Cajón / Esqueleto Cerveza (x12)'))

    const btnLote = screen.getByRole('button', { name: 'Habilitar seleccionados (2)' })
    expect(btnLote.hasAttribute('disabled')).toBe(false)
    fireEvent.click(btnLote)

    await waitFor(() => expect(mocks.envase).toHaveBeenCalledTimes(2))
    expect(mocks.envase.mock.calls[0][1].datos).toEqual({
      nombre: 'Cajón / Esqueleto Cerveza (x12)',
      precio: 8000,
      activo: true,
    })
    expect(mocks.envase.mock.calls[1][1].datos).toEqual({
      nombre: 'Bidón de Agua Retornable',
      precio: 4000,
      activo: true,
    })
    await waitFor(() => expect(screen.getAllByText('Ya habilitado')).toHaveLength(2))
  })

  it('en Recibir Envases Retornables sin tipos configurados ofrece acceso directo a Tipos y precios al Dueño y lo oculta al Cajero', async () => {
    // Caso Dueño: muestra botón y cambia a Depósito -> Tipos y precios
    const { unmount } = render(<EnvasesOperativosModal isOpen onClose={vi.fn()} />)
    const btnAcceso = await screen.findByRole('button', {
      name: 'Habilitar envases en Tipos y precios',
    })
    fireEvent.click(btnAcceso)
    expect(await screen.findByRole('tab', { name: 'Tipos y precios' })).toBeTruthy()
    expect(screen.getByText('Envases precargados (habilitación rápida)')).toBeTruthy()
    unmount()

    // Caso Cajero: muestra aviso pero no el botón de configuración
    mocks.rol = 'CAJERO'
    render(<EnvasesOperativosModal isOpen onClose={vi.fn()} />)
    expect(await screen.findByText('No hay tipos de envase configurados.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Habilitar envases en Tipos y precios' })).toBeNull()
  })

  it('Depósito de envases muestra mini KPIs, pill Inactivo y delta de conteo en vivo', async () => {
    mocks.cargar.mockResolvedValue([
      { id: 't1', nombre: 'Coca-Cola Retornable 2L', precio: 2000, activo: true, stockVacios: 10, pendientes: 2 },
      { id: 't2', nombre: 'Sifón viejo', precio: 1500, activo: false, stockVacios: 3, pendientes: 1 },
    ])
    render(<EnvasesOperativosModal administracion isOpen onClose={vi.fn()} />)

    const inputConteo = await screen.findByLabelText('Vacíos contados')
    expect(screen.getByText('Tipos activos')).toBeTruthy()
    expect(screen.getByText('Vacíos en depósito')).toBeTruthy()
    expect(screen.getByText('Inactivo')).toBeTruthy()
    expect(screen.getByText('Sin cambios')).toBeTruthy()

    fireEvent.change(inputConteo, { target: { value: '14' } })
    expect(screen.getByText('+4')).toBeTruthy()

    fireEvent.change(inputConteo, { target: { value: '7' } })
    expect(screen.getByText('-3')).toBeTruthy()
  })
})
