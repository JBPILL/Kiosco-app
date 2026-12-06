import { create } from 'zustand'
import toast from 'react-hot-toast'
import { useAuthStore } from './authStore'
import { validarCUIT } from '../lib/cuitUtils'
import { ERROR_FACTURACION_FUERA_DE_ALCANCE, kioskoPilotStrictScopeActivo } from '../lib/kioskPilotScope'
import {
  esModuloFiscalProduccionActivo,
  fechaInicioADisplay,
  guardarFichaFiscalProduccionDueno,
  leerFichaFiscalProduccionDueno,
  traducirErrorFichaFiscal,
} from '../lib/fiscalProductionProfileClient'
import type {
  ComprobanteAFIPResult,
  ConfiguracionAFIP,
  FichaFiscalProduccionDueno,
  TipoComprobanteAFIP,
  TipoDocumentoCliente,
} from '../types/afip'

export { validarCUIT }

export interface EmitirFacturaParams {
  ventaId: string
  total: number
  tipoComprobante?: TipoComprobanteAFIP
  tipoDocCliente?: TipoDocumentoCliente
  nroDocCliente?: string
  nombreCliente?: string | null
}

interface AFIPState {
  config: ConfiguracionAFIP | null
  cargando: boolean
  guardando: boolean
  facturando: boolean
  moduloDisponible: boolean
  avisoDisponibilidad: string | null
  ultimoError: string | null

  cargarConfiguracion: () => Promise<ConfiguracionAFIP | null>
  guardarConfiguracion: (nuevaConfig: Partial<ConfiguracionAFIP>) => Promise<boolean>
  emitirFacturaVenta: (params: EmitirFacturaParams) => Promise<ComprobanteAFIPResult | null>
}

function crearConfiguracionBase(razonSocialFallback: string, domicilioFallback: string): ConfiguracionAFIP {
  return {
    existe: false,
    habilitado: false,
    cuit: '',
    razon_social: razonSocialFallback,
    domicilio_comercial: domicilioFallback,
    condicion_iva: 'MONOTRIBUTO',
    punto_venta: 1,
    iibb: '',
    inicio_actividades: '',
    entorno: 'PRODUCCION',
    certificado_delegado_vinculado: false,
    updated_at: null,
  }
}

function mapearFichaAConfiguracion(
  ficha: FichaFiscalProduccionDueno | null,
  razonSocialFallback: string,
  domicilioFallback: string,
): ConfiguracionAFIP {
  if (!ficha || !ficha.existe) {
    return crearConfiguracionBase(razonSocialFallback, domicilioFallback)
  }
  return {
    existe: true,
    habilitado: Boolean(ficha.habilitado),
    cuit: ficha.cuit_emisor || '',
    razon_social: ficha.razon_social || razonSocialFallback,
    domicilio_comercial: ficha.domicilio_comercial || domicilioFallback,
    condicion_iva: ficha.condicion_iva || 'MONOTRIBUTO',
    punto_venta: ficha.punto_venta || 1,
    iibb: ficha.ingresos_brutos || '',
    inicio_actividades: fechaInicioADisplay(ficha.inicio_actividades),
    entorno: 'PRODUCCION',
    certificado_delegado_vinculado: Boolean(ficha.certificado_delegado_vinculado),
    updated_at: ficha.updated_at ?? ficha.actualizado_en ?? null,
  }
}

