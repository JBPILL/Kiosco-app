import { beforeEach, expect, it, vi } from 'vitest'
import { actualizarConfiguracionKioscoStrict, cambiarEstadoEmpleadoStrict } from './tenantConfigClient'

const mocks = vi.hoisted(() => ({ rpc: vi.fn() }))
vi.mock('./supabase', () => ({ supabase: { rpc: mocks.rpc } }))

beforeEach(() => {
  mocks.rpc.mockReset()
  localStorage.clear()
})

it('actualizarConfiguracionKioscoStrict reutiliza p_operacion_id ante fallo de transporte y limpia tras confirmación', async () => {
  mocks.rpc
    .mockResolvedValueOnce({ data: null, error: { message: 'timeout' } })
    .mockResolvedValueOnce({ data: { success: true, kiosco: { id: 'k1', nombre: 'Kiosco Norte', direccion: null } }, error: null })
    .mockResolvedValueOnce({ data: { success: true, kiosco: { id: 'k1', nombre: 'Kiosco Norte', direccion: null } }, error: null })

  await expect(
    actualizarConfiguracionKioscoStrict('k1', { nombre: '  Kiosco Norte  ', direccion: '   ', arqueo_ciego_obligatorio: false }),
  ).rejects.toThrow(/timeout/)

  const firstCall = mocks.rpc.mock.calls[0]
  expect(firstCall[0]).toBe('actualizar_configuracion_kiosco_dueno')
  expect(firstCall[1].p_datos).toEqual({
    nombre: 'Kiosco Norte',
    direccion: null,
    arqueo_ciego_obligatorio: false,
  })

  const confirmed = await actualizarConfiguracionKioscoStrict('k1', {
    nombre: '  Kiosco Norte  ',
    direccion: '   ',
    arqueo_ciego_obligatorio: false,
  })
  expect(confirmed).toMatchObject({ id: 'k1', nombre: 'Kiosco Norte' })
  expect(mocks.rpc.mock.calls[1][1]).toEqual(firstCall[1])

  // Subsequent call after confirmation must generate a new p_operacion_id
  await actualizarConfiguracionKioscoStrict('k1', {
    nombre: 'Kiosco Norte',
    direccion: null,
    arqueo_ciego_obligatorio: false,
  })
  expect(mocks.rpc.mock.calls[2][1].p_operacion_id).not.toBe(firstCall[1].p_operacion_id)
})

it('cambiarEstadoEmpleadoStrict preserva idempotencia en desactivación y reactivación de empleados', async () => {
  mocks.rpc
    .mockResolvedValueOnce({ data: null, error: { message: 'network' } })
    .mockResolvedValueOnce({ data: { success: true, usuario: { id: 'u-cajero', activo: false } }, error: null })

  await expect(cambiarEstadoEmpleadoStrict('k1', 'u-cajero', false)).rejects.toThrow(/network/)
  const firstArgs = mocks.rpc.mock.calls[0][1]
  expect(mocks.rpc.mock.calls[0][0]).toBe('cambiar_estado_empleado_comercio')
  expect(firstArgs).toMatchObject({ p_usuario_id: 'u-cajero', p_activo: false })

  const updated = await cambiarEstadoEmpleadoStrict('k1', 'u-cajero', false)
  expect(updated).toMatchObject({ id: 'u-cajero', activo: false })
  expect(mocks.rpc.mock.calls[1][1]).toEqual(firstArgs)
  expect(localStorage.getItem('kioskopos_operaciones_estado_empleado_comercio')).toBeNull()
})
