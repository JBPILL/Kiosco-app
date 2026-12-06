import { supabase } from './supabase'
import { limpiarDocumento, validarCUIT } from './cuitUtils'
import { normalizarFechaInicioActividades } from './afipFecha'
import type {
  CondicionIva,
  FichaFiscalProduccionAdmin,
  FichaFiscalProduccionDueno,
  GestionarFichaFiscalAdminPayload,
  GuardarFichaFiscalDuenoPayload,
} from '../types/afip'

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const SHA256_REGEX = /^[0-9a-f]{64}$/i
const CONDICIONES_IVA_VALIDAS: readonly CondicionIva[] = ['MONOTRIBUTO', 'RESPONSABLE_INSCRIPTO', 'EXENTO']

export interface ResultadoLecturaDueno {
  disponible: boolean
  ficha: FichaFiscalProduccionDueno | null
  motivo?: string
}

export interface ResultadoListadoAdmin {
  disponible: boolean
  fichas: FichaFiscalProduccionAdmin[]
  motivo?: string
}

export function esModuloFiscalProduccionActivo(): boolean {
  return import.meta.env.VITE_KIOSKO_ARCA_PRODUCCION_CONFIG !== 'false'
}

export function esCondicionIvaValida(valor: unknown): valor is CondicionIva {
  return typeof valor === 'string' && CONDICIONES_IVA_VALIDAS.includes(valor as CondicionIva)
}

export function esErrorMigracionNoAplicada(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false
  const e = err as { code?: unknown; message?: unknown; details?: unknown }
  const code = typeof e.code === 'string' ? e.code : ''
  const msg = typeof e.message === 'string' ? e.message.toLowerCase() : ''
  return (
    code === '42883' ||
    code === 'PGRST202' ||
    msg.includes('could not find the function') ||
    msg.includes('does not exist')
  )
}

/** Convierte YYYYMMDD, YYYY-MM-DD o dd/mm/aaaa a dd/mm/aaaa para mostrar en formularios. */
export function fechaInicioADisplay(valor: string | null | undefined): string {
  const txt = (valor ?? '').trim()
  if (!txt) return ''
  if (/^\d{8}$/.test(txt)) {
    const iso = `${txt.slice(0, 4)}-${txt.slice(4, 6)}-${txt.slice(6, 8)}`
    try {
      return normalizarFechaInicioActividades(iso)
    } catch {
      return ''
    }
  }
  try {
    return normalizarFechaInicioActividades(txt)
  } catch {
    return txt
  }
}

/** Convierte dd/mm/aaaa, YYYY-MM-DD o YYYYMMDD a YYYYMMDD canónico para SQL (o null si está vacío). */
export function fechaInicioASql(valor: string | null | undefined): string | null {
  const txt = (valor ?? '').trim()
  if (!txt) return null
  const display = /^\d{8}$/.test(txt)
    ? normalizarFechaInicioActividades(`${txt.slice(0, 4)}-${txt.slice(4, 6)}-${txt.slice(6, 8)}`)
    : normalizarFechaInicioActividades(txt)
  const [dd, mm, yyyy] = display.split('/')
  return `${yyyy}${mm}${dd}`
}

