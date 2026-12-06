/** Regla parametrizable y pura de umbral de identificación de Consumidor Final (ARCA).
 * Compartida entre Edge Functions (HOMOLOGACION / PRODUCCION) y Frontend sin I/O.
 * Umbral por defecto: $10.000.000,00 ARS (1_000_000_000n centavos). Fail-closed. */

export const DEFAULT_CONSUMIDOR_FINAL_THRESHOLD_ARS = '10000000'
export const DEFAULT_CONSUMIDOR_FINAL_THRESHOLD_CENTAVOS = 1_000_000_000n
export const CONDICION_IVA_CONSUMIDOR_FINAL_ID = 5

const VALID_MOD11_PREFIXES = ['20', '23', '24', '27', '30', '33', '34'] as const
const MOD11_WEIGHTS = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2] as const

export function parseExactArsToCentavos(raw: unknown): bigint {
  if (typeof raw === 'bigint') {
    if (raw <= 0n) throw new Error('FISCAL_IMPORTE_INVALIDO')
    return raw
  }
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 32 || raw !== raw.trim()) {
    throw new Error('FISCAL_IMPORTE_INVALIDO')
  }
  const match = /^([0-9]{1,12})(?:\.([0-9]{1,2}))?$/.exec(raw)
  if (!match) {
    throw new Error('FISCAL_IMPORTE_INVALIDO')
  }
  const whole = BigInt(match[1])
  const cents = BigInt((match[2] ?? '').padEnd(2, '0'))
  const total = whole * 100n + cents
  if (total <= 0n) {
    throw new Error('FISCAL_IMPORTE_INVALIDO')
  }
  return total
}

export function resolveConsumidorFinalThresholdCentavos(
  rawThresholdArs?: string | null,
): bigint {
  if (rawThresholdArs === undefined || rawThresholdArs === null || rawThresholdArs === '') {
    return DEFAULT_CONSUMIDOR_FINAL_THRESHOLD_CENTAVOS
  }
  try {
    return parseExactArsToCentavos(rawThresholdArs)
  } catch {
    throw new Error('FISCAL_UMBRAL_CONSUMIDOR_FINAL_INVALIDO')
  }
}

export function validateModulo11ElevenDigits(value: unknown): boolean {
  if (typeof value !== 'string' || !/^[0-9]{11}$/.test(value)) return false
  const prefix = value.slice(0, 2)
  if (!VALID_MOD11_PREFIXES.includes(prefix as (typeof VALID_MOD11_PREFIXES)[number])) {
    return false
  }
  let sum = 0
  for (let i = 0; i < 10; i++) {
    sum += Number(value[i]) * MOD11_WEIGHTS[i]
  }
  const rem = 11 - (sum % 11)
  const expected = rem === 11 ? 0 : rem === 10 ? 9 : rem
  return Number(value[10]) === expected
}

export function validateDniArgentino(value: unknown): boolean {
  return typeof value === 'string' && /^[1-9][0-9]{6,7}$/.test(value)
}

export interface ConsumidorFinalValidationInput {
  condicionIvaReceptor: number
  tipoDocumento: number
  numeroDocumento: string
  importeTotalCentavos: bigint | string
  rawThresholdArs?: string | null
  allowCuilCdi?: boolean
}

export interface ConsumidorFinalValidationResult {
  readonly thresholdCentavos: bigint
  readonly importeTotalCentavos: bigint
  readonly requiresIdentification: boolean
}

export function validateConsumidorFinalIdentification(
  input: ConsumidorFinalValidationInput,
): ConsumidorFinalValidationResult {
  const thresholdCentavos = resolveConsumidorFinalThresholdCentavos(input.rawThresholdArs)
  const importeTotalCentavos = typeof input.importeTotalCentavos === 'bigint'
    ? parseExactArsToCentavos(input.importeTotalCentavos)
    : parseExactArsToCentavos(input.importeTotalCentavos)

  if (!Number.isSafeInteger(input.condicionIvaReceptor) || input.condicionIvaReceptor < 1) {
    throw new Error('FISCAL_CONDICION_RECEPTOR_INVALIDA')
  }

  const allowedDocs = input.allowCuilCdi ? [80, 86, 87, 96, 99] : [80, 96, 99]
  if (!Number.isSafeInteger(input.tipoDocumento) || !allowedDocs.includes(input.tipoDocumento)) {
    throw new Error('FISCAL_DOCUMENTO_RECEPTOR_INVALIDO')
  }
  if (typeof input.numeroDocumento !== 'string') {
    throw new Error('FISCAL_DOCUMENTO_RECEPTOR_INVALIDO')
  }

  const isConsumidorFinal = input.condicionIvaReceptor === CONDICION_IVA_CONSUMIDOR_FINAL_ID
  const requiresIdentification = isConsumidorFinal && importeTotalCentavos >= thresholdCentavos

  if (input.tipoDocumento === 99) {
    if (input.numeroDocumento !== '0') {
      throw new Error('FISCAL_DOCUMENTO_RECEPTOR_INVALIDO')
    }
    if (requiresIdentification) {
      throw new Error('FISCAL_CONSUMIDOR_FINAL_REQUIERE_IDENTIFICACION')
    }
    return Object.freeze({ thresholdCentavos, importeTotalCentavos, requiresIdentification })
  }

  if (input.tipoDocumento === 96) {
    if (!validateDniArgentino(input.numeroDocumento)) {
      throw new Error('FISCAL_DNI_RECEPTOR_INVALIDO')
    }
    return Object.freeze({ thresholdCentavos, importeTotalCentavos, requiresIdentification })
  }

  // DocTipo 80 (CUIT) o 86 (CUIL) / 87 (CDI)
  if (!validateModulo11ElevenDigits(input.numeroDocumento)) {
    throw new Error('FISCAL_CUIT_RECEPTOR_INVALIDO')
  }

  return Object.freeze({ thresholdCentavos, importeTotalCentavos, requiresIdentification })
}

export function formatCentavosArs(centavos: bigint): string {
  const whole = centavos / 100n
  const rem = centavos % 100n
  const formattedWhole = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')
  return rem === 0n
    ? `$${formattedWhole}`
    : `$${formattedWhole},${rem.toString().padStart(2, '0')}`
}
