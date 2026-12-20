import { useCallback, useEffect, useMemo, useState } from 'react'
import toast from 'react-hot-toast'
import { Button } from '../ui/Button'
import { Input } from '../ui/Input'
import { Modal } from '../ui/Modal'
import { validarCUIT } from '../../lib/cuitUtils'
import { PilotCapabilitiesAdminSection } from './PilotCapabilitiesAdminSection'
import {
  enmascararFechaInicioActividades,
  errorFechaInicioActividades,
} from '../../lib/afipFecha'
import {
  fechaInicioADisplay,
  gestionarFichaFiscalProduccionAdmin,
  listarFichasFiscalesProduccionAdmin,
  traducirErrorFichaFiscal,
  validarPayloadAdmin,
} from '../../lib/fiscalProductionProfileClient'
import type { CondicionIva, FichaFiscalProduccionAdmin } from '../../types/afip'

interface FiscalProductionAdminTabProps {
  onAuditoriaActualizada?: () => void
}

const ETIQUETA_IVA: Record<CondicionIva, string> = {
  MONOTRIBUTO: 'Monotributo',
  RESPONSABLE_INSCRIPTO: 'Resp. Inscripto',
  EXENTO: 'IVA Exento',
}

export function FiscalProductionAdminTab({ onAuditoriaActualizada }: FiscalProductionAdminTabProps) {
  const [fichas, setFichas] = useState<FichaFiscalProduccionAdmin[]>([])
  const [cargando, setCargando] = useState(false)
  const [guardando, setGuardando] = useState(false)
  const [disponible, setDisponible] = useState(true)
  const [avisoNoDisponible, setAvisoNoDisponible] = useState<string | null>(null)
  const [errorCarga, setErrorCarga] = useState<string | null>(null)

  const [busqueda, setBusqueda] = useState('')
  const [filtroEstado, setFiltroEstado] = useState<'TODOS' | 'HABILITADOS' | 'BORRADOR' | 'SIN_CONFIGURAR'>('TODOS')

  // Estado del modal de edición
  const [editando, setEditando] = useState<FichaFiscalProduccionAdmin | null>(null)
  const [cuitEmisor, setCuitEmisor] = useState('')
  const [puntoVenta, setPuntoVenta] = useState(1)
  const [condicionIva, setCondicionIva] = useState<CondicionIva>('MONOTRIBUTO')
  const [razonSocial, setRazonSocial] = useState('')
  const [domicilioComercial, setDomicilioComercial] = useState('')
  const [ingresosBrutos, setIngresosBrutos] = useState('')
  const [inicioActividades, setInicioActividades] = useState('')
  const [credencialId, setCredencialId] = useState('')
  const [certificadoSha256, setCertificadoSha256] = useState('')
  const [revision, setRevision] = useState(1)
  const [habilitado, setHabilitado] = useState(false)
  const [errorFormulario, setErrorFormulario] = useState<string | null>(null)

  const cargarFichas = useCallback(async () => {
    setCargando(true)
    setErrorCarga(null)
    try {
      const res = await listarFichasFiscalesProduccionAdmin()
      if (!res.disponible) {
        setDisponible(false)
        setAvisoNoDisponible(res.motivo ?? 'Migración 004 no aplicada.')
        setFichas([])
      } else {
        setDisponible(true)
        setAvisoNoDisponible(null)
        setFichas(res.fichas)
      }
    } catch (err) {
      setErrorCarga(traducirErrorFichaFiscal(err))
    } finally {
      setCargando(false)
    }
  }, [])

  useEffect(() => {
    let activo = true
    listarFichasFiscalesProduccionAdmin()
      .then((res) => {
        if (!activo) return
        if (!res.disponible) {
          setDisponible(false)
          setAvisoNoDisponible(res.motivo ?? 'Migración 004 no aplicada.')
          setFichas([])
        } else {
          setDisponible(true)
          setAvisoNoDisponible(null)
          setFichas(res.fichas)
        }
      })
      .catch((err) => {
        if (!activo) return
        setErrorCarga(traducirErrorFichaFiscal(err))
      })
    return () => {
      activo = false
    }
  }, [])

  const abrirEditor = (ficha: FichaFiscalProduccionAdmin) => {
    setEditando(ficha)
    setCuitEmisor(ficha.cuit_emisor || '')
    setPuntoVenta(ficha.punto_venta || 1)
    setCondicionIva(ficha.condicion_iva || 'MONOTRIBUTO')
    setRazonSocial(ficha.razon_social || ficha.nombre_kiosco || '')
    setDomicilioComercial(ficha.domicilio_comercial || ficha.direccion_kiosco || '')
    setIngresosBrutos(ficha.ingresos_brutos || '')
    setInicioActividades(fechaInicioADisplay(ficha.inicio_actividades))
    setCredencialId(ficha.credencial_id || '')
    setCertificadoSha256(ficha.certificado_sha256 || '')
    setRevision(ficha.revision || 1)
    setHabilitado(Boolean(ficha.habilitado))
    setErrorFormulario(null)
  }

  const fichasFiltradas = useMemo(() => {
    const q = busqueda.trim().toLowerCase()
    return fichas.filter((f) => {
      if (filtroEstado === 'HABILITADOS' && !f.habilitado) return false
      if (filtroEstado === 'BORRADOR' && (!f.existe || f.habilitado)) return false
      if (filtroEstado === 'SIN_CONFIGURAR' && f.existe) return false
      if (!q) return true
      return (
        f.nombre_kiosco.toLowerCase().includes(q) ||
        (f.razon_social || '').toLowerCase().includes(q) ||
        (f.cuit_emisor || '').includes(q)
      )
    })
  }, [fichas, busqueda, filtroEstado])

  const resumen = useMemo(() => {
    const habilitados = fichas.filter((f) => f.habilitado).length
    const borrador = fichas.filter((f) => f.existe && !f.habilitado).length
    const sinConfigurar = fichas.filter((f) => !f.existe).length
    return { total: fichas.length, habilitados, borrador, sinConfigurar }
  }, [fichas])

  const cuitLimpio = cuitEmisor.replace(/\D/g, '')
  const cuitValido = cuitLimpio.length === 11 ? validarCUIT(cuitLimpio) : null
  const errorFecha = errorFechaInicioActividades(inicioActividades)

  const handleGuardar = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!editando || guardando) return

    setErrorFormulario(null)
    const payload = {
      cuit_emisor: cuitEmisor,
      punto_venta: Number(puntoVenta),
      razon_social: razonSocial,
      domicilio_comercial: domicilioComercial,
      condicion_iva: condicionIva,
      ingresos_brutos: ingresosBrutos,
      inicio_actividades: inicioActividades,
      credencial_id: credencialId.trim() || null,
      certificado_sha256: certificadoSha256.trim().toLowerCase() || null,
      revision: Number(revision),
      habilitado,
    }

    try {
      validarPayloadAdmin(payload)
    } catch (err) {
      const msg = traducirErrorFichaFiscal(err)
      setErrorFormulario(msg)
      toast.error(msg)
      return
    }

    setGuardando(true)
    try {
      await gestionarFichaFiscalProduccionAdmin(editando.kiosco_id, payload)
      toast.success(
        habilitado
          ? `Ficha fiscal de "${editando.nombre_kiosco}" habilitada en Producción.`
          : `Ficha fiscal de "${editando.nombre_kiosco}" guardada correctamente.`,
      )
      setEditando(null)
      await cargarFichas()
      onAuditoriaActualizada?.()
    } catch (err) {
      const msg = traducirErrorFichaFiscal(err)
      setErrorFormulario(msg)
      toast.error(msg)
    } finally {
      setGuardando(false)
    }
  }

  return (
    <div className="space-y-6">
    <div className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-200 dark:border-gray-700 p-5 sm:p-6 shadow-xs space-y-5">
      {/* Cabecera */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-gray-100 dark:border-gray-700 pb-4">
        <div>
          <span className="px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider rounded-md bg-blue-100 dark:bg-blue-900/50 text-blue-800 dark:text-blue-300">
            ARCA Producción Multi-Tenant
          </span>
          <h2 className="text-base font-bold text-gray-900 dark:text-gray-100 mt-1">
            Gestión Fiscal ARCA (Multi-Tenant)
          </h2>
          <p className="text-xs text-gray-500 dark:text-gray-400">
            Administrá la ficha fiscal persistente de cada comercio, vinculá las referencias del certificado SaaS delegado (<code className="font-mono">wsfe</code>) y controlá la habilitación fail-closed.
          </p>
        </div>

        <Button
          type="button"
          variant="secondary"
          onClick={() => void cargarFichas()}
          disabled={cargando}
        >
          {cargando ? 'Actualizando...' : 'Actualizar fichas'}
        </Button>
      </div>

      {/* Estado de disponibilidad */}
      {!disponible && avisoNoDisponible && (
        <div
          role="status"
          className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 text-xs text-amber-900 dark:text-amber-200"
        >
          <strong>Migración pendiente:</strong> {avisoNoDisponible}
        </div>
      )}

      {errorCarga && (
        <div
          role="alert"
          className="p-4 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800/60 text-xs text-red-800 dark:text-red-200"
        >
          {errorCarga}
        </div>
      )}

      {/* Métricas rápidas */}
      {disponible && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
          <div className="p-3 rounded-xl bg-gray-50 dark:bg-gray-900/50 border border-gray-200 dark:border-gray-700">
            <span className="text-gray-500 dark:text-gray-400 font-semibold">Comercios</span>
            <p className="text-xl font-bold text-gray-900 dark:text-white mt-1">{resumen.total}</p>
          </div>
          <div className="p-3 rounded-xl bg-emerald-50/60 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/60">
            <span className="text-emerald-700 dark:text-emerald-300 font-semibold">Habilitados ARCA</span>
            <p className="text-xl font-bold text-emerald-700 dark:text-emerald-300 mt-1">{resumen.habilitados}</p>
          </div>
          <div className="p-3 rounded-xl bg-amber-50/60 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60">
            <span className="text-amber-700 dark:text-amber-300 font-semibold">En Borrador</span>
            <p className="text-xl font-bold text-amber-700 dark:text-amber-300 mt-1">{resumen.borrador}</p>
          </div>
          <div className="p-3 rounded-xl bg-gray-50 dark:bg-gray-900/50 border border-gray-200 dark:border-gray-700">
            <span className="text-gray-500 dark:text-gray-400 font-semibold">Sin Configurar</span>
            <p className="text-xl font-bold text-gray-700 dark:text-gray-300 mt-1">{resumen.sinConfigurar}</p>
          </div>
        </div>
      )}

      {/* Filtros */}
      {disponible && (
        <div className="flex flex-col sm:flex-row gap-2.5">
          <input
            type="search"
            value={busqueda}
            onChange={(e) => setBusqueda(e.target.value)}
            placeholder="Buscar comercio, razón social o CUIT..."
            aria-label="Buscar comercio en gestión fiscal"
            className="flex-1 px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900 text-xs sm:text-sm text-gray-900 dark:text-gray-100 focus:outline-hidden"
          />
          <select
            value={filtroEstado}
            onChange={(e) =>
              setFiltroEstado(e.target.value as 'TODOS' | 'HABILITADOS' | 'BORRADOR' | 'SIN_CONFIGURAR')
            }
            aria-label="Filtrar comercios por estado fiscal"
            className="px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900 text-xs sm:text-sm text-gray-900 dark:text-gray-100 font-semibold focus:outline-hidden"
          >
            <option value="TODOS">Todos los estados</option>
            <option value="HABILITADOS">Habilitados</option>
            <option value="BORRADOR">Borrador / Pendientes</option>
            <option value="SIN_CONFIGURAR">Sin configurar</option>
          </select>
        </div>
      )}

      {/* Listado de comercios */}
      {disponible && (
        <div className="overflow-x-auto border border-gray-200 dark:border-gray-700 rounded-xl">
          <table className="w-full text-left text-xs">
            <thead className="bg-gray-50 dark:bg-gray-900/70 text-gray-600 dark:text-gray-400 uppercase tracking-wider text-[10px]">
              <tr>
                <th className="px-3.5 py-2.5">Comercio / Razón Social</th>
                <th className="px-3.5 py-2.5">CUIT / PV / IVA</th>
                <th className="px-3.5 py-2.5">Certificado SaaS Delegado</th>
                <th className="px-3.5 py-2.5">Estado Fiscal</th>
                <th className="px-3.5 py-2.5 text-right">Acción</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200 dark:divide-gray-700">
              {fichasFiltradas.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-6 text-center text-gray-500 dark:text-gray-400">
                    {cargando ? 'Cargando fichas fiscales...' : 'No hay comercios que coincidan con el filtro.'}
                  </td>
                </tr>
              ) : (
                fichasFiltradas.map((f) => (
                  <tr key={f.kiosco_id} className="hover:bg-gray-50/70 dark:hover:bg-gray-900/40">
                    <td className="px-3.5 py-3">
                      <p className="font-bold text-gray-900 dark:text-gray-100">{f.nombre_kiosco}</p>
                      <p className="text-[11px] text-gray-500 dark:text-gray-400">
                        {f.razon_social || 'Sin razón social fiscal'}
                      </p>
                    </td>
                    <td className="px-3.5 py-3 font-mono text-[11px] text-gray-700 dark:text-gray-300">
                      {f.existe ? (
                        <div className="space-y-0.5">
                          <div>CUIT: {f.cuit_emisor}</div>
                          <div>
                            PV: {String(f.punto_venta ?? 0).padStart(4, '0')} ·{' '}
                            {f.condicion_iva ? ETIQUETA_IVA[f.condicion_iva] : '—'}
                          </div>
                        </div>
                      ) : (
                        <span className="text-gray-400 font-sans">Sin datos cargados</span>
                      )}
                    </td>
                    <td className="px-3.5 py-3">
                      {f.certificado_delegado_vinculado ? (
                        <div className="space-y-0.5">
                          <span className="inline-block px-2 py-0.5 rounded-md bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 font-semibold text-[10px]">
                            Vinculado (rev {f.revision})
                          </span>
                          <p className="font-mono text-[10px] text-gray-500 dark:text-gray-400">
                            SHA: {f.certificado_sha256?.slice(0, 12)}…
                          </p>
                        </div>
                      ) : (
                        <span className="inline-block px-2 py-0.5 rounded-md bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300 font-semibold text-[10px]">
                          Sin vincular
                        </span>
                      )}
                    </td>
                    <td className="px-3.5 py-3">
                      {f.habilitado ? (
                        <span className="inline-block px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 font-bold text-[10px] uppercase">
                          Habilitado
                        </span>
                      ) : f.existe ? (
                        <span className="inline-block px-2 py-0.5 rounded-full bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 font-bold text-[10px] uppercase">
                          Borrador
                        </span>
                      ) : (
                        <span className="inline-block px-2 py-0.5 rounded-full bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300 font-bold text-[10px] uppercase">
                          Sin configurar
                        </span>
                      )}
                    </td>
                    <td className="px-3.5 py-3 text-right">
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={() => abrirEditor(f)}
                        className="text-xs px-3 py-1.5"
                      >
                        Gestionar Ficha
                      </Button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* Modal de gestión multi-tenant */}
      <Modal
        isOpen={Boolean(editando)}
        onClose={() => !guardando && setEditando(null)}
        title={editando ? `Ficha Fiscal ARCA — ${editando.nombre_kiosco}` : 'Ficha Fiscal ARCA'}
        size="xl"
        footer={
          <div className="flex items-center justify-end gap-2.5 w-full">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setEditando(null)}
              disabled={guardando}
            >
              Cancelar
            </Button>
            <Button
              type="submit"
              variant="primary"
              form="form-ficha-fiscal-admin"
              disabled={guardando}
            >
              {guardando ? 'Guardando...' : 'Guardar Ficha Fiscal'}
            </Button>
          </div>
        }
      >
        <form id="form-ficha-fiscal-admin" onSubmit={handleGuardar} className="space-y-4">
          {errorFormulario && (
            <div
              role="alert"
              className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800/60 text-xs text-red-800 dark:text-red-200 font-medium"
            >
              {errorFormulario}
            </div>
          )}

          {/* Bloque 1: Datos Fiscales del Emisor */}
          <div className="p-4 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50/60 dark:bg-gray-900/40 space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-gray-700 dark:text-gray-300">
              1. Identidad Fiscal del Comercio
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <Input
                  aria-label="CUIT Emisor *"
                  label="CUIT Emisor *"
                  placeholder="20123456786"
                  value={cuitEmisor}
                  onChange={(e) => setCuitEmisor(e.target.value)}
                  required
                />
                {cuitValido === false && (
                  <p className="text-[11px] text-red-600 dark:text-red-400 mt-1">
                    Dígito verificador Módulo 11 inválido.
                  </p>
                )}
              </div>

              <Input
                aria-label="Punto de Venta *"
                label="Punto de Venta *"
                type="number"
                min={1}
                max={99998}
                value={puntoVenta}
                onChange={(e) => setPuntoVenta(parseInt(e.target.value, 10) || 1)}
                required
              />

              <div>
                <label
                  htmlFor="admin-fiscal-condicion-iva"
                  className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1.5"
                >
                  Condición frente al IVA *
                </label>
                <select
                  id="admin-fiscal-condicion-iva"
                  value={condicionIva}
                  onChange={(e) => setCondicionIva(e.target.value as CondicionIva)}
                  className="w-full px-3 py-2.5 rounded-xl border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 text-sm focus:outline-hidden"
                >
                  <option value="MONOTRIBUTO">Responsable Monotributo</option>
                  <option value="RESPONSABLE_INSCRIPTO">IVA Responsable Inscripto</option>
                  <option value="EXENTO">IVA Sujeto Exento</option>
                </select>
              </div>

              <Input
                aria-label="Razón Social *"
                label="Razón Social *"
                value={razonSocial}
                onChange={(e) => setRazonSocial(e.target.value)}
                required
              />

              <div className="sm:col-span-2">
                <Input
                  aria-label="Domicilio Comercial *"
                  label="Domicilio Comercial *"
                  value={domicilioComercial}
                  onChange={(e) => setDomicilioComercial(e.target.value)}
                  required
                />
              </div>

              <Input
                aria-label="Ingresos Brutos (opcional)"
                label="Ingresos Brutos (opcional)"
                placeholder="Ej: 901-123456-7 o Exento"
                value={ingresosBrutos}
                onChange={(e) => setIngresosBrutos(e.target.value)}
              />

              <Input
                aria-label="Inicio de Actividades (dd/mm/aaaa)"
                label="Inicio de Actividades (dd/mm/aaaa)"
                type="text"
                inputMode="numeric"
                placeholder="dd/mm/aaaa"
                maxLength={10}
                value={inicioActividades}
                onChange={(e) => setInicioActividades(enmascararFechaInicioActividades(e.target.value))}
                error={inicioActividades ? errorFecha : undefined}
              />
            </div>
          </div>

          {/* Bloque 2: Referencias del Certificado SaaS Delegado (sin secretos ni claves privadas) */}
          <div className="p-4 rounded-xl border border-indigo-200 dark:border-indigo-800/60 bg-indigo-50/40 dark:bg-indigo-950/20 space-y-3">
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-indigo-800 dark:text-indigo-300">
                2. Certificado SaaS Delegado (wsfe) — Solo Referencias No Secretas
              </h3>
              <p className="text-[11px] text-indigo-700/90 dark:text-indigo-300/80 mt-0.5">
                Múltiples comercios pueden compartir el mismo certificado SaaS delegado (<code className="font-mono">credencial_id</code> + <code className="font-mono">certificado_sha256</code>). La clave privada permanece custodiada en Edge Secrets.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <Input
                  aria-label="Credencial ID (UUID)"
                  label="Credencial ID (UUID)"
                  placeholder="xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx"
                  value={credencialId}
                  onChange={(e) => setCredencialId(e.target.value)}
                />
              </div>
              <Input
                aria-label="Revisión *"
                label="Revisión *"
                type="number"
                min={1}
                value={revision}
                onChange={(e) => setRevision(parseInt(e.target.value, 10) || 1)}
                required
              />
              <div className="sm:col-span-3">
                <Input
                  aria-label="Huella Certificado SHA-256 (64 hex)"
                  label="Huella Certificado SHA-256 (64 hex)"
                  placeholder="64 caracteres hexadecimales en minúscula"
                  value={certificadoSha256}
                  onChange={(e) => setCertificadoSha256(e.target.value)}
                />
              </div>
            </div>
          </div>

          {/* Bloque 3: Habilitación Fail-Closed */}
          <div className="p-4 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 flex items-start justify-between gap-4">
            <div className="space-y-1">
              <label
                htmlFor="admin-fiscal-habilitado"
                className="text-xs font-bold text-gray-900 dark:text-gray-100 block"
              >
                Habilitar comercio para ARCA Producción
              </label>
              <p className="text-[11px] text-gray-500 dark:text-gray-400">
                Regla fail-closed: solo se permite activar si todos los datos obligatorios y las referencias del certificado SaaS delegado (<code className="font-mono">credencial_id</code>, <code className="font-mono">certificado_sha256</code>, <code className="font-mono">revisión ≥ 1</code>) son válidos.
              </p>
            </div>
            <input
              id="admin-fiscal-habilitado"
              type="checkbox"
              checked={habilitado}
              onChange={(e) => setHabilitado(e.target.checked)}
              className="mt-1 h-4 w-4 rounded border-gray-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer"
            />
          </div>
        </form>
      </Modal>
    </div>

    <PilotCapabilitiesAdminSection onAuditoriaActualizada={onAuditoriaActualizada} />
    </div>
  )
}