export function traducirErrorFichaFiscal(err: unknown): string {
  const raw = err instanceof Error
    ? err.message
    : err && typeof err === 'object' && 'message' in err && typeof (err as { message?: unknown }).message === 'string'
      ? (err as { message: string }).message
      : 'No se pudo procesar la ficha fiscal.'

  if (raw.includes('FISCAL_PROD_CAMPO_BLOQUEADO_HABILITADO:cuit_emisor')) {
    return 'El CUIT Emisor está bloqueado porque la ficha fiscal ya está habilitada. Solicitá el cambio a Soporte / SuperAdmin.'
  }
  if (raw.includes('FISCAL_PROD_CAMPO_BLOQUEADO_HABILITADO:punto_venta')) {
    return 'El Punto de Venta está bloqueado porque la ficha fiscal ya está habilitada. Solicitá el cambio a Soporte / SuperAdmin.'
  }
  if (raw.includes('FISCAL_PROD_CAMPO_BLOQUEADO_HABILITADO:condicion_iva')) {
    return 'La Condición frente al IVA está bloqueada porque la ficha fiscal ya está habilitada. Solicitá el cambio a Soporte / SuperAdmin.'
  }
  if (raw.includes('FISCAL_PROD_DUENO_CAMPO_RESERVADO')) {
    return 'La habilitación fiscal y las referencias del certificado SaaS delegado solo pueden ser gestionadas por SuperAdmin.'
  }
  if (raw.includes('FISCAL_PROD_HABILITACION_SIN_CERTIFICADO')) {
    return 'No se puede habilitar el comercio sin vincular las referencias del certificado SaaS delegado (credencial_id y certificado_sha256).'
  }
  if (raw.includes('FISCAL_PROD_HABILITACION_INCOMPLETA')) {
    return 'Faltan datos obligatorios para habilitar la facturación electrónica en Producción.'
  }
  if (raw.includes('FISCAL_PROD_CUIT_INVALIDO')) {
    return 'El CUIT Emisor no es válido según el dígito verificador Módulo 11 de ARCA.'
  }
  if (raw.includes('FISCAL_PROD_PUNTO_VENTA_INVALIDO')) {
    return 'El Punto de Venta debe ser un entero entre 1 y 99998.'
  }
  if (raw.includes('FISCAL_PROD_CONDICION_IVA_INVALIDA')) {
    return 'Seleccioná una Condición frente al IVA válida (Monotributo, Responsable Inscripto o Exento).'
  }
  if (raw.includes('FISCAL_PROD_RAZON_SOCIAL_INVALIDA')) {
    return 'La Razón Social debe tener entre 2 y 160 caracteres.'
  }
  if (raw.includes('FISCAL_PROD_DOMICILIO_INVALIDO')) {
    return 'El Domicilio Comercial debe tener entre 3 y 240 caracteres.'
  }
  if (raw.includes('FISCAL_PROD_INGRESOS_BRUTOS_INVALIDO')) {
    return 'Ingresos Brutos debe quedar vacío o tener entre 2 y 60 caracteres.'
  }
  if (raw.includes('FISCAL_PROD_FECHA_INICIO_INVALIDA')) {
    return 'Ingresá una fecha de Inicio de Actividades válida con formato dd/mm/aaaa.'
  }
  if (raw.includes('FISCAL_PROD_CREDENCIAL_ID_INVALIDA')) {
    return 'El ID de credencial del certificado delegado debe ser un UUID válido.'
  }
  if (raw.includes('FISCAL_PROD_CERTIFICADO_SHA256_INVALIDO')) {
    return 'La huella SHA-256 del certificado delegado debe tener exactamente 64 caracteres hexadecimales.'
  }
  if (raw.includes('FISCAL_PROD_REVISION_INVALIDA')) {
    return 'La revisión del certificado delegado debe ser un entero mayor o igual a 1.'
  }
  if (raw.includes('Solo el Dueño activo') || raw.includes('Administración comercial no autorizada')) {
    return raw
  }
  return raw
}

