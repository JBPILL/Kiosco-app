-- =============================================================================
-- Suscripciones Recurrentes Automáticas con Mercado Pago Preapproval (Punto 8)
-- Migración aditiva (aplicar al activar MP_BILLING_ENABLED=true en Supabase).
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.suscripciones_mp_preapproval (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kiosco_id uuid NOT NULL REFERENCES public.kioscos(id) ON DELETE CASCADE,
  plan_id uuid NOT NULL REFERENCES public.planes(id) ON DELETE RESTRICT,
  mp_preapproval_id text NOT NULL UNIQUE,
  mp_init_point text NOT NULL,
  estado text NOT NULL DEFAULT 'PENDING'
    CHECK (estado IN ('PENDING', 'AUTHORIZED', 'PAUSED', 'CANCELLED')),
  monto_mensual numeric(12, 2) NOT NULL CHECK (monto_mensual > 0),
  ultimo_pago_mp_id text,
  proximo_cobro_en timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_suscripciones_mp_kiosco
  ON public.suscripciones_mp_preapproval (kiosco_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.suscripciones_mp_eventos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mp_event_key text NOT NULL UNIQUE,
  mp_topic text NOT NULL,
  mp_resource_id text NOT NULL,
  kiosco_id uuid REFERENCES public.kioscos(id) ON DELETE SET NULL,
  resultado text NOT NULL,
  processed_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.suscripciones_mp_preapproval ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.suscripciones_mp_eventos ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.suscripciones_mp_preapproval FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.suscripciones_mp_eventos FROM PUBLIC, anon, authenticated;

GRANT SELECT ON public.suscripciones_mp_preapproval TO authenticated;
GRANT ALL ON public.suscripciones_mp_preapproval TO service_role;
GRANT ALL ON public.suscripciones_mp_eventos TO service_role;

DROP POLICY IF EXISTS suscripciones_mp_select_owner ON public.suscripciones_mp_preapproval;
CREATE POLICY suscripciones_mp_select_owner
  ON public.suscripciones_mp_preapproval
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.usuarios u
      WHERE u.auth_user_id = auth.uid()
        AND u.activo = true
        AND (
          u.es_superadmin = true
          OR (u.kiosco_id = suscripciones_mp_preapproval.kiosco_id AND u.rol = 'DUEÑO')
        )
    )
  );
