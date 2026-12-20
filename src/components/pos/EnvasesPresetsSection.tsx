import { useMemo, useState } from 'react'
import { Button } from '../ui/Button'
import { ENVASES_PRESETS, normalizarNombreEnvase, type EnvasePreset } from '../../lib/envasesPresets'
import type { TipoEnvaseCompartido } from '../../lib/envasesData'

interface Props {
  tiposExistentes: TipoEnvaseCompartido[]
  disabled?: boolean
  habilitando?: boolean
  onHabilitarPresets: (items: Array<{ nombre: string; precio: number }>) => Promise<void>
}

function esPrecioValido(valor: string): boolean {
  const limpio = valor.trim()
  if (!limpio) return false
  const n = Number(limpio)
  return Number.isFinite(n) && n >= 0 && n <= 9999999999.99 && Number(n.toFixed(2)) === n
}

export function EnvasesPresetsSection({
  tiposExistentes,
  disabled = false,
  habilitando = false,
  onHabilitarPresets,
}: Props) {
  const [precios, setPrecios] = useState<Record<string, string>>(() =>
    Object.fromEntries(ENVASES_PRESETS.map((p) => [p.id, String(p.precioSugerido)])),
  )
  const [seleccionados, setSeleccionados] = useState<Record<string, boolean>>({})

  const nombresExistentes = useMemo(
    () => new Set(tiposExistentes.map((t) => normalizarNombreEnvase(t.nombre))),
    [tiposExistentes],
  )

  const estaHabilitado = (preset: EnvasePreset) =>
    nombresExistentes.has(normalizarNombreEnvase(preset.nombre))

  const pendientesDisponibles = ENVASES_PRESETS.filter((p) => !estaHabilitado(p))

  const seleccionadosValidos = pendientesDisponibles.filter(
    (p) => seleccionados[p.id] && esPrecioValido(precios[p.id] ?? ''),
  )

  const toggleSeleccion = (id: string, checked: boolean) => {
    setSeleccionados((prev) => ({ ...prev, [id]: checked }))
  }

  const habilitarUno = async (preset: EnvasePreset) => {
    const valor = precios[preset.id] ?? ''
    if (!esPrecioValido(valor) || estaHabilitado(preset) || disabled || habilitando) return
    await onHabilitarPresets([{ nombre: preset.nombre, precio: Number(valor) }])
    setSeleccionados((prev) => {
      const next = { ...prev }
      delete next[preset.id]
      return next
    })
  }

  const habilitarSeleccionados = async () => {
    if (seleccionadosValidos.length === 0 || disabled || habilitando) return
    const items = seleccionadosValidos.map((p) => ({
      nombre: p.nombre,
      precio: Number(precios[p.id]),
    }))
    await onHabilitarPresets(items)
    setSeleccionados({})
  }

  return (
    <details
      open={tiposExistentes.length === 0}
      className="rounded-xl border border-gray-300 bg-white dark:border-gray-600 dark:bg-gray-800/70"
    >
      <summary className="flex cursor-pointer items-center justify-between gap-2 px-3 py-2.5 text-sm font-semibold">
        <span>Envases precargados (habilitación rápida)</span>
        <span className="rounded-md bg-indigo-50 px-2 py-0.5 text-[11px] font-bold text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300">
          {pendientesDisponibles.length}/{ENVASES_PRESETS.length} disponibles
        </span>
      </summary>

      <div className="space-y-2.5 border-t border-gray-200 p-3 dark:border-gray-700">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-gray-500 dark:text-gray-400">
            Ajustá el precio sugerido y habilitá uno o varios envases habituales de kiosco/almacén.
          </p>
          <Button
            type="button"
            size="sm"
            variant="primary"
            disabled={disabled || habilitando || seleccionadosValidos.length === 0}
            onClick={() => void habilitarSeleccionados()}
          >
            {habilitando
              ? 'Habilitando…'
              : `Habilitar seleccionados${seleccionadosValidos.length > 0 ? ` (${seleccionadosValidos.length})` : ''}`}
          </Button>
        </div>

        <div className="max-h-60 space-y-1.5 overflow-y-auto pr-1" role="list" aria-label="Lista de envases precargados">
          {ENVASES_PRESETS.map((preset) => {
            const yaExiste = estaHabilitado(preset)
            const precioStr = precios[preset.id] ?? ''
            const valido = esPrecioValido(precioStr)
            return (
              <div
                key={preset.id}
                role="listitem"
                className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-xs ${
                  yaExiste
                    ? 'border-gray-200 bg-gray-50/70 opacity-75 dark:border-gray-700 dark:bg-gray-900/40'
                    : 'border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-900/60'
                }`}
              >
                <label className="flex min-w-0 flex-1 items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    aria-label={`Seleccionar ${preset.nombre}`}
                    disabled={disabled || habilitando || yaExiste}
                    checked={!yaExiste && Boolean(seleccionados[preset.id])}
                    onChange={(e) => toggleSeleccion(preset.id, e.target.checked)}
                    className="h-4 w-4 shrink-0 accent-indigo-600"
                  />
                  <span className="truncate font-semibold text-gray-900 dark:text-gray-100" title={preset.nombre}>
                    {preset.nombre}
                  </span>
                </label>

                <div className="flex items-center gap-1.5 shrink-0">
                  <label className="flex items-center gap-1 text-[11px] text-gray-500 dark:text-gray-400">
                    <span aria-hidden="true">$</span>
                    <input
                      type="number"
                      aria-label={`Precio sugerido ${preset.nombre}`}
                      min="0"
                      step="0.01"
                      disabled={disabled || habilitando || yaExiste}
                      value={precioStr}
                      onChange={(e) =>
                        setPrecios((prev) => ({ ...prev, [preset.id]: e.target.value }))
                      }
                      className="h-8 w-24 rounded-md border border-gray-300 bg-white px-2 text-right text-xs font-bold tabular-nums text-gray-900 dark:border-gray-600 dark:bg-gray-900 dark:text-gray-100 disabled:opacity-60"
                    />
                  </label>

                  {yaExiste ? (
                    <span className="inline-flex h-8 items-center rounded-md border border-emerald-200 bg-emerald-50 px-2 text-[11px] font-bold text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300">
                      Ya habilitado
                    </span>
                  ) : (
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      aria-label={`Habilitar ${preset.nombre}`}
                      disabled={disabled || habilitando || !valido}
                      onClick={() => void habilitarUno(preset)}
                      className="h-8 px-2.5 text-xs"
                    >
                      Habilitar
                    </Button>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      </div>
    </details>
  )
}