export function validarPayloadDueno(
  payload: GuardarFichaFiscalDuenoPayload,
  habilitadoActual: boolean,
): Record<string, unknown> {
  const razon = payload.razon_social.trim()
  if (razon.length < 2 || razon.length > 160) {
    throw new Error('FISCAL_PROD_RAZON_SOCIAL_INVALIDA')
  }
  const domicilio = payload.domicilio_comercial.trim()
  if (domicilio.length < 3 || domicilio.length > 240) {
    throw new Error('FISCAL_PROD_DOMICILIO_INVALIDO')
  }
  const iibb = (payload.ingresos_brutos ?? '').trim()
  if (iibb.length > 0 && (iibb.length < 2 || iibb.length > 60)) {
    throw new Error('FISCAL_PROD_INGRESOS_BRUTOS_INVALIDO')
  }
  const inicioSql = fechaInicioASql(payload.inicio_actividades)

  const datos: Record<string, unknown> = {
    razon_social: razon,
    domicilio_comercial: domicilio,
    ingresos_brutos: iibb || null,
    inicio_actividades: inicioSql,
  }

  if (!habilitadoActual) {
    const cuit = limpiarDocumento(payload.cuit_emisor)
    if (!validarCUIT(cuit)) {
      throw new Error('FISCAL_PROD_CUIT_INVALIDO')
    }
    const pv = Number(payload.punto_venta)
    if (!Number.isInteger(pv) || pv < 1 || pv > 99998) {
      throw new Error('FISCAL_PROD_PUNTO_VENTA_INVALIDO')
    }
    if (!esCondicionIvaValida(payload.condicion_iva)) {
      throw new Error('FISCAL_PROD_CONDICION_IVA_INVALIDA')
    }
    datos.cuit_emisor = cuit
    datos.punto_venta = pv
    datos.condicion_iva = payload.condicion_iva
  }

  return datos
}

export function validarPayloadAdmin(payload: GestionarFichaFiscalAdminPayload): Record<string, unknown> {
  const cuit = limpiarDocumento(payload.cuit_emisor)
  if (!validarCUIT(cuit)) {
    throw new Error('FISCAL_PROD_CUIT_INVALIDO')
  }
  const pv = Number(payload.punto_venta)
  if (!Number.isInteger(pv) || pv < 1 || pv > 99998) {
    throw new Error('FISCAL_PROD_PUNTO_VENTA_INVALIDO')
  }
  const razon = payload.razon_social.trim()
  if (razon.length < 2 || razon.length > 160) {
    throw new Error('FISCAL_PROD_RAZON_SOCIAL_INVALIDA')
  }
  const domicilio = payload.domicilio_comercial.trim()
  if (domicilio.length < 3 || domicilio.length > 240) {
    throw new Error('FISCAL_PROD_DOMICILIO_INVALIDO')
  }
  if (!esCondicionIvaValida(payload.condicion_iva)) {
    throw new Error('FISCAL_PROD_CONDICION_IVA_INVALIDA')
  }
  const iibb = (payload.ingresos_brutos ?? '').trim()
  if (iibb.length > 0 && (iibb.length < 2 || iibb.length > 60)) {
    throw new Error('FISCAL_PROD_INGRESOS_BRUTOS_INVALIDO')
  }
  const inicioSql = fechaInicioASql(payload.inicio_actividades)

  const credId = (payload.credencial_id ?? '').trim() || null
  if (credId && !UUID_REGEX.test(credId)) {
    throw new Error('FISCAL_PROD_CREDENCIAL_ID_INVALIDA')
  }

  const certSha = (payload.certificado_sha256 ?? '').trim().toLowerCase() || null
  if (certSha && !SHA256_REGEX.test(certSha)) {
    throw new Error('FISCAL_PROD_CERTIFICADO_SHA256_INVALIDO')
  }

  const revision = Number(payload.revision)
  if (!Number.isInteger(revision) || revision < 1) {
    throw new Error('FISCAL_PROD_REVISION_INVALIDA')
  }

  const habilitado = Boolean(payload.habilitado)
  if (habilitado) {
    if (!credId) {
      throw new Error('FISCAL_PROD_HABILITACION_SIN_CERTIFICADO:credencial_id')
    }
    if (!certSha) {
      throw new Error('FISCAL_PROD_HABILITACION_SIN_CERTIFICADO:certificado_sha256')
    }
  }

  return {
    cuit_emisor: cuit,
    punto_venta: pv,
    razon_social: razon,
    domicilio_comercial: domicilio,
    condicion_iva: payload.condicion_iva,
    ingresos_brutos: iibb || null,
    inicio_actividades: inicioSql,
    credencial_id: credId,
    certificado_sha256: certSha,
    revision,
    habilitado,
  }
}

