import { useCallback, useEffect, useRef, useState } from 'react'
import { QuantityStepper } from '../ui/QuantityStepper'
import { Modal } from '../ui/Modal'
import { Button } from '../ui/Button'
import { Input } from '../ui/Input'
import { useAuthStore } from '../../stores/authStore'
import { useCajaStore } from '../../stores/cajaStore'
import { useCartStore } from '../../stores/cartStore'
import { cargarEnvasesCompartidos, type TipoEnvaseCompartido } from '../../lib/envasesData'
import { confirmarEntregaPiloto, contextoOperacionPiloto, ejecutarOperacionEnvase } from '../../lib/pilotOperationClient'
import { formatPrecio } from '../../lib/utils'
import type { ResultadoEnvase } from '../../lib/envasesOutbox'
import type { SolicitudEnvase } from '../../../supabase/functions/_shared/envasesRequest'
import { HistorialEnvases } from './HistorialEnvases'
import { EnvasesPresetsSection } from './EnvasesPresetsSection'
import type { Producto } from '../../types/database'

interface Props { isOpen: boolean; onClose: () => void; administracion?: boolean; productos?: Producto[]; cargandoProductos?: boolean; onEditarProducto?: (producto: Producto) => void }
export function EnvasesOperativosModal({ isOpen, onClose, administracion = false, productos, cargandoProductos, onEditarProducto }: Props) {
  const usuario = useAuthStore(state => state.usuario)
  if (!isOpen || !usuario?.kiosco_id) return null
  if (!usuario.activo || usuario.rol === 'VISOR') return <Modal isOpen onClose={onClose} title="Envases"><p>Se requiere un Dueño o Cajero activo para operar envases.</p></Modal>
  return <ContenidoEnvases key={`${usuario.id}:${usuario.kiosco_id}:${administracion}`} onClose={onClose} administracion={administracion} productos={productos} cargandoProductos={cargandoProductos} onEditarProducto={onEditarProducto} />
}

