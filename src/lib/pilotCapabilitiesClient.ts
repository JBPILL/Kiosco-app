import { supabase } from './supabase'
import { esErrorMigracionNoAplicada } from './fiscalProductionProfileClient'
import type { RubroComercio } from '../types/database'

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export interface CapacidadesPilotoDueno {
  kiosco_id: string
  envases: boolean
  devoluciones_efectivo: boolean
  updated_at: string | null
}

export interface CapacidadPilotoComercioAdmin {
  kiosco_id: string
  nombre_kiosco: string
  rubro?: RubroComercio | null
  estado_comercial: string
  envases: boolean
  devoluciones_efectivo: boolean
  envases_visual_activo: boolean
  updated_at: string | null
}

export interface ResultadoLecturaCapacidadesDueno {
  disponible: boolean
  capacidades: CapacidadesPilotoDueno | null
  motivo?: string
}

export interface ResultadoListadoCapacidadesAdmin {
  disponible: boolean
  comercios: CapacidadPilotoComercioAdmin[]
  motivo?: string
}

export interface GestionarCapacidadPilotoAdminInput {
  kiosco_id: string
  envases: boolean
  devoluciones_efectivo: boolean
  motivo: string
}

export function traducirErrorCapacidadPiloto(err: unknown): string {
  const raw = err instanceof Error
    ? err.message
    : err && typeof err === 'object' && 'message' in err && typeof (err as { message?: unknown }).message === 'string'
      ? (err as { message: string }).message
      : 'No se pudo procesar la configuración de capacidades operativas.'

  if (raw.includes('CAPACIDAD_PILOTO_MOTIVO_REQUERIDO')) {
    return 'Ingresá un motivo de auditoría de entre 5 y 500 caracteres.'
  }
  if (raw.includes('CAPACIDAD_PILOTO_COMERCIO_NO_ENCONTRADO')) {
    return 'No se encontró el comercio seleccionado.'
  }
  if (raw.includes('CAPACIDAD_PILOTO_PARAMETROS_INVALIDOS')) {
    return 'Los parámetros enviados para la capacidad operativa son inválidos.'
  }
  return raw
}

export async function leerCapacidadesPilotoDueno(): Promise<ResultadoLecturaCapacidadesDueno> {
  const { data, error } = await supabase.rpc('leer_capacidades_piloto_dueno')
  if (error) {
    if (esErrorMigracionNoAplicada(error)) {
      return {
        disponible: false,
        capacidades: null,
        motivo: 'La lectura de capacidades operativas requiere aplicar la migración 006.',
      }
    }
    throw new Error(error.message)
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return { disponible: true, capacidades: null }
  }
  const r = data as Record<string, unknown>
  return {
    disponible: true,
    capacidades: {
      kiosco_id: typeof r.kiosco_id === 'string' ? r.kiosco_id : '',
      envases: r.envases === true,
      devoluciones_efectivo: r.devoluciones_efectivo === true,
      updated_at: typeof r.updated_at === 'string' ? r.updated_at : null,
    },
  }
}

export async function listarCapacidadesPilotoAdmin(): Promise<ResultadoListadoCapacidadesAdmin> {
  const { data, error } = await supabase.rpc('listar_capacidades_piloto_admin')
  if (error) {
    if (esErrorMigracionNoAplicada(error)) {
      return {
        disponible: false,
        comercios: [],
        motivo: 'La gestión de capacidades piloto requiere aplicar la migración 006.',
      }
    }
    throw new Error(error.message)
  }
  if (!Array.isArray(data)) {
    return { disponible: true, comercios: [] }
  }
  return {
    disponible: true,
    comercios: data.map((item) => {
      const r = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>
      return {
        kiosco_id: typeof r.kiosco_id === 'string' ? r.kiosco_id : '',
        nombre_kiosco: typeof r.nombre_kiosco === 'string' ? r.nombre_kiosco : 'Comercio',
        rubro: (typeof r.rubro === 'string' ? r.rubro : null) as RubroComercio | null,
        estado_comercial: typeof r.estado_comercial === 'string' ? r.estado_comercial : 'DESCONOCIDO',
        envases: r.envases === true,
        devoluciones_efectivo: r.devoluciones_efectivo === true,
        envases_visual_activo: r.envases_visual_activo === true,
        updated_at: typeof r.updated_at === 'string' ? r.updated_at : null,
      }
    }),
  }
}

export async function gestionarCapacidadPilotoAdmin(
  input: GestionarCapacidadPilotoAdminInput,
): Promise<CapacidadPilotoComercioAdmin> {
  if (!UUID_REGEX.test(input.kiosco_id)) {
    throw new Error('CAPACIDAD_PILOTO_PARAMETROS_INVALIDOS')
  }
  const motivo = input.motivo.trim()
  if (motivo.length < 5 || motivo.length > 500) {
    throw new Error('CAPACIDAD_PILOTO_MOTIVO_REQUERIDO')
  }
  const { data, error } = await supabase.rpc('gestionar_capacidad_piloto_admin', {
    p_kiosco_id: input.kiosco_id,
    p_envases: Boolean(input.envases),
    p_devoluciones_efectivo: Boolean(input.devoluciones_efectivo),
    p_motivo: motivo,
  })
  if (error || !data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error(error?.message || 'El servidor no confirmó la actualización de capacidades operativas.')
  }
  const r = data as Record<string, unknown>
  return {
    kiosco_id: typeof r.kiosco_id === 'string' ? r.kiosco_id : input.kiosco_id,
    nombre_kiosco: typeof r.nombre_kiosco === 'string' ? r.nombre_kiosco : 'Comercio',
    estado_comercial: 'ACTIVO',
    envases: r.envases === true,
    devoluciones_efectivo: r.devoluciones_efectivo === true,
    envases_visual_activo: true,
    updated_at: typeof r.updated_at === 'string' ? r.updated_at : null,
  }
}
