import { useMemo, useState } from 'react'
import { useAdminStore, type AuditoriaComercialAdmin } from '../../stores/adminStore'

const ETIQUETAS_TIPO: Record<string, string> = {
  CREACION_COMERCIO: 'Alta de Comercio',
  INICIALIZACION_COMERCIAL: 'Inicialización Comercial',
  RENOVACION: 'Renovación de Suscripción',
  CAMBIO_ESTADO: 'Cambio de Estado',
  CAMBIO_PLAN: 'Cambio de Plan',
  MODIFICACION_PLAN: 'Actualización de Plan',
  CONFIGURACION: 'Configuración de Cobro',
  CAMBIO_DATOS_COMERCIO: 'Edición de Comercio',
  GESTION_TICKET_SOPORTE: 'Gestión de Ticket de Soporte',
  ACTUALIZACION_MODULOS_PRODUCCION: 'Actualización de Módulos',
  GESTION_FICHA_FISCAL_PRODUCCION: 'Gestión Fiscal ARCA',
}

function badgeClaseTipo(tipo: string): string {
  if (tipo === 'RENOVACION' || tipo === 'CREACION_COMERCIO') {
    return 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
  }
  if (tipo === 'CAMBIO_ESTADO') {
    return 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800'
  }
  if (tipo === 'GESTION_TICKET_SOPORTE') {
    return 'bg-sky-100 dark:bg-sky-950/60 text-sky-800 dark:text-sky-300 border-sky-200 dark:border-sky-800'
  }
  return 'bg-indigo-100 dark:bg-indigo-950/60 text-indigo-800 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800'
}

function resumirEvento(evento: AuditoriaComercialAdmin): string {
  const nuevo = evento.estado_nuevo ?? {}
  const datos = evento.datos ?? {}
  if (evento.tipo === 'GESTION_TICKET_SOPORTE') {
    const ticket = nuevo.ticket && typeof nuevo.ticket === 'object' ? (nuevo.ticket as Record<string, unknown>) : null
    const estado = typeof ticket?.estado === 'string' ? ticket.estado : String(datos.estado ?? '')
    return `Estado ticket → ${estado}`
  }
  if (evento.tipo === 'RENOVACION') {
    const meses = datos.meses ?? ''
    const medio = datos.medio_pago ?? ''
    return `Renovación (${meses} mes/es · ${medio})`
  }
  if (evento.tipo === 'CAMBIO_ESTADO') {
    return `Nuevo estado: ${String(nuevo.estado ?? datos.estado ?? '—')}`
  }
  if (evento.tipo === 'MODIFICACION_PLAN') {
    return `Plan: ${String(datos.nombre ?? '—')} ($${String(datos.precio ?? 0)})`
  }
  if (evento.tipo === 'CAMBIO_DATOS_COMERCIO') {
    return `Comercio editado: ${String(datos.nombreKiosco ?? '—')}`
  }
  if (evento.tipo === 'CREACION_COMERCIO') {
    return `Alta confirmada (${String(datos.nombreKiosco ?? 'nuevo comercio')})`
  }
  if (evento.tipo === 'GESTION_FICHA_FISCAL_PRODUCCION') {
    const accion = String(datos.accion ?? 'ACTUALIZACION')
    const cuit = String(datos.cuit_emisor ?? '—')
    const hab = datos.habilitado === true ? 'Habilitado' : 'Deshabilitado'
    return `${accion} · CUIT ${cuit} · ${hab}`
  }
  if (evento.tipo === 'ACTUALIZACION_MODULOS_PRODUCCION') {
    const envTxt = datos.envases === true ? 'Envases: ON' : 'Envases: OFF'
    const devTxt = datos.devoluciones_efectivo === true ? 'Devoluciones: ON' : 'Devoluciones: OFF'
    return `${envTxt} · ${devTxt}${datos.motivo ? ` (${String(datos.motivo)})` : ''}`
  }
  return `Operación #${evento.operacion_id.slice(0, 8)}`
}

