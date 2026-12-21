import { supabase } from './supabase'
import { formatearLinkWhatsApp } from '../stores/configAdminStore'

export type DemoRubroId = 'kiosco' | 'libreria' | 'veterinaria' | 'bazar'

export interface DemoComercioItem {
  id: DemoRubroId
  rubroLabel: string
  nombreComercio: string
  icono: string
  email: string
  fallbackKey: string
  resumen: string
  destacados: string[]
}

export const DEMO_COMERCIOS: readonly DemoComercioItem[] = [
  {
    id: 'kiosco',
    rubroLabel: 'Kiosco',
    nombreComercio: 'Don Pedro',
    icono: '🍬',
    email: 'kiosco.don.pedro@gmail.com',
    fallbackKey: 'DonPedro2026!',
    resumen: 'Mostrador ágil con lectora USB, combos 2×1, bebidas y envases retornables.',
    destacados: ['Cobro rápido', 'Combos y ofertas', 'Envases retornables'],
  },
  {
    id: 'libreria',
    rubroLabel: 'Librería',
    nombreComercio: 'Papelera Sol',
    icono: '📚',
    email: 'libreria.sol.demo@gmail.com',
    fallbackKey: 'LibreriaSol2026!',
    resumen: 'Botones de cobro en 1 clic para fotocopias, impresiones, anillado y artículos escolares.',
    destacados: ['Servicios rápidos', 'Ítem libre', 'Catálogo escolar'],
  },
  {
    id: 'veterinaria',
    rubroLabel: 'Veterinaria',
    nombreComercio: 'Pet Shop Huellas',
    icono: '🐾',
    email: 'veterinaria.huellas.demo@gmail.com',
    fallbackKey: 'VeterinariaHuellas2026!',
    resumen: 'Venta fraccionada por peso de alimento balanceado y alertas de lotes por vencer.',
    destacados: ['Venta por peso (kg)', 'Lotes y vencimientos', 'Stock crítico'],
  },
  {
    id: 'bazar',
    rubroLabel: 'Bazar',
    nombreComercio: 'Hogar Prisma',
    icono: '🍳',
    email: 'bazar.prisma.demo@gmail.com',
    fallbackKey: 'BazarPrisma2026!',
    resumen: 'Catálogo amplio multi-proveedor, actualización masiva de precios en % y fiados.',
    destacados: ['Suba masiva en %', 'Proveedores', 'Cuentas corrientes'],
  },
] as const

const DEMO_EMAILS_SET = new Set(DEMO_COMERCIOS.map((d) => d.email.toLowerCase()))

export function esCuentaDemo(email?: string | null): boolean {
  if (!email) return false
  return DEMO_EMAILS_SET.has(email.trim().toLowerCase())
}

export function obtenerDemoPorEmail(email?: string | null): DemoComercioItem | null {
  if (!email) return null
  const norm = email.trim().toLowerCase()
  return DEMO_COMERCIOS.find((d) => d.email.toLowerCase() === norm) || null
}

export function demoEdgeAuthHabilitado(): boolean {
  return import.meta.env.VITE_KIOSKO_DEMO_EDGE_AUTH === 'true'
}

export function obtenerLinkVentasWhatsApp(
  mensaje: string = 'Hola! Probé la demo de AlPaso POS y quiero consultar planes para mi comercio.',
  telefonoFallback?: string
): string {
  const telEnv = (import.meta.env.VITE_PUBLIC_WHATSAPP_VENTAS as string | undefined)?.trim()
  const telefono = telEnv || telefonoFallback || ''
  return formatearLinkWhatsApp(telefono, mensaje)
}

/**
 * Inicia sesión en uno de los 4 comercios de demostración.
 * Si VITE_KIOSKO_DEMO_EDGE_AUTH === 'true', solicita una sesión efímera a la Edge Function `demo-session`
 * sin enviar contraseñas desde el cliente; de lo contrario utiliza el login directo de demostración.
 */
export async function autenticarComercioDemo(
  demoId: DemoRubroId,
  loginFn: (email: string, password: string) => Promise<void>,
  cargarSesionFn: () => Promise<void>
): Promise<void> {
  const demo = DEMO_COMERCIOS.find((d) => d.id === demoId)
  if (!demo) {
    throw new Error('Comercio de demostración no encontrado.')
  }

  if (demoEdgeAuthHabilitado()) {
    const { data, error } = await supabase.functions.invoke('demo-session', {
      body: { rubro: demo.id },
    })
    if (error || !data?.access_token || !data?.refresh_token) {
      throw new Error('No se pudo iniciar la sesión de demostración en este momento.')
    }
    const { error: setErr } = await supabase.auth.setSession({
      access_token: data.access_token,
      refresh_token: data.refresh_token,
    })
    if (setErr) {
      throw new Error('No se pudo activar la sesión de demostración.')
    }
    await cargarSesionFn()
    return
  }

  await loginFn(demo.email, demo.fallbackKey)
}
