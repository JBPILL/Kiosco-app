import { useState, useMemo, useEffect } from 'react'
import { Modal } from '../ui/Modal'
import { Button } from '../ui/Button'
import { supabase } from '../../lib/supabase'
import { formatPrecio, getCachedProductos, saveCachedProductos } from '../../lib/utils'
import { useAuthStore } from '../../stores/authStore'
import type { Producto, Categoria } from '../../types/database'
import { useProveedorStore } from '../../stores/proveedorStore'
import toast from 'react-hot-toast'
import { auditoriaMotivoPrecioActiva } from '../../lib/priceChangeAudit'
import { kioskoPilotStrictScopeActivo } from '../../lib/kioskPilotScope'
import { confirmarOperacionPersistida, obtenerOperacionPersistida } from '../../lib/operationIdempotency'

interface AumentoPreciosModalProps {
  isOpen: boolean
  onClose: () => void
  categorias: Categoria[]
  productos: Producto[]
  onAumentoAplicado: () => Promise<void> | void
}

type TipoRedondeo = 'NINGUNO' | '50' | '100'

export function AumentoPreciosModal({
  isOpen,
  onClose,
  categorias,
  productos,
  onAumentoAplicado,
}: AumentoPreciosModalProps) {
  const { proveedores, cargarProveedores } = useProveedorStore()
  const [criterioFiltro, setCriterioFiltro] = useState<'CATEGORIA' | 'PROVEEDOR' | 'TODOS'>('CATEGORIA')
  const [categoriaId, setCategoriaId] = useState<string>('TODAS')
  const [proveedorId, setProveedorId] = useState<string>('TODOS')
  const [porcentaje, setPorcentaje] = useState<number>(10)
  const [porcentajeInput, setPorcentajeInput] = useState<string>('10')
  const [tipoPrecio, setTipoPrecio] = useState<'VENTA' | 'COSTO_Y_VENTA'>('VENTA')
  const [redondeo, setRedondeo] = useState<TipoRedondeo>('100')
  const [procesando, setProcesando] = useState(false)
  const [motivoPrecio, setMotivoPrecio] = useState('')

  useEffect(() => {
    if (isOpen) {
      setMotivoPrecio('')
      cargarProveedores()
      setPorcentaje(10)
      setPorcentajeInput('10')
    }
  }, [isOpen, cargarProveedores])

  const handlePorcentajeChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    // Permitir dígitos y una sola coma o punto
    const raw = e.target.value.replace(/[^0-9.,]/g, '')
    const parts = raw.split(/[.,]/)
    let formatted = parts[0]
    if (parts.length > 1) {
      // Permitir hasta 2 decimales después de la coma
      formatted += ',' + parts.slice(1).join('').slice(0, 2)
    }

    setPorcentajeInput(formatted)

    const normalized = formatted.replace(',', '.')
    const parsed = parseFloat(normalized)
    if (!isNaN(parsed) && parsed >= 0) {
      setPorcentaje(parsed)
    } else {
      setPorcentaje(0)
    }
  }

  const handlePorcentajeBlur = () => {
    if (porcentajeInput.endsWith(',') || porcentajeInput.endsWith('.')) {
      const cleaned = porcentajeInput.slice(0, -1)
      setPorcentajeInput(cleaned)
    }
    if (!porcentajeInput || porcentaje <= 0) {
      setPorcentaje(1)
      setPorcentajeInput('1')
    }
  }

  // Función para calcular nuevo precio aplicando incremento y regla de redondeo
  const calcularNuevo = (precio: number, pct: number, reg: TipoRedondeo): number => {
    if (precio <= 0) return 0
    let calc = precio * (1 + pct / 100)
    if (reg === '50') {
      calc = Math.round(calc / 50) * 50
    } else if (reg === '100') {
      calc = Math.round(calc / 100) * 100
    } else {
      calc = Math.round(calc)
    }
    return Math.max(0, calc)
  }

  // Filtrar productos afectados
  const productosAfectados = useMemo(() => {
    return productos.filter((p) => {
      if (!p.activo) return false
      if (criterioFiltro === 'CATEGORIA') {
        if (categoriaId !== 'TODAS' && p.categoria_id !== categoriaId) return false
      } else if (criterioFiltro === 'PROVEEDOR') {
        if (proveedorId !== 'TODOS' && p.proveedor_id !== proveedorId) return false
      }
      return true
    })
  }, [productos, criterioFiltro, categoriaId, proveedorId])

  // Vista previa de los primeros 5 productos
  const vistaPrevia = useMemo(() => {
    return productosAfectados.slice(0, 5).map((p) => ({
      id: p.id,
      descripcion: p.descripcion,
      ventaActual: p.precio_venta,
      ventaNueva: calcularNuevo(p.precio_venta, porcentaje, redondeo),
      costoActual: p.precio_costo,
      costoNuevo: calcularNuevo(p.precio_costo, porcentaje, redondeo),
    }))
  }, [productosAfectados, porcentaje, redondeo])

  const handleAplicar = async () => {
    if (procesando) return
    if (auditoriaMotivoPrecioActiva() && (motivoPrecio.trim().length < 5 || motivoPrecio.trim().length > 300)) {
      toast.error('Indicá un motivo de cambio de precio de 5 a 300 caracteres')
      return
    }
    if (productosAfectados.length === 0) {
      toast.error('No hay productos que cumplan con el criterio seleccionado')
      return
    }

    if (porcentaje === 0) {
      toast.error('El porcentaje de aumento debe ser distinto de cero')
      return
    }

    const confirmar = window.confirm(
      `¿Confirmás aplicar un aumento del ${porcentaje.toLocaleString('es-AR', { maximumFractionDigits: 2 })}% a ${productosAfectados.length} productos?`
    )
    if (!confirmar) return

    setProcesando(true)
    const ahora = new Date().toISOString()
    let exitosos = 0

    try {
      // 1. Calcular y preparar mapa de actualización
      const nuevosPreciosMap = new Map<string, { precio_venta: number; precio_costo?: number }>()
      for (const p of productosAfectados) {
        const nuevaVenta = calcularNuevo(p.precio_venta, porcentaje, redondeo)
        const itemUpdate: { precio_venta: number; precio_costo?: number } = { precio_venta: nuevaVenta }
        if (tipoPrecio === 'COSTO_Y_VENTA' && p.precio_costo > 0) {
          itemUpdate.precio_costo = calcularNuevo(p.precio_costo, porcentaje, redondeo)
        }
        nuevosPreciosMap.set(p.id, itemUpdate)
      }

      // 2. Procesar en tandas de 20 para no saturar conexiones remotas
      const idsExitosos = new Set<string>()
      const TAMAÑO_LOTE = 20
      for (let i = 0; i < productosAfectados.length; i += TAMAÑO_LOTE) {
        const lote = productosAfectados.slice(i, i + TAMAÑO_LOTE)
        if (kioskoPilotStrictScopeActivo()) {
          const items = lote.flatMap(p => {
            const upd = nuevosPreciosMap.get(p.id)
            return upd ? [{ id: p.id, ...upd, ...(auditoriaMotivoPrecioActiva() ? { motivo_cambio_precio: motivoPrecio.trim() } : {}) }] : []
          })
          const identidad = { productoIds: items.map(item => item.id), porcentaje, tipoPrecio, redondeo, motivo: motivoPrecio.trim() }
          const operacion = obtenerOperacionPersistida('catalogo-precios', identidad, items)
          try {
            const { error } = await supabase.rpc('actualizar_precios_catalogo_transaccional', {
              p_operacion_id: operacion.id,
              p_items: operacion.solicitud,
              p_motivo: auditoriaMotivoPrecioActiva() ? motivoPrecio.trim() : null,
            })
            if (error) throw error
            confirmarOperacionPersistida('catalogo-precios', identidad)
            items.forEach(item => { exitosos++; idsExitosos.add(item.id) })
          } catch (error) {
            console.error('Error en lote transaccional de precios:', error)
          }
          continue
        }
        await Promise.all(
          lote.map(async (p) => {
            const upd = nuevosPreciosMap.get(p.id)
            if (!upd) return

            const updates: Record<string, any> = {
              ...(auditoriaMotivoPrecioActiva() ? { motivo_cambio_precio: motivoPrecio.trim() } : {}),
              precio_venta: upd.precio_venta,
              fecha_actualizacion: ahora,
            }
            if (upd.precio_costo !== undefined) {
              updates.precio_costo = upd.precio_costo
            }

            const { error } = await supabase
              .from('productos')
              .update(updates)
              .eq('id', p.id)

            if (!error) {
              exitosos++
              idsExitosos.add(p.id)
            }
          })
        )
      }

      // 3. Sincronizar la caché local únicamente con los confirmados
      try {
        const usuario = useAuthStore.getState().usuario
        const kioscoId = usuario?.kiosco_id
        const cachedProds = getCachedProductos(kioscoId)
        if (cachedProds && cachedProds.length > 0 && idsExitosos.size > 0) {
          const actualizados = cachedProds.map((prod: Producto) => {
            if (idsExitosos.has(prod.id)) {
              const upd = nuevosPreciosMap.get(prod.id)
              if (upd) {
                return {
                  ...prod,
                  precio_venta: upd.precio_venta,
                  precio_costo: upd.precio_costo !== undefined ? upd.precio_costo : prod.precio_costo,
                  fecha_actualizacion: ahora,
                }
              }
            }
            return prod
          })
          saveCachedProductos(actualizados, kioscoId)
        }
      } catch (cacheErr) {
        console.warn('Error sincronizando caché local en aumento masivo:', cacheErr)
      }

      if (exitosos === productosAfectados.length) {
        toast.success(`Aumento aplicado exitosamente a ${exitosos} productos`)
      } else if (exitosos > 0) {
        toast.success(`Aumento aplicado a ${exitosos} de ${productosAfectados.length} productos`)
        toast.error('Algunos productos no pudieron actualizarse por error de conexión')
      } else {
        toast.error('No se pudo actualizar ningún producto. Verificá la conexión.')
      }

      await onAumentoAplicado()
      onClose()
    } catch (err) {
      console.error('Error aplicando aumento masivo:', err)
      toast.error('Ocurrió un error al actualizar algunos precios')
    } finally {
      setProcesando(false)
    }
  }

  const porcentajesRapidos = [5, 10, 15, 20, 25, 30, 50]

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Aumento Masivo de Precios"
      subtitle="Calculá y aplicá nuevos precios en lote por categoría, proveedor o catálogo completo."
      size="2xl"
      adaptive
      maxWidthRem={70}
      footer={
        <div className="flex items-center justify-between gap-2.5 w-full">
          <span className="text-xs font-semibold text-gray-500 dark:text-gray-400">
            Afectados: <strong className="text-indigo-700 dark:text-indigo-300 tabular-nums">{productosAfectados.length}</strong> prod.
          </span>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" size="sm" onClick={onClose} disabled={procesando}>
              Cancelar
            </Button>
            <Button
              variant="primary"
              size="sm"
              onClick={handleAplicar}
              disabled={procesando || productosAfectados.length === 0}
            >
              {procesando ? 'Actualizando...' : `Aplicar a ${productosAfectados.length} productos`}
            </Button>
          </div>
        </div>
      }
    >
      <div className="grid grid-cols-1 md:grid-cols-12 adaptive-modal-grid items-start">
        {/* Columna izquierda: Criterio, Alcance, Porcentaje y Motivo */}
        <div className="md:col-span-7 adaptive-modal-stack min-w-0">
          {auditoriaMotivoPrecioActiva() && (
            <input
              aria-label="Motivo del cambio de precio"
              placeholder="Motivo del cambio de precio (5 a 300 caracteres)"
              maxLength={300}
              value={motivoPrecio}
              onChange={(e) => setMotivoPrecio(e.target.value)}
              disabled={procesando}
              className="w-full rounded-xl border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 px-3 py-2 text-xs sm:text-sm"
            />
          )}

          {/* Criterio + Alcance en una sola tarjeta horizontal */}
          <div className="adaptive-modal-card adaptive-modal-stack rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50/60 dark:bg-gray-800/40">
            <div>
              <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1">
                Criterio de Aplicación
              </label>
              <div className="grid grid-cols-3 gap-1.5 p-1 bg-gray-100 dark:bg-gray-800 rounded-xl border border-gray-300 dark:border-gray-700 text-xs font-bold">
                <button
                  type="button"
                  onClick={() => setCriterioFiltro('CATEGORIA')}
                  className={`py-1.5 px-2 rounded-lg transition-all text-center cursor-pointer ${
                    criterioFiltro === 'CATEGORIA'
                      ? 'bg-indigo-50/95 dark:bg-indigo-950/60 text-indigo-800 dark:text-indigo-200 border border-indigo-300 dark:border-indigo-700 shadow-2xs'
                      : 'border border-transparent text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-gray-100'
                  }`}
                >
                  Por Categoría
                </button>
                <button
                  type="button"
                  onClick={() => setCriterioFiltro('PROVEEDOR')}
                  className={`py-1.5 px-2 rounded-lg transition-all text-center cursor-pointer ${
                    criterioFiltro === 'PROVEEDOR'
                      ? 'bg-indigo-50/95 dark:bg-indigo-950/60 text-indigo-800 dark:text-indigo-200 border border-indigo-300 dark:border-indigo-700 shadow-2xs'
                      : 'border border-transparent text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-gray-100'
                  }`}
                >
                  Por Proveedor
                </button>
                <button
                  type="button"
                  onClick={() => setCriterioFiltro('TODOS')}
                  className={`py-1.5 px-2 rounded-lg transition-all text-center cursor-pointer ${
                    criterioFiltro === 'TODOS'
                      ? 'bg-indigo-50/95 dark:bg-indigo-950/60 text-indigo-800 dark:text-indigo-200 border border-indigo-300 dark:border-indigo-700 shadow-2xs'
                      : 'border border-transparent text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-gray-100'
                  }`}
                >
                  Todo el Catálogo
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                {criterioFiltro === 'CATEGORIA' ? (
                  <>
                    <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1">
                      Categoría a incrementar
                    </label>
                    <select
                      value={categoriaId}
                      onChange={(e) => setCategoriaId(e.target.value)}
                      className="w-full px-3 py-2 text-xs sm:text-sm rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 focus:outline-hidden focus:border-indigo-500 font-medium cursor-pointer"
                    >
                      <option value="TODAS">Todas las categorías ({productos.length})</option>
                      {categorias.map((c) => {
                        const cant = productos.filter((p) => p.categoria_id === c.id).length
                        return (
                          <option key={c.id} value={c.id}>
                            {c.nombre} ({cant} prod.)
                          </option>
                        )
                      })}
                    </select>
                  </>
                ) : criterioFiltro === 'PROVEEDOR' ? (
                  <>
                    <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1">
                      Proveedor a incrementar
                    </label>
                    <select
                      value={proveedorId}
                      onChange={(e) => setProveedorId(e.target.value)}
                      className="w-full px-3 py-2 text-xs sm:text-sm rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 focus:outline-hidden focus:border-indigo-500 font-medium cursor-pointer"
                    >
                      <option value="TODOS">Todos los proveedores</option>
                      {proveedores.filter((p) => p.activo).map((prov) => {
                        const cant = productos.filter((p) => p.proveedor_id === prov.id).length
                        return (
                          <option key={prov.id} value={prov.id}>
                            {prov.nombre} ({cant} prod.)
                          </option>
                        )
                      })}
                    </select>
                  </>
                ) : (
                  <>
                    <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1">
                      Alcance
                    </label>
                    <div className="px-3 py-2 bg-indigo-50/70 dark:bg-indigo-950/30 border border-indigo-200 dark:border-indigo-800 rounded-xl text-xs text-indigo-800 dark:text-indigo-300 font-medium">
                      Catálogo completo ({productosAfectados.length} activos)
                    </div>
                  </>
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1">
                  Precios a modificar
                </label>
                <select
                  value={tipoPrecio}
                  onChange={(e) => setTipoPrecio(e.target.value as 'VENTA' | 'COSTO_Y_VENTA')}
                  className="w-full px-3 py-2 text-xs sm:text-sm rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 focus:outline-hidden focus:border-indigo-500 font-medium cursor-pointer"
                >
                  <option value="VENTA">Solo Precio de Venta al Público</option>
                  <option value="COSTO_Y_VENTA">Precio de Venta y Costo (ambos)</option>
                </select>
              </div>
            </div>
          </div>

          {/* Porcentaje + Regla de redondeo compactos */}
          <div className="adaptive-modal-card adaptive-modal-stack rounded-xl border border-gray-200 dark:border-gray-700/80 bg-white dark:bg-gray-800/60 shadow-2xs">
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold text-gray-700 dark:text-gray-300">
                Porcentaje de aumento
              </label>
              <span className="text-xs font-bold text-indigo-700 dark:text-indigo-300 tabular-nums">
                +{porcentaje > 0 ? porcentaje.toLocaleString('es-AR', { maximumFractionDigits: 2 }) : 0}%
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {porcentajesRapidos.map((pct) => {
                const activo = porcentaje === pct
                return (
                  <button
                    key={pct}
                    type="button"
                    onClick={() => {
                      setPorcentaje(pct)
                      setPorcentajeInput(pct.toString())
                    }}
                    className={`px-2.5 py-1.5 rounded-xl text-xs font-bold transition-all active:scale-95 cursor-pointer border tabular-nums ${
                      activo
                        ? 'border-indigo-300 dark:border-indigo-700 bg-indigo-50/90 dark:bg-indigo-950/55 text-indigo-800 dark:text-indigo-200 shadow-2xs'
                        : 'border-gray-200 dark:border-gray-600 bg-gray-50 dark:bg-gray-700/60 text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700'
                    }`}
                  >
                    +{pct}%
                  </button>
                )
              })}

              <div className="flex items-center border border-gray-300 dark:border-gray-600 rounded-xl overflow-hidden bg-gray-50 dark:bg-gray-900/60 ml-auto">
                <button
                  type="button"
                  onClick={() => {
                    const nuevo = Math.max(0.1, Math.round((porcentaje - 1) * 10) / 10)
                    setPorcentaje(nuevo)
                    setPorcentajeInput(nuevo.toString().replace('.', ','))
                  }}
                  className="w-8 h-8 flex items-center justify-center text-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-700 font-bold text-base cursor-pointer"
                >
                  −
                </button>
                <div className="flex items-center justify-center px-1.5">
                  <input
                    type="text"
                    inputMode="decimal"
                    value={porcentajeInput}
                    onChange={handlePorcentajeChange}
                    onBlur={handlePorcentajeBlur}
                    placeholder="0"
                    className="adaptive-keep-padding w-14 text-center text-sm font-black text-indigo-700 dark:text-indigo-300 bg-transparent focus:outline-hidden py-0.5 tabular-nums"
                  />
                  <span className="text-xs font-bold text-gray-400">%</span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const nuevo = Math.min(500, Math.round((porcentaje + 1) * 10) / 10)
                    setPorcentaje(nuevo)
                    setPorcentajeInput(nuevo.toString().replace('.', ','))
                  }}
                  className="w-8 h-8 flex items-center justify-center text-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-700 font-bold text-base cursor-pointer"
                >
                  +
                </button>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1">
                Regla de redondeo de precios
              </label>
              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={() => setRedondeo('100')}
                  className={`p-2 rounded-xl border text-left transition-all cursor-pointer ${
                    redondeo === '100'
                      ? 'border-indigo-300 dark:border-indigo-700 bg-indigo-50/85 dark:bg-indigo-950/45 text-indigo-950 dark:text-indigo-100 shadow-2xs'
                      : 'border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 hover:border-gray-400'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-xs font-bold">Múltiplos $100</span>
                    <span className="text-[9px] font-bold px-1 py-0.5 rounded bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300">
                      Sugerido
                    </span>
                  </div>
                  <span className="text-[10px] text-gray-500 dark:text-gray-400 block mt-0.5 tabular-nums">
                    $1.420 → <strong>$1.400</strong>
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setRedondeo('50')}
                  className={`p-2 rounded-xl border text-left transition-all cursor-pointer ${
                    redondeo === '50'
                      ? 'border-indigo-300 dark:border-indigo-700 bg-indigo-50/85 dark:bg-indigo-950/45 text-indigo-950 dark:text-indigo-100 shadow-2xs'
                      : 'border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 hover:border-gray-400'
                  }`}
                >
                  <span className="text-xs font-bold block">Múltiplos $50</span>
                  <span className="text-[10px] text-gray-500 dark:text-gray-400 block mt-0.5 tabular-nums">
                    $1.420 → <strong>$1.450</strong>
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setRedondeo('NINGUNO')}
                  className={`p-2 rounded-xl border text-left transition-all cursor-pointer ${
                    redondeo === 'NINGUNO'
                      ? 'border-indigo-300 dark:border-indigo-700 bg-indigo-50/85 dark:bg-indigo-950/45 text-indigo-950 dark:text-indigo-100 shadow-2xs'
                      : 'border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 hover:border-gray-400'
                  }`}
                >
                  <span className="text-xs font-bold block">Sin redondeo</span>
                  <span className="text-[10px] text-gray-500 dark:text-gray-400 block mt-0.5">
                    Valor exacto
                  </span>
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Columna derecha: Vista previa en vivo al lado de los controles */}
        <div className="md:col-span-5 adaptive-modal-card adaptive-modal-stack rounded-xl border border-gray-300 dark:border-gray-700/80 bg-gray-50/80 dark:bg-gray-900 min-w-0">
          <div className="flex justify-between items-center text-xs">
            <span className="font-bold text-gray-800 dark:text-gray-200 flex items-center gap-1.5">
              <span>Vista previa</span>
              <span className="text-[11px] font-normal text-gray-500 dark:text-gray-400">
                ({productosAfectados.length} afectados)
              </span>
            </span>
            <span className="px-2 py-0.5 rounded-md bg-emerald-100 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-400 font-black text-xs tabular-nums">
              +{porcentaje > 0 ? porcentaje.toLocaleString('es-AR', { maximumFractionDigits: 2 }) : 0}%
            </span>
          </div>

          {vistaPrevia.length === 0 ? (
            <p className="text-xs text-gray-500 py-6 text-center">No hay productos seleccionados.</p>
          ) : (
            <div className="space-y-1.5 text-xs">
              {vistaPrevia.map((item) => (
                <div
                  key={item.id}
                  className="flex items-center justify-between gap-2 px-2.5 py-2 bg-white dark:bg-gray-800 rounded-lg border border-gray-200/80 dark:border-gray-700/70 shadow-2xs"
                >
                  <span className="font-semibold text-gray-800 dark:text-gray-200 truncate">
                    {item.descripcion}
                  </span>
                  <div className="flex items-center gap-1.5 tabular-nums flex-shrink-0">
                    <span className="text-gray-400 dark:text-gray-500 line-through text-[11px]">
                      {formatPrecio(item.ventaActual)}
                    </span>
                    <span className="text-gray-300 dark:text-gray-600">→</span>
                    <span className="text-emerald-700 dark:text-emerald-400 font-black text-xs sm:text-sm">
                      {formatPrecio(item.ventaNueva)}
                    </span>
                  </div>
                </div>
              ))}

              {productosAfectados.length > 5 && (
                <p className="text-[11px] text-gray-500 dark:text-gray-400 text-center pt-1 italic">
                  ... y {productosAfectados.length - 5} productos más se actualizarán con este criterio.
                </p>
              )}
            </div>
          )}
        </div>
      </div>
    </Modal>
  )
}
