import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1'

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

const RUBROS_VALIDOS = new Set(['kiosco', 'libreria', 'veterinaria', 'bazar'])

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

  // Fail-closed por defecto hasta configurar DEMO_SESSION_ENABLED=true en Edge Secrets
  if (Deno.env.get('DEMO_SESSION_ENABLED') !== 'true') {
    return jsonResponse({ error: 'DEMO_SESSION_DISABLED' }, 503)
  }

  let rubro = ''
  try {
    const payload = await req.json()
    rubro = typeof payload?.rubro === 'string' ? payload.rubro.trim().toLowerCase() : ''
  } catch {
    return jsonResponse({ error: 'INVALID_JSON' }, 400)
  }

  if (!RUBROS_VALIDOS.has(rubro)) {
    return jsonResponse({ error: 'INVALID_DEMO_RUBRO' }, 400)
  }

  const upper = rubro.toUpperCase()
  const email = Deno.env.get(`DEMO_ACCOUNT_${upper}_EMAIL`)?.trim()
  const password = Deno.env.get(`DEMO_ACCOUNT_${upper}_PASSWORD`)
  const supabaseUrl = Deno.env.get('SUPABASE_URL')?.trim()
  const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY')?.trim()

  if (!email || !password || !supabaseUrl || !supabaseAnonKey) {
    return jsonResponse({ error: 'DEMO_CREDENTIALS_NOT_CONFIGURED' }, 503)
  }

  const client = createClient(supabaseUrl, supabaseAnonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })

  const { data, error } = await client.auth.signInWithPassword({ email, password })
  if (error || !data?.session) {
    return jsonResponse({ error: 'DEMO_AUTH_FAILED' }, 401)
  }

  return jsonResponse({
    rubro,
    access_token: data.session.access_token,
    refresh_token: data.session.refresh_token,
    expires_at: data.session.expires_at,
  })
})
