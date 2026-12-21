# Guía Rápida de Activación: Sentry (Punto 6), Demos (Punto 9) y Suscripciones Mercado Pago (Punto 8)

Todo el código de integración ya se encuentra implementado y **cerrado por defecto (*fail-closed*)** mediante variables de entorno, sin requerir cambios de código cuando crees las cuentas.

---

## 1. Conectar Monitoreo de Errores (Sentry Free · 3 minutos)

1. Crear cuenta gratuita en [sentry.io](https://sentry.io) → **Create Project → Browser JavaScript / React**.
2. Copiar el **DSN** del proyecto (`https://<public_key>@oXXXX.ingest.us.sentry.io/<project_id>`).
3. En **Vercel → Settings → Environment Variables** (entorno `Production`), agregar:
   - `VITE_SENTRY_DSN` = *(pegar DSN)*
   - `VITE_SENTRY_ENVIRONMENT` = `production`
   - `VITE_APP_RELEASE` = `alpaso-pos@1.0.0`
4. Hacer **Redeploy** en Vercel.
   - *Nota de seguridad:* `src/lib/errorMonitoring.ts` filtra automáticamente JWTs, tokens `Bearer`, emails, URIs y CUITs antes de enviar cualquier evento, sin agregar librerías pesadas al bundle.

---

## 2. Configurar WhatsApp Comercial y Demos Protegidas (Punto 9)

1. **WhatsApp de Ventas en Landing y Banner Demo:**
   - En **Vercel → Environment Variables**, definir:
     - `VITE_PUBLIC_WHATSAPP_VENTAS` = `549...` *(tu número con código de país sin `+` ni espacios)*.
2. **Reset Nocturno Automático de las 4 Demos (opcional en Supabase):**
   - Ejecutar `supabase/commercial-billing/002_demo_commerces_nightly_reset.sql` en el SQL Editor de Supabase y habilitar `pg_cron` para reponer stock de muestra todas las madrugadas.
3. **Autenticación Demo desde Servidor (opcional):**
   - Si cambiás las contraseñas de las 4 cuentas demo y no querés exponerlas en el navegador:
     - Cargar en Supabase Edge Secrets: `DEMO_SESSION_ENABLED=true` y `DEMO_ACCOUNT_{KIOSCO|LIBRERIA|VETERINARIA|BAZAR}_{EMAIL|PASSWORD}`.
     - Desplegar `npx supabase functions deploy demo-session --no-verify-jwt`.
     - En Vercel activar `VITE_KIOSKO_DEMO_EDGE_AUTH=true`.

---

## 3. Conectar Suscripciones Recurrentes Mercado Pago (Punto 8 · Preapproval)

> **Importante:** Este flujo usa **Mercado Pago Suscripciones Online (Preapproval)** para cobrar tu abono mensual SaaS. **Mercado Pago Point** (posnet físico) quedó retirado.

1. Crear aplicación en [Mercado Pago Developers](https://www.mercadopago.com.ar/developers/panel/app).
2. Activar credenciales productivas y configurar **Webhooks**:
   - URL de notificación: `https://<PROYECTO>.supabase.co/functions/v1/billing-mp-webhook`
   - Eventos a marcar: **Planes y suscripciones (`subscription_preapproval`, `subscription_authorized_payment`)** y **Pagos (`payment`)**.
   - Copiar la **Clave secreta de firma (`x-signature`)** del webhook y el **Access Token** (`APP_USR-...`).
3. Aplicar la migración aditiva `supabase/commercial-billing/001_mp_preapproval_subscriptions.sql` en Supabase (primero probar en Staging `acoyfwwmhaeruciyedri`).
4. Cargar secretos en Supabase Edge Secrets:
   - `MP_BILLING_ENABLED=true`
   - `MP_BILLING_ACCESS_TOKEN=APP_USR-...`
   - `MP_BILLING_WEBHOOK_SECRET=...`
   - `MP_BILLING_BACK_URL=https://<TU-DOMINIO>/config?tab=suscripcion`
5. Desplegar las 2 funciones:
   - `npx supabase functions deploy billing-mp-subscribe`
   - `npx supabase functions deploy billing-mp-webhook --no-verify-jwt`
6. En **Vercel → Environment Variables**, activar:
   - `VITE_KIOSKO_MP_SUBSCRIPTIONS_ENABLED=true` y redesplegar.
