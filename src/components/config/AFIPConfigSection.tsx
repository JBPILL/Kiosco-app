import { useState, useEffect, useRef } from 'react'
import { useAFIPStore, validarCUIT } from '../../stores/afipStore'
import { useAuthStore } from '../../stores/authStore'
import { Button } from '../ui/Button'
import { Input } from '../ui/Input'
import type { CondicionIvaAFIP, ConfiguracionAFIP } from '../../types/afip'
import toast from 'react-hot-toast'
import {
  enmascararFechaInicioActividades,
  errorFechaInicioActividades,
  normalizarFechaInicioActividades,
} from '../../lib/afipFecha'

function normalizarFechaInicial(valor: string | null | undefined): string {
  if (!valor) return ''
  try {
    return normalizarFechaInicioActividades(valor)
  } catch {
    return valor
  }
}

export function AFIPConfigSection() {
  const { usuario } = useAuthStore()
  const {
    config,
    cargando,
    guardando,
    moduloDisponible,
    avisoDisponibilidad,
    ultimoError,
    cargarConfiguracion,
    guardarConfiguracion,
  } = useAFIPStore()

  useEffect(() => {
    void cargarConfiguracion()
  }, [cargarConfiguracion])

  if (cargando && !config) {
    return (
      <div className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-200 dark:border-gray-700 p-6 flex items-center justify-center">
        <div className="w-6 h-6 border-2 border-indigo-500 border-t-transparent rounded-full animate-spin mr-2" />
        <span className="text-sm text-gray-500 dark:text-gray-400">Cargando ficha fiscal ARCA...</span>
      </div>
    )
  }

  const formKey = [
    config?.existe ? '1' : '0',
    config?.habilitado ? '1' : '0',
    config?.cuit ?? '',
    config?.punto_venta ?? 1,
    config?.condicion_iva ?? 'MONOTRIBUTO',
    config?.razon_social ?? '',
    config?.domicilio_comercial ?? '',
    config?.iibb ?? '',
    config?.inicio_actividades ?? '',
    config?.updated_at ?? '',
  ].join('|')

  return (
    <AFIPConfigForm
      key={formKey}
      usuario={usuario}
      config={config}
      guardando={guardando}
      moduloDisponible={moduloDisponible}
      avisoDisponibilidad={avisoDisponibilidad}
      ultimoError={ultimoError}
      guardarConfiguracion={guardarConfiguracion}
    />
  )
}

interface AFIPConfigFormProps {
  usuario: ReturnType<typeof useAuthStore.getState>['usuario']
  config: ConfiguracionAFIP | null
  guardando: boolean
  moduloDisponible: boolean
  avisoDisponibilidad: string | null
  ultimoError: string | null
  guardarConfiguracion: (nuevaConfig: Partial<ConfiguracionAFIP>) => Promise<boolean>
}

