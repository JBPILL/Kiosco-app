import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1'

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

function jsonResponse(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' },
  })
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: CORS_HEADERS })
  }
  if (req.method !== 'POST') {
    return jsonResponse({ error: 'METHOD_NOT_ALLOWED' }, 405)
  }

  // Fail-closed por defecto hasta activar MP_BILLING_ENABLED=true
  if (Deno.env.get('MP_BILLING_ENABLED') !== 'true') {
    return jsonResponse({ error: 'MP_BILLING_DISABLED', message: 'Suscripciones Mercado Pago deshabilitadas.' }, 503)
  }

  const mpAccessToken = Deno.env.get('MP_BILLING_ACCESS_TOKEN')?.trim()
  const backUrl = Deno.env.get('MP_BILLING_BACK_URL')?.trim()
  const supabaseUrl = Deno.env.get('SUPABASE_URL')?.trim()
  const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY')?.trim()
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')?.trim()

  if (!mpAccessToken || !backUrl || !supabaseUrl || !supabaseAnonKey || !serviceRoleKey) {
    return jsonResponse({ error: 'MP_BILLING_MISCONFIGURED' }, 503)
  }

  const authHeader = req.headers.get('Authorization') || ''
  if (!authHeader.startsWith('Bearer ')) {
    return jsonResponse({ error: 'UNAUTHORIZED' }, 401)
  }

  const userClient = createClient(supabaseUrl, supabaseAnonKey, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false, autoRefreshToken: false },
  })

  const { data: authData, error: authErr } = await userClient.auth.getUser()
  if (authErr || !authData?.user) {
    return jsonResponse({ error: 'UNAUTHORIZED' }, 401)
  }

  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })

  const { data: usuario, error: uErr } = await adminClient
    .from('usuarios')
    .select('id, email, rol, activo, kiosco_id')
    .eq('auth_user_id', authData.user.id)
    .eq('activo', true)
    .maybeSingle()

  if (uErr || !usuario?.kiosco_id || usuario.rol !== 'DUEÑO') {
    return jsonResponse({ error: 'FORBIDDEN_OWNER_ONLY' }, 403)
  }

  const { data: suscripcion } = await adminClient
    .from('suscripciones')
    .select('id, plan_id, plan:planes(id, nombre, precio_mensual), kiosco:kioscos(id, nombre)')
    .eq('kiosco_id', usuario.kiosco_id)
    .order('fecha_vencimiento', { ascending: false })
    .limit(1)
    .maybeSingle()

  const plan = Array.isArray(suscripcion?.plan) ? suscripcion?.plan[0] : suscripcion?.plan
  const kiosco = Array.isArray(suscripcion?.kiosco) ? suscripcion?.kiosco[0] : suscripcion?.kiosco
  const montoMensual = Number(plan?.precio_mensual || 0)

  if (!plan?.id || !(montoMensual > 0)) {
    return jsonResponse({ error: 'INVALID_PLAN_AMOUNT', message: 'El comercio no posee un plan pago activo para débito automático.' }, 422)
  }

  const payerEmail = (usuario.email || authData.user.email || '').trim()
  const mpRes = await fetch('https://api.mercadopago.com/preapproval', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${mpAccessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      reason: `AlPaso POS · ${plan.nombre} (${kiosco?.nombre || 'Comercio'})`,
      external_reference: usuario.kiosco_id,
      payer_email: payerEmail || undefined,
      auto_recurring: {
        frequency: 1,
        frequency_type: 'months',
        transaction_amount: montoMensual,
        currency_id: 'ARS',
      },
      back_url: backUrl,
      status: 'pending',
    }),
  })

  if (!mpRes.ok) {
    return jsonResponse({ error: 'MP_PREAPPROVAL_CREATE_FAILED' }, 502)
  }

  const mpData = await mpRes.json()
  if (!mpData?.id || !mpData?.init_point) {
    return jsonResponse({ error: 'MP_INVALID_RESPONSE' }, 502)
  }

  await adminClient.from('suscripciones_mp_preapproval').upsert(
    {
      kiosco_id: usuario.kiosco_id,
      plan_id: plan.id,
      mp_preapproval_id: String(mpData.id),
      mp_init_point: String(mpData.init_point),
      estado: 'PENDING',
      monto_mensual: montoMensual,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'mp_preapproval_id' }
  )

  return jsonResponse({
    preapproval_id: String(mpData.id),
    init_point: String(mpData.init_point),
  })
})