export const useAFIPStore = create<AFIPState>((set, get) => ({
  config: null,
  cargando: false,
  guardando: false,
  facturando: false,
  moduloDisponible: true,
  avisoDisponibilidad: null,
  ultimoError: null,

  cargarConfiguracion: async () => {
    const { usuario, kiosco } = useAuthStore.getState()
    const kioscoId = usuario?.kiosco_id || kiosco?.id
    if (!kioscoId) {
      set({ config: null, cargando: false, ultimoError: null })
      return null
    }

    const base = crearConfiguracionBase(kiosco?.nombre || '', kiosco?.direccion || '')

    if (!esModuloFiscalProduccionActivo()) {
      const aviso = 'El módulo fiscal ARCA Producción está desactivado por configuración de entorno.'
      set({
        config: base,
        cargando: false,
        moduloDisponible: false,
        avisoDisponibilidad: aviso,
        ultimoError: null,
      })
      return base
    }

    // La RPC leer_ficha_fiscal_produccion_dueno aplica RBAC estricto de Dueño activo.
    // Para cajeros u otros roles en POS degradamos de forma limpia sin generar errores.
    if (usuario?.rol !== 'DUEÑO' || usuario?.es_superadmin) {
      set({
        config: base,
        cargando: false,
        moduloDisponible: true,
        avisoDisponibilidad: null,
        ultimoError: null,
      })
      return base
    }

    set({ cargando: true, ultimoError: null })
    try {
      const resultado = await leerFichaFiscalProduccionDueno()
      if (!resultado.disponible) {
        set({
          config: base,
          cargando: false,
          moduloDisponible: false,
          avisoDisponibilidad: resultado.motivo ?? 'Módulo fiscal no disponible en la base conectada.',
          ultimoError: null,
        })
        return base
      }

      const mapeada = mapearFichaAConfiguracion(
        resultado.ficha,
        kiosco?.nombre || '',
        kiosco?.direccion || '',
      )
      set({
        config: mapeada,
        cargando: false,
        moduloDisponible: true,
        avisoDisponibilidad: null,
        ultimoError: null,
      })
      return mapeada
    } catch (err) {
      const mensaje = traducirErrorFichaFiscal(err)
      set({
        config: base,
        cargando: false,
        moduloDisponible: false,
        avisoDisponibilidad: null,
        ultimoError: mensaje,
      })
      return base
    }
  },

  guardarConfiguracion: async (nuevaConfig) => {
    const { usuario, kiosco } = useAuthStore.getState()
    const kioscoId = usuario?.kiosco_id || kiosco?.id
    if (!kioscoId) return false

    if (usuario?.rol !== 'DUEÑO' || usuario?.es_superadmin) {
      toast.error('Acceso denegado: solo el Dueño activo del comercio puede editar la ficha fiscal desde Configuración.')
      return false
    }

    const actual = get().config ?? crearConfiguracionBase(kiosco?.nombre || '', kiosco?.direccion || '')

    if (nuevaConfig.habilitado === true && !actual.habilitado) {
      toast.error('La habilitación fiscal y la delegación wsfe son gestionadas exclusivamente por SuperAdmin.')
      return false
    }

    if (actual.habilitado) {
      const cuitNuevo = nuevaConfig.cuit !== undefined ? nuevaConfig.cuit.replace(/\D/g, '') : actual.cuit.replace(/\D/g, '')
      if (cuitNuevo !== actual.cuit.replace(/\D/g, '')) {
        toast.error('El CUIT Emisor está bloqueado porque la ficha ya está habilitada. Solicitá el cambio a Soporte / SuperAdmin.')
        return false
      }
      if (nuevaConfig.punto_venta !== undefined && Number(nuevaConfig.punto_venta) !== actual.punto_venta) {
        toast.error('El Punto de Venta está bloqueado porque la ficha ya está habilitada. Solicitá el cambio a Soporte / SuperAdmin.')
        return false
      }
      if (nuevaConfig.condicion_iva !== undefined && nuevaConfig.condicion_iva !== actual.condicion_iva) {
        toast.error('La Condición frente al IVA está bloqueada porque la ficha ya está habilitada. Solicitá el cambio a Soporte / SuperAdmin.')
        return false
      }
    }

    const combinada: ConfiguracionAFIP = {
      ...actual,
      ...nuevaConfig,
      habilitado: actual.habilitado,
      entorno: 'PRODUCCION',
      certificado_delegado_vinculado: actual.certificado_delegado_vinculado,
    }

    set({ guardando: true, ultimoError: null })
    try {
      const fichaGuardada = await guardarFichaFiscalProduccionDueno(
        {
          cuit_emisor: combinada.cuit,
          punto_venta: Number(combinada.punto_venta),
          razon_social: combinada.razon_social,
          domicilio_comercial: combinada.domicilio_comercial,
          condicion_iva: combinada.condicion_iva,
          ingresos_brutos: combinada.iibb ?? '',
          inicio_actividades: combinada.inicio_actividades ?? '',
        },
        actual.habilitado,
      )

      const mapeada = mapearFichaAConfiguracion(
        fichaGuardada,
        kiosco?.nombre || '',
        kiosco?.direccion || '',
      )
      set({
        config: mapeada,
        guardando: false,
        moduloDisponible: true,
        avisoDisponibilidad: null,
        ultimoError: null,
      })
      toast.success('Ficha fiscal guardada correctamente')
      return true
    } catch (err) {
      const mensaje = traducirErrorFichaFiscal(err)
      set({ guardando: false, ultimoError: mensaje })
      toast.error(mensaje)
      return false
    }
  },

  // Retirado el flujo legacy (afip-wsfe 410 y CAE simulado 74...):
  // fail-closed estricto; nunca inventa CAE ni escribe afip_estado = 'SIMULADO'.
  emitirFacturaVenta: async (_params) => {
    if (kioskoPilotStrictScopeActivo()) {
      toast.error(ERROR_FACTURACION_FUERA_DE_ALCANCE)
      return null
    }

    const config = get().config
    if (!config?.habilitado) {
      toast.error('La facturación electrónica ARCA no está habilitada para este comercio.')
      return null
    }

    toast.error(
      'La emisión fiscal electrónica en Producción requiere la habilitación del backend ARCA Producción. No se emiten comprobantes simulados.',
    )
    return null
  },
}))