function AFIPConfigForm({
  usuario,
  config,
  guardando,
  moduloDisponible,
  avisoDisponibilidad,
  ultimoError,
  guardarConfiguracion,
}: AFIPConfigFormProps) {
  const cuitInputRef = useRef<HTMLInputElement>(null)
  const puntoVentaInputRef = useRef<HTMLInputElement>(null)
  const razonSocialInputRef = useRef<HTMLInputElement>(null)
  const domicilioInputRef = useRef<HTMLInputElement>(null)
  const fechaInicioInputRef = useRef<HTMLInputElement>(null)

  const esDuenoOperativo = usuario?.rol === 'DUEÑO' && !usuario?.es_superadmin

  const [cuit, setCuit] = useState(config?.cuit || '')
  const [razonSocial, setRazonSocial] = useState(config?.razon_social || '')
  const [domicilioComercial, setDomicilioComercial] = useState(config?.domicilio_comercial || '')
  const [condicionIva, setCondicionIva] = useState<CondicionIvaAFIP>(config?.condicion_iva || 'MONOTRIBUTO')
  const [puntoVenta, setPuntoVenta] = useState(config?.punto_venta || 1)
  const [iibb, setIibb] = useState(config?.iibb || '')
  const [inicioActividades, setInicioActividades] = useState(() =>
    normalizarFechaInicial(config?.inicio_actividades),
  )
  const [fechaInicioRevisada, setFechaInicioRevisada] = useState(false)
  const [mostrarGuia, setMostrarGuia] = useState(false)

  const habilitado = Boolean(config?.habilitado)
  const certificadoVinculado = Boolean(config?.certificado_delegado_vinculado)
  const camposCriticosBloqueados = habilitado
  const cuitLimpio = cuit.replace(/\D/g, '')
  const cuitValido = cuitLimpio.length === 11 ? validarCUIT(cuitLimpio) : null
  const errorFecha = errorFechaInicioActividades(inicioActividades)

  const validarFecha = () => {
    setFechaInicioRevisada(true)
    if (!errorFecha) return true
    toast.error(errorFecha)
    fechaInicioInputRef.current?.focus()
    return false
  }

  const handleGuardar = async (e: React.FormEvent) => {
    e.preventDefault()
    if (guardando) return

    if (!esDuenoOperativo) {
      toast.error('Solo el Dueño activo del comercio puede modificar la ficha fiscal desde Configuración.')
      return
    }
    if (!moduloDisponible) {
      toast.error(avisoDisponibilidad || 'La ficha fiscal de Producción todavía no está disponible.')
      return
    }

    if (!camposCriticosBloqueados) {
      if (!cuitLimpio || !validarCUIT(cuitLimpio)) {
        toast.error('Ingresá un CUIT Emisor válido de 11 dígitos (dígito verificador Módulo 11 de ARCA).')
        cuitInputRef.current?.focus()
        return
      }
      const pvNum = Number(puntoVenta)
      if (!Number.isInteger(pvNum) || pvNum < 1 || pvNum > 99998) {
        toast.error('El Punto de Venta debe ser un entero entre 1 y 99998.')
        puntoVentaInputRef.current?.focus()
        return
      }
    }

    if (razonSocial.trim().length < 2) {
      toast.error('Ingresá la Razón Social (mínimo 2 caracteres).')
      razonSocialInputRef.current?.focus()
      return
    }

    if (domicilioComercial.trim().length < 3) {
      toast.error('Ingresá el Domicilio Comercial (mínimo 3 caracteres).')
      domicilioInputRef.current?.focus()
      return
    }

    if (iibb.trim().length > 0 && iibb.trim().length < 2) {
      toast.error('Ingresos Brutos debe quedar vacío o tener al menos 2 caracteres.')
      return
    }

    if (!validarFecha()) return

    const nuevaConfig: Partial<ConfiguracionAFIP> = {
      razon_social: razonSocial.trim(),
      domicilio_comercial: domicilioComercial.trim(),
      iibb: iibb.trim(),
      inicio_actividades: inicioActividades.trim(),
      ...(camposCriticosBloqueados
        ? {}
        : {
            cuit: cuitLimpio,
            punto_venta: Number(puntoVenta),
            condicion_iva: condicionIva,
          }),
    }

    await guardarConfiguracion(nuevaConfig)
  }

  return (
    <div className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-200 dark:border-gray-700 overflow-hidden shadow-xs">
      {/* Encabezado */}
      <div className="px-5 py-4 border-b border-gray-200 dark:border-gray-700 bg-gradient-to-r from-blue-50/70 to-indigo-50/70 dark:from-blue-950/30 dark:to-indigo-950/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-blue-600/15 dark:bg-blue-500/20 text-blue-600 dark:text-blue-400 flex items-center justify-center font-bold text-lg">
            AR
          </div>
          <div>
            <h2 className="font-bold text-gray-900 dark:text-white flex items-center gap-2 flex-wrap">
              Facturación Electrónica ARCA (Producción)
              <span
                className={`text-[10px] px-2 py-0.5 rounded-full font-bold uppercase tracking-wider ${
                  habilitado
                    ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                    : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                }`}
              >
                {habilitado ? 'Habilitada por SuperAdmin' : 'Pendiente de habilitación'}
              </span>
            </h2>
            <p className="text-xs text-gray-500 dark:text-gray-400">
              Ficha fiscal persistente de tu comercio bajo certificado SaaS delegado (<code className="font-mono">wsfe</code>)
            </p>
          </div>
        </div>
      </div>

      <div className="p-5 space-y-5">
        {/* Aviso de degradación limpia si 004 no está aplicada o el módulo está desactivado */}
        {!moduloDisponible && (avisoDisponibilidad || ultimoError) && (
          <div
            role="status"
            className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 text-xs text-amber-900 dark:text-amber-200"
          >
            <strong>Módulo en espera:</strong> {avisoDisponibilidad || ultimoError}
          </div>
        )}

        {/* Aviso si es SuperAdmin o un rol sin permiso de dueño */}
        {!esDuenoOperativo && (
          <div
            role="status"
            className="p-3.5 rounded-xl bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800/60 text-xs text-indigo-900 dark:text-indigo-200"
          >
            {usuario?.es_superadmin
              ? 'Como SuperAdmin, la gestión multi-tenant de fichas fiscales y habilitaciones se realiza desde el panel de Administración (/admin > Gestión Fiscal ARCA).'
              : 'Solo el Dueño activo del comercio puede editar la ficha fiscal.'}
          </div>
        )}

        {/* Estado de delegación wsfe y habilitación */}
        <div
          className={`p-4 rounded-xl border text-xs space-y-1.5 ${
            habilitado
              ? 'bg-emerald-50/70 dark:bg-emerald-950/25 border-emerald-200 dark:border-emerald-800/60 text-emerald-900 dark:text-emerald-200'
              : 'bg-blue-50/60 dark:bg-blue-950/25 border-blue-200 dark:border-blue-800/60 text-blue-900 dark:text-blue-200'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-bold">
              {habilitado
                ? 'Estado fiscal: Habilitada para ARCA Producción'
                : certificadoVinculado
                ? 'Estado fiscal: Certificado delegado vinculado — pendiente de activación por SuperAdmin'
                : 'Estado fiscal: Pendiente de delegación wsfe y habilitación por SuperAdmin'}
            </span>
            <span
              className={`px-2 py-0.5 rounded-md font-semibold text-[11px] ${
                certificadoVinculado
                  ? 'bg-emerald-100 dark:bg-emerald-900/60 text-emerald-800 dark:text-emerald-300'
                  : 'bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-300'
              }`}
            >
              {certificadoVinculado ? 'Certificado SaaS delegado vinculado' : 'Sin certificado delegado vinculado'}
            </span>
          </div>
          <p className="leading-relaxed">
            La plataforma opera con <strong>certificado SaaS delegado (<code className="font-mono">wsfe</code>)</strong>. No necesitás cargar archivos <code className="font-mono">.crt</code> ni claves privadas <code className="font-mono">.key</code> en esta pantalla: solo delegás el servicio <code className="font-mono">wsfe</code> en ARCA al CUIT de la plataforma y SuperAdmin habilita tu comercio tras validar tu ficha.
          </p>
        </div>

        {/* Aviso de campos bloqueados cuando habilitado = true */}
        {camposCriticosBloqueados && (
          <div
            role="note"
            className="p-3.5 rounded-xl bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 text-xs text-amber-900 dark:text-amber-200"
          >
            <strong>Campos fiscales bloqueados:</strong> Como tu ficha ya está habilitada en Producción, <strong>CUIT Emisor</strong>, <strong>Punto de Venta</strong> y <strong>Condición frente al IVA</strong> no pueden modificarse desde aquí. Si necesitás cambiarlos, contactá a Soporte / SuperAdmin. Podés seguir actualizando Razón Social, Domicilio Comercial, Ingresos Brutos e Inicio de Actividades.
          </div>
        )}

        {/* Guía rápida de delegación wsfe */}
        <div className="rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50/70 dark:bg-gray-900/40 overflow-hidden">
          <button
            type="button"
            onClick={() => setMostrarGuia(!mostrarGuia)}
            className="w-full px-4 py-2.5 flex items-center justify-between text-xs font-semibold text-gray-700 dark:text-gray-300 hover:bg-gray-100/70 dark:hover:bg-gray-800/60 transition-colors cursor-pointer"
          >
            <span>¿Cómo habilitar Facturación Electrónica con delegación wsfe en ARCA?</span>
            <span>{mostrarGuia ? 'Ocultar' : 'Ver pasos'}</span>
          </button>
          {mostrarGuia && (
            <div className="px-4 pb-3.5 pt-1 text-xs text-gray-600 dark:text-gray-300 space-y-1.5 border-t border-gray-200 dark:border-gray-700">
              <p>1. Completá y guardá tu ficha fiscal en este formulario (CUIT Emisor, Punto de Venta electrónico, Condición IVA, Razón Social y Domicilio Comercial).</p>
              <p>2. En el portal de ARCA (Administrador de Relaciones de Clave Fiscal), delegá el servicio <strong>Facturación Electrónica (wsfe)</strong> al CUIT del certificado SaaS de la plataforma.</p>
              <p>3. Avisá a Soporte / SuperAdmin para que vincule la credencial delegada y active tu habilitación en Producción.</p>
            </div>
          )}
        </div>

        {/* Formulario de Ficha Fiscal */}
        <form onSubmit={handleGuardar} className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* CUIT Emisor */}
            <div>
              <Input
                ref={cuitInputRef}
                aria-label="CUIT Emisor *"
                label="CUIT Emisor *"
                placeholder="Ej: 20-12345678-6 (11 dígitos)"
                value={cuit}
                onChange={(e) => setCuit(e.target.value)}
                disabled={camposCriticosBloqueados || !esDuenoOperativo || !moduloDisponible}
                required
              />
              {cuitValido === true && (
                <p className="text-[11px] text-emerald-600 dark:text-emerald-400 mt-1 font-medium">
                  CUIT válido (dígito verificador Módulo 11 correcto)
                </p>
              )}
              {cuitValido === false && (
                <p className="text-[11px] text-red-600 dark:text-red-400 mt-1 font-medium">
                  CUIT inválido según dígito verificador Módulo 11 de ARCA
                </p>
              )}
              {camposCriticosBloqueados && (
                <p className="text-[11px] text-amber-700 dark:text-amber-300 mt-1">
                  Bloqueado por habilitación activa (solicitar cambio a Soporte / SuperAdmin).
                </p>
              )}
            </div>

            {/* Punto de Venta */}
            <div>
              <Input
                ref={puntoVentaInputRef}
                aria-label="Punto de Venta *"
                label="Punto de Venta *"
                type="number"
                min={1}
                max={99998}
                placeholder="Ej: 2"
                value={puntoVenta}
                onChange={(e) => setPuntoVenta(parseInt(e.target.value, 10) || 1)}
                disabled={camposCriticosBloqueados || !esDuenoOperativo || !moduloDisponible}
                required
              />
              <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-1">
                {camposCriticosBloqueados
                  ? 'Bloqueado por habilitación activa (solicitar cambio a Soporte / SuperAdmin).'
                  : 'Punto de Venta RECE / Web Service dado de alta en ARCA (1 a 99998).'}
              </p>
            </div>

            {/* Condición frente al IVA */}
            <div>
              <label
                htmlFor="afip-condicion-iva"
                className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1.5"
              >
                Condición frente al IVA *
              </label>
              <select
                id="afip-condicion-iva"
                value={condicionIva}
                onChange={(e) => setCondicionIva(e.target.value as CondicionIvaAFIP)}
                disabled={camposCriticosBloqueados || !esDuenoOperativo || !moduloDisponible}
                className="w-full px-3 py-2.5 rounded-xl border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-gray-900 dark:text-white text-sm focus:outline-hidden focus:ring-2 focus:ring-indigo-500 disabled:opacity-60 disabled:cursor-not-allowed"
              >
                <option value="MONOTRIBUTO">Responsable Monotributo (Factura C)</option>
                <option value="RESPONSABLE_INSCRIPTO">IVA Responsable Inscripto (Factura A / B)</option>
                <option value="EXENTO">IVA Sujeto Exento (Factura C)</option>
              </select>
              {camposCriticosBloqueados && (
                <p className="text-[11px] text-amber-700 dark:text-amber-300 mt-1">
                  Bloqueada por habilitación activa (solicitar cambio a Soporte / SuperAdmin).
                </p>
              )}
            </div>

            {/* Razón Social */}
            <Input
              ref={razonSocialInputRef}
              aria-label="Razón Social *"
              label="Razón Social *"
              placeholder="Ej: Pérez Juan Carlos / Mi Comercio SRL"
              value={razonSocial}
              onChange={(e) => setRazonSocial(e.target.value)}
              disabled={!esDuenoOperativo || !moduloDisponible}
              required
            />

            {/* Domicilio Comercial */}
            <div className="md:col-span-2">
              <Input
                ref={domicilioInputRef}
                aria-label="Domicilio Comercial *"
                label="Domicilio Comercial *"
                placeholder="Ej: Av. Rivadavia 1234, CABA"
                value={domicilioComercial}
                onChange={(e) => setDomicilioComercial(e.target.value)}
                disabled={!esDuenoOperativo || !moduloDisponible}
                required
              />
            </div>

            {/* Ingresos Brutos */}
            <Input
              aria-label="Ingresos Brutos (opcional)"
              label="Ingresos Brutos (opcional)"
              placeholder="Ej: 901-123456-7 o Exento"
              value={iibb}
              onChange={(e) => setIibb(e.target.value)}
              disabled={!esDuenoOperativo || !moduloDisponible}
            />

            {/* Fecha Inicio de Actividades */}
            <Input
              ref={fechaInicioInputRef}
              aria-label="Fecha Inicio de Actividades"
              label="Fecha Inicio de Actividades"
              type="text"
              inputMode="numeric"
              placeholder="dd/mm/aaaa"
              maxLength={10}
              value={inicioActividades}
              onChange={(e) => setInicioActividades(enmascararFechaInicioActividades(e.target.value))}
              onBlur={() => setFechaInicioRevisada(true)}
              error={fechaInicioRevisada ? errorFecha : undefined}
              disabled={!esDuenoOperativo || !moduloDisponible}
            />
          </div>

          <div className="pt-3 border-t border-gray-200 dark:border-gray-700 flex flex-wrap items-center justify-between gap-3">
            <p className="text-[11px] text-gray-500 dark:text-gray-400">
              {config?.updated_at
                ? `Última actualización registrada: ${new Date(config.updated_at).toLocaleString('es-AR')}`
                : 'Sin ficha guardada todavía.'}
            </p>
            <Button
              type="submit"
              variant="primary"
              disabled={guardando || !esDuenoOperativo || !moduloDisponible}
            >
              {guardando ? 'Guardando...' : 'Guardar configuración fiscal'}
            </Button>
          </div>
        </form>
      </div>
    </div>
  )
}