export async function leerFichaFiscalProduccionDueno(): Promise<ResultadoLecturaDueno> {
  if (!esModuloFiscalProduccionActivo()) {
    return {
      disponible: false,
      ficha: null,
      motivo: 'El módulo de ficha fiscal de Producción está desactivado por configuración de entorno.',
    }
  }

  const { data, error } = await supabase.rpc('leer_ficha_fiscal_produccion_dueno')
  if (error) {
    if (esErrorMigracionNoAplicada(error)) {
      return {
        disponible: false,
        ficha: null,
        motivo: 'La migración fiscal de Producción (004) todavía no está aplicada en la base de datos conectada.',
      }
    }
    throw new Error(traducirErrorFichaFiscal(error))
  }

  if (!data || typeof data !== 'object') {
    return { disponible: true, ficha: null }
  }

  return {
    disponible: true,
    ficha: data as FichaFiscalProduccionDueno,
  }
}

export async function guardarFichaFiscalProduccionDueno(
  payload: GuardarFichaFiscalDuenoPayload,
  habilitadoActual: boolean,
): Promise<FichaFiscalProduccionDueno> {
  if (!esModuloFiscalProduccionActivo()) {
    throw new Error('El módulo de ficha fiscal de Producción está desactivado por configuración de entorno.')
  }

  const pDatos = validarPayloadDueno(payload, habilitadoActual)
  const { data, error } = await supabase.rpc('guardar_ficha_fiscal_produccion_dueno', {
    p_datos: pDatos,
  })

  if (error) {
    if (esErrorMigracionNoAplicada(error)) {
      throw new Error('La migración fiscal de Producción (004) todavía no está aplicada en la base de datos.')
    }
    throw new Error(traducirErrorFichaFiscal(error))
  }

  return data as FichaFiscalProduccionDueno
}

export async function listarFichasFiscalesProduccionAdmin(): Promise<ResultadoListadoAdmin> {
  if (!esModuloFiscalProduccionActivo()) {
    return {
      disponible: false,
      fichas: [],
      motivo: 'El módulo de ficha fiscal de Producción está desactivado por configuración de entorno.',
    }
  }

  const { data, error } = await supabase.rpc('listar_fichas_fiscales_produccion_admin')
  if (error) {
    if (esErrorMigracionNoAplicada(error)) {
      return {
        disponible: false,
        fichas: [],
        motivo: 'La migración fiscal de Producción (004) todavía no está aplicada en la base de datos conectada.',
      }
    }
    throw new Error(traducirErrorFichaFiscal(error))
  }

  return {
    disponible: true,
    fichas: Array.isArray(data) ? (data as FichaFiscalProduccionAdmin[]) : [],
  }
}

export async function gestionarFichaFiscalProduccionAdmin(
  kioscoId: string,
  payload: GestionarFichaFiscalAdminPayload,
): Promise<FichaFiscalProduccionDueno & {
  credencial_id: string | null
  certificado_sha256: string | null
  revision: number
}> {
  if (!esModuloFiscalProduccionActivo()) {
    throw new Error('El módulo de ficha fiscal de Producción está desactivado por configuración de entorno.')
  }
  if (!kioscoId || !UUID_REGEX.test(kioscoId)) {
    throw new Error('El identificador del comercio no es válido.')
  }

  const pDatos = validarPayloadAdmin(payload)
  const { data, error } = await supabase.rpc('gestionar_ficha_fiscal_produccion_admin', {
    p_kiosco_id: kioscoId,
    p_datos: pDatos,
  })

  if (error) {
    if (esErrorMigracionNoAplicada(error)) {
      throw new Error('La migración fiscal de Producción (004) todavía no está aplicada en la base de datos.')
    }
    throw new Error(traducirErrorFichaFiscal(error))
  }

  return data as FichaFiscalProduccionDueno & {
    credencial_id: string | null
    certificado_sha256: string | null
    revision: number
  }
}
