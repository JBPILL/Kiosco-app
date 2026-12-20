import { useId } from 'react'

interface Props {
  value: string
  onChange: (value: string) => void
  max: number
  min?: number
  fractional?: boolean
  label: string
  compact?: boolean
}
/** Keep invalid pasted quantities visible for correction, never concatenate or round them. */
export function QuantityStepper({ value, onChange, max, min = 0, fractional = false, label, compact = false }: Props) {
  const inputId = useId()
  const n = Number(value)
  const valid = value !== '' && Number.isFinite(n) && n >= min && n <= max && (fractional ? Number(n.toFixed(3)) === n : Number.isInteger(n))
  function move(delta: number) {
    const current = Number.isFinite(n) ? n : min
    onChange(String(Math.min(max, Math.max(min, Math.round((current + delta) * 1000) / 1000))))
  }
  const btnCls = compact
    ? 'h-9 w-9 shrink-0 rounded-lg border text-base font-bold disabled:opacity-40'
    : 'h-11 w-11 shrink-0 rounded-lg border font-bold disabled:opacity-40'
  const inputCls = compact
    ? 'h-9 min-w-0 w-full rounded-lg border border-gray-300 bg-white text-center text-base font-bold text-gray-900 tabular-nums dark:border-gray-600 dark:bg-gray-900 dark:text-gray-100'
    : 'h-11 min-w-0 w-full rounded-lg border border-gray-300 bg-white text-center text-lg font-bold text-gray-900 dark:border-gray-600 dark:bg-gray-900 dark:text-gray-100'
  return <div className={compact ? 'space-y-1' : 'space-y-1'}>
    <label htmlFor={inputId} className={compact ? 'block text-xs font-semibold text-gray-700 dark:text-gray-200' : 'block text-sm font-medium'}>{label}</label>
      <span className={compact ? 'mt-0.5 flex items-center gap-1.5' : 'mt-1 flex items-center gap-2'}>
        <button type="button" aria-label={`Restar ${label.toLowerCase()}`} disabled={n <= min} onClick={() => move(-1)} className={btnCls}>−</button>
        <input id={inputId} aria-invalid={value !== '' && !valid} className={inputCls} type="text" min={min} max={max} inputMode={fractional ? 'decimal' : 'numeric'} value={value} placeholder="0" onFocus={e => { if (value === '0') onChange(''); e.target.select() }} onChange={e => onChange(e.target.value.replace(',', '.'))} />
        <button type="button" aria-label={`Sumar ${label.toLowerCase()}`} disabled={n >= max} onClick={() => move(1)} className={btnCls}>+</button>
      </span>
    {value !== '' && !valid && <p role="alert" className={compact ? 'text-xs text-red-600 dark:text-red-400' : 'text-sm text-red-600 dark:text-red-400'}>{fractional ? `Ingresá una cantidad entre ${min} y ${max}, con hasta 3 decimales.` : `Ingresá una cantidad entera entre ${min} y ${max}.`}</p>}
  </div>
}
