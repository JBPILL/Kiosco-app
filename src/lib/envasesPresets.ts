export interface EnvasePreset {
  readonly id: string
  readonly nombre: string
  readonly precioSugerido: number
}

export const ENVASES_PRESETS: readonly EnvasePreset[] = [
  { id: 'coca-2l', nombre: 'Coca-Cola Retornable 2L / 2.25L', precioSugerido: 2000 },
  { id: 'coca-vidrio-1l', nombre: 'Coca-Cola Vidrio 1L / 1.25L', precioSugerido: 1200 },
  { id: 'pepsi-2l', nombre: 'Pepsi / Línea 7Up Retornable 2L', precioSugerido: 1800 },
  { id: 'gaseosa-125', nombre: 'Gaseosa Retornable 1.25L / 1.5L', precioSugerido: 1500 },
  { id: 'cerveza-1l', nombre: 'Cerveza Retornable 1L (Quilmes / Brahma / Santa Fe)', precioSugerido: 1000 },
  { id: 'cajon-cerveza-12', nombre: 'Cajón / Esqueleto Cerveza (x12)', precioSugerido: 8000 },
  { id: 'cajon-gaseosa', nombre: 'Cajón / Esqueleto Gaseosa (x8 / x12)', precioSugerido: 8000 },
  { id: 'sifon-soda', nombre: 'Sifón de Soda Retornable', precioSugerido: 1500 },
  { id: 'bidon-agua', nombre: 'Bidón de Agua Retornable', precioSugerido: 4000 },
] as const

/** Normaliza nombres para detección de duplicados sin sensibilidad a mayúsculas, tildes ni espacios repetidos. */
export function normalizarNombreEnvase(nombre: string): string {
  return nombre
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}
