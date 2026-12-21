import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1'

function jsonResponse(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  })
}

async function verifyMercadoPagoSignature(
  xSignatureHeader: string | null,
  xRequestId: string | null,
  dataId: string,
  secret: string
): Promise<boolean> {
  if (!xSignatureHeader || !secret || !dataId) return false
  const parts = Object.fromEntries(
    xSignatureHeader.split(',').map((kv) => {
      const [k, v] = kv.trim().split('=')
      return [k, v]
    })
  )
  const ts = parts.ts
  const v1 = parts.v1
  if (!ts || !v1) return false

  const manifest = `id:${dataId};request-id:${xRequestId || ''};ts:${ts};`
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  )
  const sigBuf = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(manifest))
  const computedHex = Array.from(new Uint8Array(sigBuf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')

  if (computedHex.length !== v1.length) return false
  let diff = 0
  for (let i = 0; i < computedHex.length; i++) {
    diff |= computedHex.charCodeAt(i) ^ v1.charCodeAt(i)
  }
  return diff === 0
}

function addDaysIsoDate(baseYmd: string | null | undefined, days: number): string {
  const today = new Date()
  today.setUTCHours(0, 0, 0, 0)
  let base = today
  if (baseYmd && /^\d{4}-\d{2}-\d{2}/.test(baseYmd)) {
    const parsed = new Date(`${baseYmd.slice(0, 10)}T00:00:00Z`)
    if (!isNaN(parsed.getTime()) && parsed > today) {
      base = parsed
    }
  }
  base.setUTCDate(base.getUTCDate() + days)
  return base.toISOString().slice(0, 10)
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') {
    return jsonResponse({ error: 'METHOD_NOT_ALLOWED' }, 405)
  }

  if (Deno.env.get('MP_BILLING_ENABLED') !== 'true') {
    return jsonResponse({ error: 'MP_BILLING_DISABLED' }, 503)
  }

  const mpAccessToken = Deno.env.get('MP_BILLING_ACCESS_TOKEN')?.trim()
  const webhookSecret = Deno.env.get('MP_BILLING_WEBHOOK_SECRET')?.trim()
  const supabaseUrl = Deno.env.get('SUPABASE_URL')?.trim()
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')?.trim()

  if (!mpAccessToken || !webhookSecret || !supabaseUrl || !serviceRoleKey) {
    return jsonResponse({ error: 'MP_BILLING_MISCONFIGURED' }, 503)
  }

  const url = new URL(req.url)
  const payload = await req.json().catch(() => ({}))
  const topic = String(payload?.type || url.searchParams.get('type') || payload?.topic || '')
  const dataId = String(payload?.data?.id || url.searchParams.get('data.id') || '')

  const validSig = await verifyMercadoPagoSignature(
    req.headers.get('x-signature'),
    req.headers.get('x-request-id'),
    dataId,
    webhookSecret
  )
  if (!validSig) {
    return jsonResponse({ error: 'INVALID_WEBHOOK_SIGNATURE' }, 401)
  }

  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })

  const eventKey = `${topic}:${dataId}`
  const { data: existingEvent } = await adminClient
    .from('suscripciones_mp_eventos')
    .select('id')
    .eq('mp_event_key', eventKey)
    .maybeSingle()

  if (existingEvent) {
    return jsonResponse({ ok: true, idempotent: true })
  }

  if (topic === 'subscription_preapproval') {
    const preRes = await fetch(`https://api.mercadopago.com/preapproval/${encodeURIComponent(dataId)}`, {
      headers: { Authorization: `Bearer ${mpAccessToken}` },
    })
    if (!preRes.ok) return jsonResponse({ error: 'MP_FETCH_FAILED' }, 502)
    const pre = await preRes.json()
    const statusMap: Record<string, string> = {
      authorized: 'AUTHORIZED',
      paused: 'PAUSED',
      cancelled: 'CANCELLED',
      pending: 'PENDING',
    }
    const mapped = statusMap[String(pre?.status || '').toLowerCase()] || 'PENDING'

    await adminClient
      .from('suscripciones_mp_preapproval')
      .update({
        estado: mapped,
        proximo_cobro_en: pre?.next_payment_date || null,
        updated_at: new Date().toISOString(),
      })
      .eq('mp_preapproval_id', String(dataId))

    await adminClient.from('suscripciones_mp_eventos').insert({
      mp_event_key: eventKey,
      mp_topic: topic,
      mp_resource_id: dataId,
      kiosco_id: pre?.external_reference || null,
      resultado: `STATUS_${mapped}`,
    })
    return jsonResponse({ ok: true })
  }

  if (topic === 'subscription_authorized_payment' || topic === 'payment') {
    const payRes = await fetch(`https://api.mercadopago.com/v1/payments/${encodeURIComponent(dataId)}`, {
      headers: { Authorization: `Bearer ${mpAccessToken}` },
    })
    if (!payRes.ok) return jsonResponse({ error: 'MP_PAYMENT_FETCH_FAILED' }, 502)
    const payment = await payRes.json()
    const kioscoId = String(payment?.external_reference || '').trim()

    if (payment?.status === 'approved' && kioscoId) {
      const { data: subActual } = await adminClient
        .from('suscripciones')
        .select('id, fecha_vencimiento')
        .eq('kiosco_id', kioscoId)
        .order('fecha_vencimiento', { ascending: false })
        .limit(1)
        .maybeSingle()

      if (subActual?.id) {
        const nuevaVigencia = addDaysIsoDate(subActual.fecha_vencimiento, 30)
        await adminClient
          .from('suscripciones')
          .update({ estado: 'ACTIVA', fecha_vencimiento: nuevaVigencia })
          .eq('id', subActual.id)

        await adminClient
          .from('kioscos')
          .update({ estado_suscripcion: 'ACTIVO' })
          .eq('id', kioscoId)

        await adminClient.from('pagos_suscripcion').insert({
          suscripcion_id: subActual.id,
          monto: Number(payment?.transaction_amount || 0),
          fecha_pago: new Date().toISOString(),
          medio_pago: 'MERCADOPAGO',
          meses: 1,
        })
      }

      await adminClient.from('suscripciones_mp_eventos').insert({
        mp_event_key: eventKey,
        mp_topic: topic,
        mp_resource_id: dataId,
        kiosco_id: kioscoId,
        resultado: 'RENEWED_30_DAYS',
      })
      return jsonResponse({ ok: true, renewed: true })
    }
  }

  return jsonResponse({ ok: true, ignored: true })
})
