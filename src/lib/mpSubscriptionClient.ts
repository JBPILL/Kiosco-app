import { supabase } from './supabase'

const MP_ALLOWED_HOSTS = new Set([
  'www.mercadopago.com.ar',
  'www.mercadopago.com',
  'sandbox.mercadopago.com.ar',
  'sandbox.mercadopago.com',
])

export function mpSuscripcionesAutomaticasActivas(): boolean {
  return import.meta.env.VITE_KIOSKO_MP_SUBSCRIPTIONS_ENABLED === 'true'
}

export function esUrlCheckoutMercadoPagoValida(rawUrl?: string | null): boolean {
  if (!rawUrl) return false
  try {
    const parsed = new URL(rawUrl)
    return parsed.protocol === 'https:' && MP_ALLOWED_HOSTS.has(parsed.hostname.toLowerCase())
  } catch {
    return false
  }
}

export interface ResultadoAdhesionMP {
  initPoint: string
  preapprovalId: string
}

/**
 * Solicita al backend (`billing-mp-subscribe`) el enlace seguro de adhesión a débito automático
 * mensual con Mercado Pago Preapproval. Nunca envía importes desde el cliente.
 */
export async function crearAdhesionSuscripcionMP(): Promise<ResultadoAdhesionMP> {
  if (!mpSuscripcionesAutomaticasActivas()) {
    throw new Error('Las suscripciones automáticas con Mercado Pago aún no están habilitadas en este entorno.')
  }

  const { data, error } = await supabase.functions.invoke('billing-mp-subscribe', {
    body: {},
  })

  if (error || !data?.init_point) {
    throw new Error(
      typeof data?.message === 'string' && data.message.trim()
        ? data.message
        : 'No se pudo generar el enlace de suscripción automática en Mercado Pago.'
    )
  }

  if (!esUrlCheckoutMercadoPagoValida(data.init_point)) {
    throw new Error('La URL de redirección devuelta por el proveedor de pagos no es válida.')
  }

  return {
    initPoint: data.init_point as string,
    preapprovalId: String(data.preapproval_id || ''),
  }
}
