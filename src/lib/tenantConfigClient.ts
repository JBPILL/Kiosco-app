import { supabase } from './supabase'
import { confirmarOperacionPersistida, obtenerOperacionPersistida } from './operationIdempotency'
import type { CapacidadesOperativas, EquiposComercio, Kiosco, Usuario } from '../types/database'

export interface ActualizarConfiguracionKioscoPayload {
  nombre?: string
  direccion?: string | null
  telefono?: string | null
  capacidades_operativas?: CapacidadesOperativas
  equipos_comercio?: EquiposComercio | null
  arqueo_ciego_obligatorio?: boolean
}

export async function actualizarConfiguracionKioscoStrict(
  kioscoId: string,
  payload: ActualizarConfiguracionKioscoPayload,
): Promise<Kiosco> {
  const datos: Record<string, unknown> = {}
  if (payload.nombre !== undefined) datos.nombre = payload.nombre.trim()
  if (payload.direccion !== undefined) datos.direccion = payload.direccion?.trim() || null
  if (payload.telefono !== undefined) datos.telefono = payload.telefono?.trim() || null
  if (payload.capacidades_operativas !== undefined) datos.capacidades_operativas = payload.capacidades_operativas
  if (payload.equipos_comercio !== undefined) datos.equipos_comercio = payload.equipos_comercio
  if (payload.arqueo_ciego_obligatorio !== undefined) datos.arqueo_ciego_obligatorio = payload.arqueo_ciego_obligatorio

  const identidad = [kioscoId, datos]
  const op = obtenerOperacionPersistida('config_kiosco_dueno', identidad, datos)
  const { data, error } = await supabase.rpc('actualizar_configuracion_kiosco_dueno', {
    p_operacion_id: op.id,
    p_datos: op.solicitud,
  })
  if (error || !data || typeof data !== 'object' || data.success !== true || !data.kiosco) {
    throw new Error(error?.message || 'El servidor no confirmó la actualización de configuración del comercio.')
  }
  confirmarOperacionPersistida('config_kiosco_dueno', identidad)
  return data.kiosco as Kiosco
}

export async function cambiarEstadoEmpleadoStrict(
  kioscoId: string,
  usuarioId: string,
  activo: boolean,
): Promise<Usuario> {
  const identidad = [kioscoId, usuarioId, activo]
  const op = obtenerOperacionPersistida('estado_empleado_comercio', identidad, { usuarioId, activo })
  const { data, error } = await supabase.rpc('cambiar_estado_empleado_comercio', {
    p_operacion_id: op.id,
    p_usuario_id: usuarioId,
    p_activo: activo,
  })
  if (error || !data || typeof data !== 'object' || data.success !== true || !data.usuario) {
    throw new Error(error?.message || 'El servidor no confirmó el cambio de estado del empleado.')
  }
  confirmarOperacionPersistida('estado_empleado_comercio', identidad)
  return data.usuario as Usuario
}
