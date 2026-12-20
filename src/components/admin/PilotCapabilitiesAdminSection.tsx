import { useCallback, useEffect, useMemo, useState } from 'react'
import toast from 'react-hot-toast'
import { Button } from '../ui/Button'
import { Modal } from '../ui/Modal'
import {
  gestionarCapacidadPilotoAdmin,
  listarCapacidadesPilotoAdmin,
  traducirErrorCapacidadPiloto,
  type CapacidadPilotoComercioAdmin,
} from '../../lib/pilotCapabilitiesClient'

interface PilotCapabilitiesAdminSectionProps {
  onAuditoriaActualizada?: () => void
}

export function PilotCapabilitiesAdminSection({
  onAuditoriaActualizada,
}: PilotCapabilitiesAdminSectionProps) {
  const [comercios, setComercios] = useState<CapacidadPilotoComercioAdmin[]>([])
  const [cargando, setCargando] = useState(false)
  const [guardando, setGuardando] = useState(false)
  const [disponible, setDisponible] = useState(true)
  const [avisoNoDisponible, setAvisoNoDisponible] = useState<string | null>(null)
  const [errorCarga, setErrorCarga] = useState<string | null>(null)
  const [busqueda, setBusqueda] = useState('')

  // Modal de confirmación con motivo obligatorio
  const [editando, setEditando] = useState<CapacidadPilotoComercioAdmin | null>(null)
  const [envasesActivo, setEnvasesActivo] = useState(false)
  const [devolucionesActivo, setDevolucionesActivo] = useState(false)
  const [motivo, setMotivo] = useState('')
  const [errorModal, setErrorModal] = useState<string | null>(null)

  const cargarComercios = useCallback(async () => {
    setCargando(true)
    setErrorCarga(null)
    try {
      const res = await listarCapacidadesPilotoAdmin()
      if (!res.disponible) {
        setDisponible(false)
        setAvisoNoDisponible(res.motivo ?? 'Migración 006 pendiente de aplicar.')
        setComercios([])
      } else {
        setDisponible(true)
        setAvisoNoDisponible(null)
        setComercios(res.comercios)
      }
    } catch (err) {
      setErrorCarga(traducirErrorCapacidadPiloto(err))
    } finally {
      setCargando(false)
    }
  }, [])

  useEffect(() => {
    let activo = true
    listarCapacidadesPilotoAdmin()
      .then((res) => {
        if (!activo) return
        if (!res.disponible) {
          setDisponible(false)
          setAvisoNoDisponible(res.motivo ?? 'Migración 006 pendiente de aplicar.')
          setComercios([])
        } else {
          setDisponible(true)
          setAvisoNoDisponible(null)
          setComercios(res.comercios)
        }
      })
      .catch((err) => {
        if (!activo) return
        setErrorCarga(traducirErrorCapacidadPiloto(err))
      })
    return () => {
      activo = false
    }
  }, [])

  const abrirModalCapacidad = (comercio: CapacidadPilotoComercioAdmin) => {
    setEditando(comercio)
    setEnvasesActivo(comercio.envases)
    setDevolucionesActivo(comercio.devoluciones_efectivo)
    setMotivo('')
    setErrorModal(null)
  }

  const comerciosFiltrados = useMemo(() => {
    const q = busqueda.trim().toLowerCase()
    if (!q) return comercios
    return comercios.filter(
      (c) =>
        c.nombre_kiosco.toLowerCase().includes(q) ||
        (c.rubro || '').toLowerCase().includes(q),
    )
  }, [comercios, busqueda])

  const handleConfirmar = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!editando || guardando) return
    setErrorModal(null)

    const motivoLimpio = motivo.trim()
    if (motivoLimpio.length < 5 || motivoLimpio.length > 500) {
      const msg = 'Ingresá un motivo de auditoría de entre 5 y 500 caracteres.'
      setErrorModal(msg)
      toast.error(msg)
      return
    }

    setGuardando(true)
    try {
      await gestionarCapacidadPilotoAdmin({
        kiosco_id: editando.kiosco_id,
        envases: envasesActivo,
        devoluciones_efectivo: devolucionesActivo,
        motivo: motivoLimpio,
      })
      toast.success(`Capacidades operativas de "${editando.nombre_kiosco}" actualizadas.`)
      setEditando(null)
      await cargarComercios()
      onAuditoriaActualizada?.()
    } catch (err) {
      const msg = traducirErrorCapacidadPiloto(err)
      setErrorModal(msg)
      toast.error(msg)
    } finally {
      setGuardando(false)
    }
  }

  return (
    <div className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-200 dark:border-gray-700 p-5 sm:p-6 shadow-xs space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-gray-100 dark:border-gray-700 pb-4">
        <div>
          <span className="px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider rounded-md bg-indigo-100 dark:bg-indigo-900/50 text-indigo-800 dark:text-indigo-300">
            Módulos Transaccionales por Comercio
          </span>
          <h2 className="text-base font-bold text-gray-900 dark:text-gray-100 mt-1">
            Capacidades Operativas (Envases y Devoluciones en Efectivo)
          </h2>
          <p className="text-xs text-gray-500 dark:text-gray-400">
            Controlá por comercio la habilitación del ledger transaccional de <strong>Envases retornables</strong> y de <strong>Devoluciones en efectivo</strong> (<code className="font-mono">piloto_operaciones_capacidades</code>). Cerrado por defecto hasta activación explícita.
          </p>
        </div>

        <Button
          type="button"
          variant="secondary"
          onClick={() => void cargarComercios()}
          disabled={cargando}
        >
          {cargando ? 'Actualizando...' : 'Actualizar capacidades'}
        </Button>
      </div>

      {!disponible && avisoNoDisponible && (
        <div
          role="status"
          className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 text-xs text-amber-900 dark:text-amber-200"
        >
          <strong>Migración pendiente:</strong> {avisoNoDisponible}
        </div>
      )}

      {errorCarga && (
        <div
          role="alert"
          className="p-3.5 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800/60 text-xs text-red-800 dark:text-red-200"
        >
          {errorCarga}
        </div>
      )}

      {disponible && (
        <>
          <input
            type="search"
            value={busqueda}
            onChange={(e) => setBusqueda(e.target.value)}
            placeholder="Filtrar comercio en capacidades operativas..."
            aria-label="Filtrar comercio en capacidades operativas"
            className="w-full sm:max-w-md px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900 text-xs sm:text-sm text-gray-900 dark:text-gray-100 focus:outline-hidden"
          />

          <div className="overflow-x-auto border border-gray-200 dark:border-gray-700 rounded-xl">
            <table className="w-full text-left text-xs">
              <thead className="bg-gray-50 dark:bg-gray-900/70 text-gray-600 dark:text-gray-400 uppercase tracking-wider text-[10px]">
                <tr>
                  <th className="px-3.5 py-2.5">Comercio</th>
                  <th className="px-3.5 py-2.5">Envases Retornables (Ledger)</th>
                  <th className="px-3.5 py-2.5">Devoluciones en Efectivo</th>
                  <th className="px-3.5 py-2.5">Visibilidad UI Local</th>
                  <th className="px-3.5 py-2.5 text-right">Acción</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200 dark:divide-gray-700">
                {comerciosFiltrados.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-6 text-center text-gray-500 dark:text-gray-400">
                      {cargando ? 'Cargando capacidades...' : 'No hay comercios para mostrar.'}
                    </td>
                  </tr>
                ) : (
                  comerciosFiltrados.map((c) => (
                    <tr key={c.kiosco_id} className="hover:bg-gray-50/70 dark:hover:bg-gray-900/40">
                      <td className="px-3.5 py-3">
                        <p className="font-bold text-gray-900 dark:text-gray-100">{c.nombre_kiosco}</p>
                        <p className="text-[11px] text-gray-500 dark:text-gray-400">
                          {c.rubro || 'KIOSCO'} · {c.estado_comercial}
                        </p>
                      </td>
                      <td className="px-3.5 py-3">
                        <span
                          className={`inline-block px-2 py-0.5 rounded-full font-bold text-[10px] uppercase ${
                            c.envases
                              ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300'
                              : 'bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300'
                          }`}
                        >
                          {c.envases ? 'Habilitado' : 'Cerrado'}
                        </span>
                      </td>
                      <td className="px-3.5 py-3">
                        <span
                          className={`inline-block px-2 py-0.5 rounded-full font-bold text-[10px] uppercase ${
                            c.devoluciones_efectivo
                              ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300'
                              : 'bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300'
                          }`}
                        >
                          {c.devoluciones_efectivo ? 'Habilitado' : 'Cerrado'}
                        </span>
                      </td>
                      <td className="px-3.5 py-3 text-[11px]">
                        {c.envases_visual_activo && !c.envases ? (
                          <span className="text-amber-700 dark:text-amber-300 font-semibold">
                            UI activa (pendiente ledger)
                          </span>
                        ) : c.envases_visual_activo ? (
                          <span className="text-emerald-700 dark:text-emerald-300">UI envases activa</span>
                        ) : (
                          <span className="text-gray-500">UI envases oculta</span>
                        )}
                      </td>
                      <td className="px-3.5 py-3 text-right">
                        <Button
                          type="button"
                          variant="secondary"
                          onClick={() => abrirModalCapacidad(c)}
                          className="text-xs px-3 py-1.5"
                        >
                          Configurar Módulos
                        </Button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </>
      )}

      <Modal
        isOpen={Boolean(editando)}
        onClose={() => !guardando && setEditando(null)}
        title={editando ? `Capacidades Operativas — ${editando.nombre_kiosco}` : 'Capacidades Operativas'}
        size="md"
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
              form="form-capacidad-piloto-admin"
              disabled={guardando}
            >
              {guardando ? 'Guardando...' : 'Confirmar Cambios'}
            </Button>
          </div>
        }
      >
        <form id="form-capacidad-piloto-admin" onSubmit={handleConfirmar} className="space-y-4">
          {errorModal && (
            <div
              role="alert"
              className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800/60 text-xs text-red-800 dark:text-red-200 font-medium"
            >
              {errorModal}
            </div>
          )}

          <div className="space-y-3">
            <label className="flex items-start justify-between gap-3 p-3.5 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50/70 dark:bg-gray-900/40 cursor-pointer">
              <div className="space-y-0.5">
                <span className="text-xs font-bold text-gray-900 dark:text-gray-100 block">
                  Envases retornables transaccionales
                </span>
                <span className="text-[11px] text-gray-500 dark:text-gray-400 block">
                  Habilita el ledger compartido de saldos de vacíos, pendientes de distribuidor y recepción en checkout / efectivo.
                </span>
              </div>
              <input
                type="checkbox"
                aria-label="Habilitar Envases retornables transaccionales"
                checked={envasesActivo}
                onChange={(e) => setEnvasesActivo(e.target.checked)}
                className="mt-1 h-4 w-4 accent-indigo-600"
              />
            </label>

            <label className="flex items-start justify-between gap-3 p-3.5 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50/70 dark:bg-gray-900/40 cursor-pointer">
              <div className="space-y-0.5">
                <span className="text-xs font-bold text-gray-900 dark:text-gray-100 block">
                  Devoluciones en efectivo
                </span>
                <span className="text-[11px] text-gray-500 dark:text-gray-400 block">
                  Habilita devoluciones parciales/totales atómicas en efectivo sobre ventas no fiscales (las ventas con factura ARCA requieren Nota de Crédito).
                </span>
              </div>
              <input
                type="checkbox"
                aria-label="Habilitar Devoluciones en efectivo"
                checked={devolucionesActivo}
                onChange={(e) => setDevolucionesActivo(e.target.checked)}
                className="mt-1 h-4 w-4 accent-indigo-600"
              />
            </label>
          </div>

          <div>
            <label
              htmlFor="motivo-capacidad-piloto"
              className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1"
            >
              Motivo de auditoría administrativa *
            </label>
            <textarea
              id="motivo-capacidad-piloto"
              aria-label="Motivo de auditoría administrativa"
              rows={3}
              maxLength={500}
              required
              placeholder="Ej: Alta operativa solicitada por el dueño para operatoria con envases y devoluciones"
              value={motivo}
              onChange={(e) => setMotivo(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-xs text-gray-900 dark:text-gray-100 focus:outline-hidden"
            />
          </div>
        </form>
      </Modal>
    </div>
  )
}
