-- ============================================================================
-- KIOSKOPOS ARCA PRODUCCION (HITO 1) — 002: TA COMPARTIDO Y CATALOGOS VIA 2
-- TA cifrado compartido por certificado_sha256 (modelo certificado SaaS único
-- delegado wsfe) + catálogos oficiales auditados por operador (Vía 2).
-- ============================================================================
BEGIN;

CREATE TABLE IF NOT EXISTS public.fiscal_ta_produccion (
  certificado_sha256 text PRIMARY KEY CHECK (certificado_sha256 ~ '^[0-9a-f]{64}$'),
  entorno text NOT NULL DEFAULT 'PRODUCCION' CHECK (entorno = 'PRODUCCION'),
  revision bigint NOT NULL DEFAULT 0 CHECK (revision >= 0),
  estado text NOT NULL DEFAULT 'VACIO' CHECK (estado IN ('VACIO', 'PREPARADA', 'ENVIO_INCIERTO', 'DISPONIBLE')),
  intento_id uuid UNIQUE,
  cifrado jsonb,
  vence_en timestamptz,
  actualizado_en timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.fiscal_ta_intentos_produccion (
  id uuid PRIMARY KEY,
  certificado_sha256 text NOT NULL REFERENCES public.fiscal_ta_produccion(certificado_sha256) ON DELETE RESTRICT,
  revision bigint NOT NULL CHECK (revision > 0),
  operacion_origen_id uuid,
  iniciado_en timestamptz NOT NULL DEFAULT now(),
  envio_iniciado_en timestamptz,
  cancelado_en timestamptz,
  resultado jsonb,
  UNIQUE (certificado_sha256, revision)
);

CREATE TABLE IF NOT EXISTS public.fiscal_parametros_produccion (
  revision integer PRIMARY KEY CHECK (revision > 0),
  entorno text NOT NULL DEFAULT 'PRODUCCION' CHECK (entorno = 'PRODUCCION'),
  condiciones jsonb NOT NULL CHECK (jsonb_typeof(condiciones) = 'array' AND jsonb_array_length(condiciones) BETWEEN 1 AND 100),
  alicuotas jsonb NOT NULL CHECK (jsonb_typeof(alicuotas) = 'array' AND jsonb_array_length(alicuotas) BETWEEN 1 AND 100),
  tipos_nc jsonb NOT NULL DEFAULT '[3,8,13]'::jsonb CHECK (jsonb_typeof(tipos_nc) = 'array'),
  fuente_sha256 text NOT NULL CHECK (fuente_sha256 ~ '^[0-9a-f]{64}$'),
  operador_identidad text NOT NULL CHECK (length(btrim(operador_identidad)) BETWEEN 2 AND 160),
  consultado_en timestamptz NOT NULL,
  vence_en timestamptz NOT NULL CHECK (vence_en > consultado_en),
  habilitado boolean NOT NULL DEFAULT false,
  creado_en timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS fiscal_parametros_prod_unico_habilitado
  ON public.fiscal_parametros_produccion(entorno)
  WHERE habilitado = true;

-- RLS fail-closed y revocación total
DO $$
DECLARE
  t text;
  tbls text[] := ARRAY[
    'fiscal_ta_produccion',
    'fiscal_ta_intentos_produccion',
    'fiscal_parametros_produccion'
  ];
BEGIN
  FOREACH t IN ARRAY tbls LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated, service_role', t);
  END LOOP;
END;
$$;

COMMIT;
