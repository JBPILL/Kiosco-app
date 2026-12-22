import { supabase } from './supabase'
import {
  getActiveDemoProfileId,
  isDemoSandboxKioscoId,
  isEphemeralDemoActive,
} from './demoSandboxEngine'
import { formatearLinkWhatsApp } from '../stores/configAdminStore'
import { useAuthStore } from '../stores/authStore'
import { useCartStore } from '../stores/cartStore'
import { useCajaStore } from '../stores/cajaStore'

export type DemoRubroId = 'kiosco' | 'libreria' | 'veterinaria' | 'bazar'

export interface DemoComercioItem {
  id: DemoRubroId
  rubroLabel: string
  nombreComercio: string
  icono: string
  resumen: string
  destacados: string[]
}

export const DEMO_COMERCIOS: readonly DemoComercioItem[] = [
  {
    id: 'kiosco',
    rubroLabel: 'Kiosco',
    nombreComercio: 'Don Pedro',
    icono: '🍬',
    resumen: 'Mostrador ágil con lectora USB, combos 2×1, bebidas y envases retornables.',
    destacados: ['Cobro rápido', 'Combos y ofertas', 'Envases retornables'],
  },
  {
    id: 'libreria',
    rubroLabel: 'Librería',
    nombreComercio: 'Papelera Sol',
    icono: '📚',
    resumen: 'Botones de cobro en 1 clic para fotocopias, impresiones, anillado y artículos escolares.',
    destacados: ['Servicios rápidos', 'Ítem libre', 'Catálogo escolar'],
  },
  {
    id: 'veterinaria',
    rubroLabel: 'Veterinaria',
    nombreComercio: 'Pet Shop Huellas',
    icono: '🐾',
    resumen: 'Venta fraccionada por peso de alimento balanceado y alertas de lotes por vencer.',
    destacados: ['Venta por peso (kg)', 'Lotes y vencimientos', 'Stock crítico'],
  },
  {
    id: 'bazar',
    rubroLabel: 'Bazar',
    nombreComercio: 'Hogar Prisma',
    icono: '🍳',
    resumen: 'Catálogo amplio multi-proveedor, actualización masiva de precios en % y fiados.',
    destacados: ['Suba masiva en %', 'Proveedores', 'Cuentas corrientes'],
  },
] as const

const KIOSCO_PREFIX_TO_DEMO_ID: Record<string, DemoRubroId> = {
  d3000001: 'kiosco',
  d3000002: 'libreria',
  d3000003: 'veterinaria',
  d3000004: 'bazar',
}

/**
 * Detecta si la sesión actual o el identificador consultado pertenece al entorno efímero de demostración
 * (sin cuentas ni correos visibles en el cliente).
 */
export function esCuentaDemo(identificador?: string | null): boolean {
  if (identificador) {
    if (isDemoSandboxKioscoId(identificador)) return true
    return false
  }
  return isEphemeralDemoActive() || isDemoSandboxKioscoId(useAuthStore.getState().kiosco?.id)
}

export function obtenerDemoActiva(kioscoId?: string | null): DemoComercioItem | null {
  const activeId = getActiveDemoProfileId()
  if (activeId) {
    return DEMO_COMERCIOS.find((d) => d.id === activeId) || null
  }
  if (kioscoId && isDemoSandboxKioscoId(kioscoId)) {
    const prefix = kioscoId.slice(0, 8).toLowerCase()
    const mapped = KIOSCO_PREFIX_TO_DEMO_ID[prefix]
    if (mapped) {
      return DEMO_COMERCIOS.find((d) => d.id === mapped) || null
    }
  }
  return null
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

function sincronizarStoresParaDemo(): void {
  try {
    useCartStore.getState().vaciarCarrito(false)
  } catch {
    // Ignorar si el carrito aún no inicializó promociones
  }
  useCajaStore.setState({
    sesionActiva: null,
    resumenActivo: null,
    movimientosCaja: [],
    cargando: false,
  })
  void useCajaStore.getState().verificarSesionActiva()
}

/**
 * Activa uno de los 4 perfiles de demostración sin cuenta visible.
 * Por defecto levanta un entorno efímero 100% en memoria RAM (sin llamar a Supabase Auth
 * ni persistir datos en la nube) que se destruye automáticamente al cerrar la pestaña o ventana.
 */
export async function autenticarComercioDemo(
  demoId: DemoRubroId,
  cargarSesionFn?: () => Promise<void>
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
    if (cargarSesionFn) {
      await cargarSesionFn()
    } else {
      await useAuthStore.getState().cargarSesion()
    }
    return
  }

  useAuthStore.getState().iniciarDemoEfimera(demo.id)
  sincronizarStoresParaDemo()
}

/**
 * Restaura a su estado limpio inicial el comercio de demostración activo en 1 clic.
 */
export async function reiniciarComercioDemoActual(): Promise<void> {
  const actual = obtenerDemoActiva(useAuthStore.getState().kiosco?.id)
  if (!actual) return
  useAuthStore.getState().iniciarDemoEfimera(actual.id)
  sincronizarStoresParaDemo()
}