function ContenidoEnvases({ onClose, administracion: administracionInicial, productos = [], cargandoProductos = false, onEditarProducto }: Omit<Props, 'isOpen'>) {
  const contexto = useRef(contextoOperacionPiloto()).current
  const dueno = useAuthStore(state => state.usuario?.rol === 'DUEÑO')
  const [modoAdmin, setModoAdmin] = useState(Boolean(administracionInicial))
  const administracion = modoAdmin
  const [pestana, setPestana] = useState<'DEPOSITO' | 'TIPOS' | 'PRODUCTOS' | 'MOVIMIENTOS'>('DEPOSITO')
  const [habilitandoPresets, setHabilitandoPresets] = useState(false)
  const [busquedaProducto, setBusquedaProducto] = useState('')
  const [soloRetornables, setSoloRetornables] = useState(true)
  const productosDelComercio = productos.filter(p => p.kiosco_id === contexto.kioscoId && p.activo)
  const productosVisibles = productosDelComercio.filter(p => (!soloRetornables || p.es_retornable) && `${p.descripcion} ${p.nombre_envase ?? ''}`.toLocaleLowerCase().includes(busquedaProducto.trim().toLocaleLowerCase()))
  const [tipos, setTipos] = useState<TipoEnvaseCompartido[]>([])
  const [seleccion, setSeleccion] = useState('')
  const [cantidad, setCantidad] = useState('1')
  const [recepcionPendiente, setRecepcionPendiente] = useState(false)
  const [pendientes, setPendientes] = useState('')
  const [nombre, setNombre] = useState('')
  const [precio, setPrecio] = useState('')
  const [nuevoNombre, setNuevoNombre] = useState('')
  const [nuevoPrecio, setNuevoPrecio] = useState('')
  const [confirmarEstado, setConfirmarEstado] = useState(false)
  const [notasStock, setNotasStock] = useState('')
  const [notas, setNotas] = useState('')
  const [error, setError] = useState('')
  const [cargando, setCargando] = useState(true)
  const [ocupado, setOcupado] = useState(false)
  const [confirmado, setConfirmado] = useState<ResultadoEnvase | null>(null)
  const bloqueo = useRef(false)
  const vigente = useRef(true)
  const tipo = tipos.find(t => t.id === seleccion)
  const cant = Number(cantidad)
  const cantidadValida = Number.isInteger(cant) && cant > 0 && cant <= 999999
  const precioValido = (valor: string) => valor.trim() !== '' && Number.isFinite(Number(valor)) && Number(valor) >= 0 && Number(valor) <= 9999999999.99 && Number(Number(valor).toFixed(2)) === Number(valor)
  const seleccionarTipo = useCallback((elegido: TipoEnvaseCompartido | undefined) => {
    setSeleccion(elegido?.id ?? '')
    setNombre(elegido?.nombre ?? '')
    setPrecio(elegido ? String(elegido.precio) : '')
    if (administracion && elegido) setCantidad(String(elegido.stockVacios))
    setNotasStock('')
    setConfirmarEstado(false)
  }, [administracion])
  const recargarTipos = useCallback(async () => {
    const datos = await cargarEnvasesCompartidos(contexto.kioscoId)
    if (!vigente.current) return
    setTipos(datos)
    seleccionarTipo(datos.find(t => t.activo) ?? datos.find(t => administracion || t.pendientes > 0))
  }, [contexto.kioscoId, administracion, seleccionarTipo])

  useEffect(() => {
    vigente.current = true
    void recargarTipos()
      .catch(() => { if (vigente.current) setError('No se pudo cargar el saldo compartido. Cerrá y volvé a intentar.') })
      .finally(() => { if (vigente.current) setCargando(false) })
    return () => { vigente.current = false }
  }, [recargarTipos])

  async function habilitarPresets(items: Array<{ nombre: string; precio: number }>) {
    if (bloqueo.current || habilitandoPresets || items.length === 0) return
    setHabilitandoPresets(true); setOcupado(true); setError('')
    try {
      for (const item of items) {
        await ejecutarOperacionEnvase(contexto, {
          version: 1,
          id: crypto.randomUUID(),
          accion: 'CONFIGURAR_TIPO',
          tipoId: crypto.randomUUID(),
          datos: { nombre: item.nombre.trim(), precio: item.precio, activo: true },
        })
      }
      if (vigente.current) {
        await recargarTipos()
      }
    } catch (e) {
      if (vigente.current) {
        setError(e instanceof Error ? e.message : 'No se pudo habilitar el envase seleccionado.')
        await recargarTipos().catch(() => {})
      }
    } finally {
      if (vigente.current) {
        setHabilitandoPresets(false)
        setOcupado(false)
      }
    }
  }

  async function registrar(solicitud: SolicitudEnvase) {
    if (bloqueo.current) return
    bloqueo.current = true; setOcupado(true); setError('')
    try {
      const r = await ejecutarOperacionEnvase(contexto, solicitud)
      if (!vigente.current) return
      if (solicitud.accion === 'RECIBIR_EFECTIVO') setConfirmado(r)
      else onClose()
    } catch (e) {
      if (vigente.current) setError(e instanceof Error ? e.message : 'No se confirmó la operación.')
      // An uncertain request is recovered from the POS panel, never replaced with another ID.
    } finally {
      if (vigente.current) setOcupado(false)
      // Keep this form locked after any attempt; recovery retains the immutable request.
    }
  }

  function agregarAlTicket() {
    if (!tipo?.activo || !cantidadValida || !Number.isInteger(tipo.precio) || tipo.precio <= 0) return
    const actual = contextoOperacionPiloto()
    if (actual.usuarioId !== contexto.usuarioId || actual.kioscoId !== contexto.kioscoId) return
    const carrito = useCartStore.getState()
    if (carrito.cobrosBloqueados[carrito.tabActivaId]) { setError('Recuperá el cobro guardado antes de modificar este ticket.'); return }
    carrito.agregarDevolucionEnvase(tipo.nombre, tipo.precio, cant, tipo.id, true)
    onClose()
  }

  async function entrega() {
    if (!confirmado || ocupado) return
    setOcupado(true)
    try { await confirmarEntregaPiloto(contexto, 'ENVASES', confirmado.id); if (vigente.current) onClose() }
    catch { if (vigente.current) setError('No se pudo guardar la marca de entrega. Revisá el panel de pendientes.') }
    finally { if (vigente.current) setOcupado(false) }
  }

  const entrada = 'w-full rounded-lg border border-stone-300 dark:border-gray-600 bg-white dark:bg-gray-900 px-2.5 py-1.5 text-sm text-gray-900 dark:text-gray-100'
  const tiposActivosCount = tipos.filter(t => t.activo).length
  const totalVaciosDeposito = tipos.reduce((acc, t) => acc + t.stockVacios, 0)
  const totalPendientesDeposito = tipos.reduce((acc, t) => acc + t.pendientes, 0)
  const deltaConteo = tipo && cantidad !== '' && Number.isInteger(cant) ? cant - tipo.stockVacios : null

  const tablaTiposDeposito = (
    <div className="overflow-hidden rounded-xl border border-stone-300/90 bg-white shadow-2xs dark:border-gray-700 dark:bg-gray-800">
      <div className="flex flex-wrap items-baseline justify-between gap-1 border-b border-stone-200/90 bg-stone-50/90 px-3 py-2 dark:border-gray-700 dark:bg-gray-900/60">
        <h3 className="text-xs font-bold text-gray-800 dark:text-gray-100">Stock en Depósito por Tipo de Envase</h3>
        <p className="adaptive-modal-help text-[11px] text-gray-500 dark:text-gray-400">
          Seleccioná un tipo para {pestana === 'TIPOS' ? 'editar nombre, precio o estado' : 'registrar conteo o pendientes'}.
        </p>
      </div>
      <div className={pestana === 'TIPOS' ? 'max-h-44 overflow-auto' : 'max-h-[42vh] overflow-auto'}>
        <table className="w-full text-left text-xs">
          <thead className="sticky top-0 bg-stone-100/95 text-[10px] uppercase tracking-wider text-gray-600 dark:bg-gray-700/90 dark:text-gray-300">
            <tr>
              <th className="px-3 py-1.5">Tipo de envase</th>
              <th className="px-3 py-1.5 text-right">Valor unitario</th>
              <th className="px-3 py-1.5 text-center">Vacíos</th>
              <th className="px-3 py-1.5 text-center">Pendientes</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-100 dark:divide-gray-700/80">
            {tipos.map(t => {
              const esSel = seleccion === t.id
              return (
                <tr
                  key={t.id}
                  aria-selected={esSel}
                  onClick={() => {
                    if (cargando || ocupado || bloqueo.current) return
                    if (t.id !== seleccion) seleccionarTipo(t)
                    setPendientes('')
                    setConfirmarEstado(false)
                  }}
                  className={`cursor-pointer transition-colors ${
                    esSel
                      ? 'border-l-[3px] border-l-[#6c90a1]'
                      : 'border-l-[3px] border-l-transparent hover:bg-stone-50/90 dark:hover:bg-gray-700/40'
                  }`}
                >
                  <td className="px-3 py-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        aria-pressed={esSel}
                        className="text-left font-bold underline-offset-2 hover:underline cursor-pointer"
                      >
                        {t.nombre}
                      </button>
                      {!t.activo && (
                        <span className="inline-flex items-center rounded-full border border-stone-300 bg-stone-100 px-1.5 py-0.5 text-[10px] font-semibold text-stone-600 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-300">
                          Inactivo
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="px-3 py-2 text-right font-bold tabular-nums text-gray-800 dark:text-gray-200">{formatPrecio(t.precio)}</td>
                  <td className="px-3 py-2 text-center font-bold tabular-nums text-gray-900 dark:text-gray-100">{t.stockVacios}</td>
                  <td className="px-3 py-2 text-center font-bold tabular-nums text-gray-700 dark:text-gray-300">{t.pendientes}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {tipos.length === 0 && <p className="px-3 py-2.5 text-xs text-gray-600 dark:text-gray-300">No hay tipos de envase configurados.</p>}
    </div>
  )

  const bloquePendientes = dueno && tipo && (
    <details className="rounded-xl border border-stone-300/90 bg-white dark:border-gray-700 dark:bg-gray-800/80">
      <summary className="cursor-pointer px-3 py-2 text-xs font-semibold text-gray-700 dark:text-gray-200">
        Registrar envases pendientes
      </summary>
      <div className="space-y-2 border-t border-stone-200/90 p-3 dark:border-gray-700">
        <p className="adaptive-modal-help text-xs text-gray-600 dark:text-gray-300">
          Anotá el total que falta traer por este tipo porque no se cobró el envase. No cambia los vacíos del negocio ni mueve dinero.
        </p>
        <div className="max-w-[210px]">
          <QuantityStepper compact label="Nuevo total pendiente" max={999999999} value={pendientes} onChange={setPendientes} />
        </div>
        <label className="block text-xs font-medium text-gray-700 dark:text-gray-300">
          Observaciones (opcional)
          <input className={`mt-1 ${entrada}`} maxLength={1000} value={notas} onChange={e => setNotas(e.target.value)} />
        </label>
        <Button
          fullWidth
          size="sm"
          disabled={!pendientes || !Number.isInteger(Number(pendientes)) || Number(pendientes) < 0 || Number(pendientes) > 999999999}
          onClick={() => void registrar({ version: 1, id: crypto.randomUUID(), accion: 'AJUSTAR_PENDIENTES', tipoId: tipo.id, datos: { pendientesEsperados: tipo.pendientes, nuevosPendientes: Number(pendientes), notas: notas.trim() || 'Sin observaciones adicionales' } })}
        >
          Guardar total pendiente
        </Button>
      </div>
    </details>
  )

  return <Modal
    isOpen
    onClose={ocupado ? () => {} : onClose}
    title={administracion ? 'Depósito de envases' : 'Recibir Envases Retornables'}
    subtitle={
      administracion
        ? 'Controlá los vacíos del negocio, precios vigentes y envases pendientes de traer.'
        : 'Seleccioná el tipo de envase y la cantidad devuelta para descontar del ticket o abonar en efectivo.'
    }
    size={administracion ? '3xl' : '2xl'}
    adaptive
    maxWidthRem={administracion ? 72 : 64}
    footer={administracion ? <div className="flex w-full items-center justify-between gap-3"><p className="text-xs text-gray-500 dark:text-gray-400">Los cambios se guardan al confirmar cada operación.</p><Button size="sm" variant="secondary" disabled={ocupado} onClick={onClose}>Cerrar</Button></div> : undefined}
  >
    <div className={`envases-controls adaptive-modal-stack ${administracion ? '' : 'envases-recepcion'}`}>
      {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs sm:text-sm text-red-700 dark:border-red-800 dark:bg-red-950/40 dark:text-red-300">{error}</p>}
      {confirmado ? <>
        <h3 className="text-lg font-bold">Recepción registrada</h3>
        <p>Reintegro en caja: <strong className="tabular-nums">{formatPrecio(confirmado.importe ?? 0)}</strong></p>
        <p className="text-sm">Verificá si el cliente ya recibió el dinero antes de entregarlo. No repitas el pago si ya se realizó.</p>
        <Button fullWidth disabled={ocupado} onClick={() => void entrega()}>Ya verifiqué la entrega de efectivo</Button>
      </> : <fieldset disabled={cargando || ocupado || bloqueo.current} className="adaptive-modal-stack">
        {administracion && (
          <div role="tablist" aria-label="Administración de envases" className="envase-tabs-bar flex gap-1 overflow-x-auto rounded-xl p-1">
            {([
              { id: 'DEPOSITO', texto: 'Depósito de vacíos' },
              { id: 'TIPOS', texto: 'Tipos y precios' },
              { id: 'PRODUCTOS', texto: 'Productos del catálogo' },
              { id: 'MOVIMIENTOS', texto: 'Movimientos' },
            ] as const).map(p => (
              <button
                key={p.id}
                type="button"
                role="tab"
                aria-selected={pestana === p.id}
                onClick={() => setPestana(p.id)}
                className="shrink-0 rounded-lg border px-3 py-1.5 text-xs font-bold transition-all cursor-pointer"
              >
                {p.texto}
              </button>
            ))}
          </div>
        )}

        {cargando ? <p role="status" className="text-sm text-gray-500">Cargando envases…</p> : <>
          {/* ── DEPÓSITO DE ENVASES: PESTAÑA DEPÓSITO DE VACÍOS (2 columnas) ── */}
          {administracion && pestana === 'DEPOSITO' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 adaptive-modal-grid items-start">
              {/* Columna izquierda: 3 mini KPIs + tabla de stock */}
              <div className="lg:col-span-7 adaptive-modal-stack min-w-0">
                <div className="grid grid-cols-3 gap-2">
                  <div className="rounded-xl border border-stone-200/90 bg-stone-50/80 px-3 py-2 dark:border-gray-700 dark:bg-gray-900/50">
                    <p className="text-[11px] font-medium text-gray-500 dark:text-gray-400">Tipos activos</p>
                    <p className="text-base font-black tabular-nums text-gray-900 dark:text-gray-100">
                      {tiposActivosCount}
                      <span className="text-xs font-semibold text-gray-400"> / {tipos.length}</span>
                    </p>
                  </div>
                  <div className="rounded-xl border border-stone-200/90 bg-stone-50/80 px-3 py-2 dark:border-gray-700 dark:bg-gray-900/50">
                    <p className="text-[11px] font-medium text-gray-500 dark:text-gray-400">Vacíos en depósito</p>
                    <p className="text-base font-black tabular-nums text-gray-900 dark:text-gray-100">{totalVaciosDeposito}</p>
                  </div>
                  <div className="rounded-xl border border-stone-200/90 bg-stone-50/80 px-3 py-2 dark:border-gray-700 dark:bg-gray-900/50">
                    <p className="text-[11px] font-medium text-gray-500 dark:text-gray-400">Pendientes de traer</p>
                    <p className="text-base font-black tabular-nums text-gray-900 dark:text-gray-100">{totalPendientesDeposito}</p>
                  </div>
                </div>
                {tablaTiposDeposito}
              </div>

              {/* Columna derecha: Tarjeta de acción del envase seleccionado + pendientes colapsable */}
              <div className="lg:col-span-5 adaptive-modal-stack min-w-0">
                <section
                  aria-label="Cantidad y depósito"
                  className="adaptive-modal-card adaptive-modal-stack rounded-xl border border-stone-300/90 bg-stone-50/70 shadow-2xs dark:border-gray-700 dark:bg-gray-800/80"
                >
                  <div className="flex items-center justify-between gap-2 border-b border-stone-200/90 pb-2 dark:border-gray-700">
                    <div className="min-w-0">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">
                        Conteo físico
                      </p>
                      <p className="truncate text-sm font-bold text-gray-900 dark:text-gray-100" title={tipo?.nombre ?? ''}>
                        {tipo?.nombre ?? 'Seleccioná un envase'}
                      </p>
                    </div>
                    {tipo && (
                      <span className="envase-price-badge shrink-0 rounded-full px-2.5 py-0.5 text-xs font-bold tabular-nums">
                        {formatPrecio(tipo.precio)}
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-end justify-between gap-2">
                    <div className="w-full sm:max-w-[205px]">
                      <QuantityStepper compact label="Vacíos contados" min={0} max={999999999} value={cantidad} onChange={setCantidad} />
                    </div>
                    {tipo && (
                      <div className="flex flex-col items-end text-right text-xs">
                        <span className="text-[11px] text-gray-500 dark:text-gray-400">
                          Actual: <strong className="tabular-nums text-gray-800 dark:text-gray-200">{tipo.stockVacios}</strong>
                        </span>
                        {deltaConteo !== null && (
                          <span
                            className={`mt-0.5 inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-bold tabular-nums ${
                              deltaConteo > 0
                                ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                                : deltaConteo < 0
                                ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                                : 'bg-stone-200/80 text-stone-600 dark:bg-gray-700 dark:text-gray-300'
                            }`}
                          >
                            {deltaConteo > 0 ? `+${deltaConteo}` : deltaConteo < 0 ? `${deltaConteo}` : 'Sin cambios'}
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  {dueno && (
                    <div className="space-y-2 border-t border-stone-200/90 pt-2 dark:border-gray-700">
                      <label className="block text-xs font-semibold text-gray-700 dark:text-gray-200">
                        Motivo del ajuste de stock
                        <input
                          className={`mt-1 ${entrada}`}
                          placeholder="Ej: Conteo físico de cierre, entrega a distribuidor..."
                          maxLength={1000}
                          value={notasStock}
                          onChange={e => setNotasStock(e.target.value)}
                        />
                      </label>
                      <Button
                        fullWidth
                        size="sm"
                        variant="primary"
                        disabled={!tipo || !cantidad || !Number.isInteger(cant) || cant < 0 || cant > 999999999 || !notasStock.trim()}
                        onClick={() => {
                          if (tipo) void registrar({ version: 1, id: crypto.randomUUID(), accion: 'AJUSTAR_SALDO', tipoId: tipo.id, datos: { stockEsperado: tipo.stockVacios, nuevoStock: cant, notas: notasStock.trim() } })
                        }}
                        className="py-2 text-xs sm:text-sm font-bold"
                      >
                        Guardar conteo de vacíos
                      </Button>
                    </div>
                  )}
                </section>

                {bloquePendientes}
              </div>
            </div>
          )}

          {/* ── DEPÓSITO DE ENVASES: PESTAÑA TIPOS Y PRECIOS (2 columnas) ── */}
          {administracion && pestana === 'TIPOS' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 adaptive-modal-grid items-start">
              <div className="lg:col-span-6 adaptive-modal-stack min-w-0">
                {tablaTiposDeposito}

                {dueno && tipo && (
                  <details className="rounded-xl border border-stone-300/90 bg-white dark:border-gray-700 dark:bg-gray-800/80">
                    <summary className="cursor-pointer px-3 py-2 text-xs sm:text-sm font-bold text-gray-800 dark:text-gray-100">
                      Editar nombre y precio
                    </summary>
                    <div className="space-y-2.5 border-t border-stone-200/90 p-3 dark:border-gray-700">
                      <p className="text-xs text-gray-500 dark:text-gray-400">{tipo.nombre} · {formatPrecio(tipo.precio)}</p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <Input label="Nombre del tipo seleccionado" aria-label="Nombre del tipo seleccionado" maxLength={150} value={nombre} onChange={e => setNombre(e.target.value)} />
                        <Input label="Precio del tipo seleccionado" aria-label="Precio del tipo seleccionado" type="number" min="0" step="0.01" value={precio} onChange={e => setPrecio(e.target.value)} />
                      </div>
                      <Button fullWidth size="sm" disabled={!nombre.trim() || !precioValido(precio)} onClick={() => void registrar({ version: 1, id: crypto.randomUUID(), accion: 'CONFIGURAR_TIPO', tipoId: tipo.id, datos: { nombre: nombre.trim(), precio: Number(precio), activo: tipo.activo } })}>Guardar nombre y precio</Button>
                    </div>
                  </details>
                )}

                {dueno && tipo && (
                  <section className="rounded-xl border border-stone-200/90 bg-stone-50/70 p-2.5 dark:border-gray-700 dark:bg-gray-800/70" aria-label="Estado del tipo de envase">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="text-xs font-bold text-gray-800 dark:text-gray-100">{tipo.nombre} · {tipo.activo ? 'Activo' : 'Inactivo'}</h3>
                        <p className="adaptive-modal-help text-xs text-gray-500 dark:text-gray-400">Desactivar conserva el historial, los vacíos y los pendientes.</p>
                      </div>
                      <Button size="sm" variant="secondary" onClick={() => setConfirmarEstado(true)}>{tipo.activo ? 'Desactivar tipo' : 'Reactivar tipo'}</Button>
                    </div>
                    {confirmarEstado && (
                      <div role="group" aria-label="Confirmar cambio de estado" className="mt-2.5 space-y-2 border-t border-stone-200 pt-2.5 dark:border-gray-700">
                        <p className="text-xs sm:text-sm">{tipo.activo ? `¿Desactivar ${tipo.nombre}? Dejará de ofrecerse para nuevos cobros y descuentos. Los ${tipo.stockVacios} vacíos y ${tipo.pendientes} pendientes seguirán visibles; podrás recibir los pendientes sin pagar.` : `¿Reactivar ${tipo.nombre} para volver a utilizarlo?`}</p>
                        <div className="flex flex-wrap justify-end gap-2">
                          <Button size="sm" variant="secondary" onClick={() => setConfirmarEstado(false)}>Volver</Button>
                          <Button size="sm" variant={tipo.activo ? 'danger' : 'primary'} onClick={() => void registrar({ version: 1, id: crypto.randomUUID(), accion: 'CONFIGURAR_TIPO', tipoId: tipo.id, datos: { nombre: tipo.nombre, precio: tipo.precio, activo: !tipo.activo } })}>{tipo.activo ? 'Confirmar desactivación' : 'Confirmar reactivación'}</Button>
                        </div>
                      </div>
                    )}
                  </section>
                )}

                {dueno && (
                  <details className="rounded-xl border border-stone-300/90 bg-white dark:border-gray-700 dark:bg-gray-800/80">
                    <summary className="cursor-pointer px-3 py-2 text-xs sm:text-sm font-bold text-gray-800 dark:text-gray-100">
                      Nuevo tipo de envase
                    </summary>
                    <div className="space-y-2.5 border-t border-stone-200/90 p-3 dark:border-gray-700">
                      <p className="adaptive-modal-help text-xs text-gray-500 dark:text-gray-400">Agregá otro tipo sin modificar el seleccionado.</p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <Input label="Nombre del nuevo envase" aria-label="Nombre del nuevo envase" maxLength={150} value={nuevoNombre} onChange={e => setNuevoNombre(e.target.value)} />
                        <Input label="Precio del nuevo envase" aria-label="Precio del nuevo envase" type="number" min="0" step="0.01" value={nuevoPrecio} onChange={e => setNuevoPrecio(e.target.value)} />
                      </div>
                      <Button fullWidth size="sm" disabled={!nuevoNombre.trim() || !precioValido(nuevoPrecio)} onClick={() => void registrar({ version: 1, id: crypto.randomUUID(), accion: 'CONFIGURAR_TIPO', tipoId: crypto.randomUUID(), datos: { nombre: nuevoNombre.trim(), precio: Number(nuevoPrecio), activo: true } })}>Crear tipo de envase</Button>
                    </div>
                  </details>
                )}
              </div>

              {dueno && (
                <div className="lg:col-span-6 adaptive-modal-stack min-w-0">
                  <EnvasesPresetsSection
                    tiposExistentes={tipos}
                    disabled={cargando || ocupado || bloqueo.current}
                    habilitando={habilitandoPresets}
                    onHabilitarPresets={habilitarPresets}
                  />
                </div>
              )}
            </div>
          )}

          {/* ── DEPÓSITO DE ENVASES: PESTAÑA PRODUCTOS DEL CATÁLOGO ── */}
          {administracion && pestana === 'PRODUCTOS' && (
            <section className="adaptive-modal-stack" aria-label="Productos del catálogo">
              <div className="flex flex-wrap items-center gap-2.5">
                <div className="min-w-0 flex-1">
                  <Input aria-label="Buscar producto o tipo de envase" placeholder="Buscar por nombre de producto o tipo de envase…" value={busquedaProducto} onChange={e => setBusquedaProducto(e.target.value)} />
                </div>
                <label className="flex items-center gap-2 text-xs sm:text-sm font-medium">
                  <input type="checkbox" checked={soloRetornables} onChange={e => setSoloRetornables(e.target.checked)} />
                  Sólo retornables
                </label>
              </div>
              {cargandoProductos ? <p role="status">Cargando catálogo…</p> : (
                <div className="max-h-[44vh] overflow-auto rounded-xl border border-stone-300/90 bg-white dark:border-gray-700 dark:bg-gray-800">
                  <table className="w-full text-left text-xs">
                    <thead className="sticky top-0 bg-stone-100/95 text-[10px] uppercase tracking-wider text-gray-600 dark:bg-gray-700/90 dark:text-gray-300">
                      <tr>
                        <th className="px-3 py-2">Retornable</th>
                        <th className="px-3 py-2">Producto</th>
                        <th className="px-3 py-2">Tipo de envase</th>
                        <th className="px-3 py-2 text-right">Precio envase</th>
                        <th className="px-3 py-2 text-right">Acción</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-100 dark:divide-gray-700">
                      {productosVisibles.map(p => (
                        <tr key={p.id} className="hover:bg-stone-50/80 dark:hover:bg-gray-700/40">
                          <td className="px-3 py-2">{p.es_retornable ? 'Sí' : 'No'}</td>
                          <td className="px-3 py-2 font-semibold text-gray-900 dark:text-gray-100">{p.descripcion}</td>
                          <td className="px-3 py-2">{p.nombre_envase || 'Sin asignar'}</td>
                          <td className="px-3 py-2 text-right font-bold tabular-nums">{formatPrecio(p.precio_envase ?? 0)}</td>
                          <td className="px-3 py-2 text-right">
                            {dueno && onEditarProducto && <Button size="sm" variant="secondary" onClick={() => { onClose(); onEditarProducto(p) }}>Configurar</Button>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {productosVisibles.length === 0 && (
                    <div className="space-y-2.5 p-5 text-center">
                      <p className="text-xs sm:text-sm">No se encontraron productos con los filtros aplicados.</p>
                      {soloRetornables && <Button size="sm" variant="secondary" onClick={() => setSoloRetornables(false)}>Ver todos los productos del catálogo</Button>}
                    </div>
                  )}
                </div>
              )}
              <p className="text-xs text-gray-500 dark:text-gray-400">Mostrando {productosVisibles.length} productos. La configuración se guarda desde el formulario habitual del producto.</p>
            </section>
          )}

          {/* ── RECIBIR ENVASES RETORNABLES (2 columnas adaptativas en desktop) ── */}
          {!administracion && (
            <div className="grid grid-cols-1 md:grid-cols-12 adaptive-modal-grid items-start">
              {/* Izquierda: Selector de tipo de envase + acordeones secundarios */}
              <div className="md:col-span-6 adaptive-modal-stack min-w-0">
                <div>
                  <p className="mb-1.5 text-xs font-semibold text-gray-700 dark:text-gray-200">Tipo de envase</p>
                  {tipos.length > 0 ? (
                    <div className="max-h-56 overflow-y-auto pr-0.5">
                      <div className="grid grid-cols-2 gap-1.5" role="group" aria-label="Tipos de envase">
                        {tipos.filter(t => t.activo || t.pendientes > 0).map(t => (
                          <button
                            type="button"
                            key={t.id}
                            aria-pressed={seleccion === t.id}
                            onClick={() => {
                              if (t.id !== seleccion) seleccionarTipo(t)
                              setPendientes('')
                              setRecepcionPendiente(false)
                            }}
                            className="text-left cursor-pointer"
                          >
                            <span className="block truncate text-xs font-bold leading-tight" title={t.nombre}>
                              {t.nombre}{t.activo ? '' : ' (inactivo)'}
                            </span>
                            <span className="envase-price block font-bold leading-tight tabular-nums">
                              {formatPrecio(t.precio)}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50/80 p-3 text-xs text-amber-900 dark:border-amber-800/60 dark:bg-amber-950/30 dark:text-amber-200">
                      <div>
                        <p className="font-bold">No hay tipos de envase configurados.</p>
                        <p className="text-[11px] opacity-90">
                          {dueno
                            ? 'Podés habilitar envases precargados en segundos desde Depósito de envases → Tipos y precios.'
                            : 'Solicitá al Dueño que habilite los tipos de envase desde Depósito de envases → Tipos y precios.'}
                        </p>
                      </div>
                      {dueno && (
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          onClick={() => {
                            setModoAdmin(true)
                            setPestana('TIPOS')
                          }}
                        >
                          Habilitar envases en Tipos y precios
                        </Button>
                      )}
                    </div>
                  )}
                </div>

                <details className="rounded-xl border border-stone-200/90 bg-stone-50/60 px-3 py-1.5 dark:border-gray-700 dark:bg-gray-800/50">
                  <summary className="cursor-pointer text-xs font-medium text-gray-600 dark:text-gray-300">Agregar observaciones</summary>
                  <label className="mt-1.5 block pb-1 text-xs">
                    Observaciones
                    <input className={`mt-1 ${entrada}`} maxLength={1000} value={notas} onChange={e => setNotas(e.target.value)} />
                  </label>
                </details>

                {bloquePendientes}
              </div>

              {/* Derecha: Cantidad, saldos, total y acciones */}
              <div className="md:col-span-6 adaptive-modal-stack min-w-0">
                <section
                  className="adaptive-modal-card adaptive-modal-stack rounded-xl border border-stone-300/90 bg-stone-50/75 dark:border-gray-700 dark:bg-gray-800/80"
                  aria-label="Cantidad y depósito"
                >
                  <div className="flex items-center justify-between gap-2 border-b border-stone-200/90 pb-1.5 dark:border-gray-700">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold leading-tight text-gray-700 dark:text-gray-200">Precio unitario asignado</p>
                      <p className="truncate text-[11px] text-gray-500 dark:text-gray-400">{tipo?.nombre ?? 'Seleccioná un envase'}</p>
                    </div>
                    <strong className="envase-price-badge shrink-0 rounded-full px-2.5 py-0.5 text-xs font-bold tabular-nums">
                      {formatPrecio(tipo?.precio ?? 0)}
                    </strong>
                  </div>

                  <div className="space-y-2">
                    <div className="max-w-[215px]">
                      <QuantityStepper compact label="Cantidad recibida" min={1} max={999999} value={cantidad} onChange={setCantidad} />
                    </div>
                    <div className="flex gap-1" role="group" aria-label="Cantidades rápidas">
                      {[1, 2, 3, 4, 5, 6].map(n => (
                        <button
                          type="button"
                          key={n}
                          aria-pressed={cant === n}
                          onClick={() => setCantidad(String(n))}
                          className={`h-8 flex-1 rounded-md border py-0.5 text-xs font-semibold cursor-pointer ${
                            cant === n
                              ? 'border-indigo-600 bg-indigo-600 text-white'
                              : 'border-stone-300 bg-white dark:border-gray-600 dark:bg-gray-800'
                          }`}
                        >
                          {n}
                        </button>
                      ))}
                    </div>
                  </div>

                  {tipo && (
                    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-stone-200/90 pt-1.5 text-xs dark:border-gray-700">
                      <p className="flex items-center gap-1.5">
                        <span className="text-gray-500 dark:text-gray-400">Vacíos en el negocio</span>
                        <strong className="text-sm tabular-nums">{tipo.stockVacios}</strong>
                      </p>
                      <p className="flex items-center gap-1.5">
                        <span className="text-gray-500 dark:text-gray-400">Pendientes de traer</span>
                        <strong className="text-sm tabular-nums">{tipo.pendientes}</strong>
                      </p>
                    </div>
                  )}
                </section>

                {tipo && tipo.pendientes > 0 && (
                  <label className="flex items-start gap-2 rounded-lg border border-stone-300 p-2 text-xs dark:border-gray-600 cursor-pointer">
                    <input type="checkbox" checked={recepcionPendiente} onChange={e => setRecepcionPendiente(e.target.checked)} />
                    <span>
                      Son envases pendientes de traer
                      <br />
                      <span className="text-gray-500 dark:text-gray-400">Se reciben sin pagar ni descontar dinero.</span>
                    </span>
                  </label>
                )}

                <div className="envase-total flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 dark:border-emerald-800/60 dark:bg-emerald-950/40">
                  <div>
                    <p className="text-xs font-bold leading-tight">{recepcionPendiente ? 'Pendientes que se reciben' : 'Total a reconocer al cliente'}</p>
                    <p className="text-[11px]">{recepcionPendiente ? 'Sin reintegro ni descuento' : `${cantidadValida ? cant : 0} ${cant === 1 ? 'unidad' : 'unidades'} × ${formatPrecio(tipo?.precio ?? 0)}`}</p>
                  </div>
                  <strong className="text-lg font-black tabular-nums">{recepcionPendiente ? `${cantidadValida ? cant : 0} ${cant === 1 ? 'envase' : 'envases'}` : formatPrecio(tipo && cantidadValida ? tipo.precio * cant : 0)}</strong>
                </div>

                {recepcionPendiente ? (
                  <Button
                    fullWidth
                    disabled={!tipo || !cantidadValida || cant > tipo.pendientes}
                    onClick={() => {
                      if (tipo) void registrar({ version: 1, id: crypto.randomUUID(), accion: 'RECIBIR_PENDIENTES', tipoId: tipo.id, datos: { cantidad: cant, notas: notas || null } })
                    }}
                  >
                    Recibir pendientes sin pagar
                  </Button>
                ) : (
                  <>
                    {tipo && !Number.isInteger(tipo.precio) && <p className="text-xs">El ticket admite pesos enteros. Para este precio usá efectivo.</p>}
                    <div className="grid gap-2 sm:grid-cols-2">
                      <Button fullWidth disabled={!tipo?.activo || !cantidadValida || tipo.precio <= 0 || !Number.isInteger(tipo.precio)} onClick={agregarAlTicket}>Descontar del ticket</Button>
                      <Button fullWidth variant="success" disabled={!tipo?.activo || !cantidadValida || tipo.precio <= 0} onClick={() => {
                        const caja = useCajaStore.getState().sesionActiva
                        if (!caja || caja.kiosco_id !== contexto.kioscoId) { setError('Abrí una caja de este comercio para reintegrar efectivo.'); return }
                        if (tipo) void registrar({ version: 1, id: crypto.randomUUID(), accion: 'RECIBIR_EFECTIVO', tipoId: tipo.id, datos: { cantidad: cant, precioEsperado: tipo.precio, sesionCajaId: caja.id, notas: notas || null } })
                      }}>Pagar en efectivo</Button>
                    </div>
                  </>
                )}

                <Button fullWidth size="sm" variant="secondary" disabled={ocupado} onClick={onClose}>Cancelar</Button>
              </div>
            </div>
          )}
        </>}
      </fieldset>}
      {administracion && dueno && pestana === 'MOVIMIENTOS' && <HistorialEnvases kioscoId={contexto.kioscoId} tipos={tipos} />}
    </div>
  </Modal>
}