export function AuditoriaSuperAdminTab() {
  const { auditoria, kioscos } = useAdminStore()
  const [busqueda, setBusqueda] = useState('')
  const [filtroTipo, setFiltroTipo] = useState('TODOS')

  const nombresPorKiosco = useMemo(() => {
    const mapa = new Map<string, string>()
    for (const k of kioscos) {
      mapa.set(k.kiosco_id, k.nombre_kiosco)
    }
    return mapa
  }, [kioscos])

  const tiposDisponibles = useMemo(() => {
    return Array.from(new Set(auditoria.map(item => item.tipo))).sort()
  }, [auditoria])

  const filtrados = useMemo(() => {
    const q = busqueda.trim().toLowerCase()
    return auditoria.filter(item => {
      if (filtroTipo !== 'TODOS' && item.tipo !== filtroTipo) return false
      if (!q) return true
      const nombreKiosco = item.kiosco_id ? (nombresPorKiosco.get(item.kiosco_id) || '') : 'plataforma global'
      return (
        nombreKiosco.toLowerCase().includes(q) ||
        item.tipo.toLowerCase().includes(q) ||
        item.operacion_id.toLowerCase().includes(q) ||
        resumirEvento(item).toLowerCase().includes(q)
      )
    })
  }, [auditoria, busqueda, filtroTipo, nombresPorKiosco])

  return (
    <div className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-200 dark:border-gray-700 p-5 sm:p-6 shadow-xs space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-gray-100 dark:border-gray-700 pb-4">
        <div>
          <span className="px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider rounded-md bg-indigo-100 dark:bg-indigo-900/50 text-indigo-800 dark:text-indigo-300">
            Registro Inmutable
          </span>
          <h2 className="text-base font-bold text-gray-900 dark:text-gray-100 mt-1">
            Auditoría Administrativa Comercial ({filtrados.length})
          </h2>
          <p className="text-xs text-gray-500 dark:text-gray-400">
            Trazabilidad de renovaciones, planes, altas de comercios, cambios de estado y soporte resuelto por SuperAdmin.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row gap-2.5">
          <input
            type="search"
            value={busqueda}
            onChange={(e) => setBusqueda(e.target.value)}
            placeholder="Buscar comercio, tipo u operación..."
            aria-label="Buscar en auditoría comercial"
            className="px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900 text-xs sm:text-sm text-gray-900 dark:text-gray-100 focus:outline-hidden"
          />
          <select
            value={filtroTipo}
            onChange={(e) => setFiltroTipo(e.target.value)}
            aria-label="Filtrar por tipo de evento"
            className="px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900 text-xs sm:text-sm text-gray-900 dark:text-gray-100 font-semibold focus:outline-hidden"
          >
            <option value="TODOS">Todos los tipos</option>
            {tiposDisponibles.map(tipo => (
              <option key={tipo} value={tipo}>
                {ETIQUETAS_TIPO[tipo] || tipo}
              </option>
            ))}
          </select>
        </div>
      </div>

      {filtrados.length === 0 ? (
        <div className="py-10 text-center text-xs sm:text-sm text-gray-500 dark:text-gray-400">
          Sin eventos de auditoría administrativa para los filtros seleccionados.
        </div>
      ) : (
        <div className="overflow-x-auto border border-gray-200 dark:border-gray-700 rounded-xl">
          <table className="w-full text-left text-xs sm:text-sm">
            <thead className="bg-gray-50 dark:bg-gray-900 border-b border-gray-200 dark:border-gray-700 text-[11px] uppercase text-gray-500 dark:text-gray-400">
              <tr>
                <th className="px-4 py-3 font-semibold">Fecha</th>
                <th className="px-4 py-3 font-semibold">Tipo</th>
                <th className="px-4 py-3 font-semibold">Comercio</th>
                <th className="px-4 py-3 font-semibold">Detalle</th>
                <th className="px-4 py-3 font-semibold">Operación</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
              {filtrados.map((ev) => {
                const comercioLabel = ev.kiosco_id
                  ? (nombresPorKiosco.get(ev.kiosco_id) || `${ev.kiosco_id.slice(0, 8)}…`)
                  : 'Plataforma Global'
                return (
                  <tr key={ev.id} className="hover:bg-gray-50/70 dark:hover:bg-gray-700/40">
                    <td className="px-4 py-3 whitespace-nowrap text-gray-600 dark:text-gray-300 text-xs">
                      {new Date(ev.creado_en).toLocaleString('es-AR')}
                    </td>
                    <td className="px-4 py-3">
                      <span className={`inline-flex px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${badgeClaseTipo(ev.tipo)}`}>
                        {ETIQUETAS_TIPO[ev.tipo] || ev.tipo}
                      </span>
                    </td>
                    <td className="px-4 py-3 font-semibold text-gray-900 dark:text-gray-100">
                      {comercioLabel}
                    </td>
                    <td className="px-4 py-3 text-gray-700 dark:text-gray-300">
                      {resumirEvento(ev)}
                    </td>
                    <td className="px-4 py-3 font-mono text-[11px] text-gray-500 dark:text-gray-400">
                      {ev.operacion_id.slice(0, 8)}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
