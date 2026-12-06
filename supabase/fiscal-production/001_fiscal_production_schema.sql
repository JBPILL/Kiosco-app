-- ============================================================================
-- KIOSKOPOS ARCA PRODUCCION (HITO 1) — 001: ESQUEMA FISCAL PRODUCTIVO
-- Aditivo, idempotente, aislado de pilot-fiscal (HOMOLOGACION) y de los 56
-- scripts comerciales. RLS estricto cerrado por defecto; acceso sólo vía RPC
-- SECURITY DEFINER otorgada a service_role.
-- ============================================================================
BEGIN;

CREATE OR REPLACE FUNCTION public.fiscal_produccion_registro_inmutable()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  RAISE EXCEPTION 'FISCAL_PRODUCCION_REGISTRO_INMUTABLE';
END;
$$;
ALTER FUNCTION public.fiscal_produccion_registro_inmutable() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.fiscal_produccion_registro_inmutable() FROM PUBLIC, anon, authenticated, service_role;

-- 1. Ficha fiscal persistente multi-tenant por comercio (kiosco_id).
-- Soporta certificado SaaS único delegado (wsfe): múltiples kiosco_id pueden
-- compartir (credencial_id, certificado_sha256) sin restricción UNIQUE global.
CREATE TABLE IF NOT EXISTS public.fiscal_emisores_produccion (
  kiosco_id uuid PRIMARY KEY REFERENCES public.kioscos(id) ON DELETE CASCADE,
  entorno text NOT NULL DEFAULT 'PRODUCCION' CHECK (entorno = 'PRODUCCION'),
  cuit_emisor text NOT NULL CHECK (cuit_emisor ~ '^[0-9]{11}$'),
  punto_venta integer NOT NULL CHECK (punto_venta BETWEEN 1 AND 99999),
  razon_social text NOT NULL CHECK (length(btrim(razon_social)) BETWEEN 2 AND 160),
  domicilio_comercial text NOT NULL CHECK (length(btrim(domicilio_comercial)) BETWEEN 3 AND 240),
  condicion_iva text NOT NULL CHECK (condicion_iva IN ('RESPONSABLE_INSCRIPTO', 'MONOTRIBUTO', 'EXENTO')),
  ingresos_brutos text NOT NULL CHECK (length(btrim(ingresos_brutos)) BETWEEN 2 AND 60),
  inicio_actividades text NOT NULL CHECK (inicio_actividades ~ '^[0-9]{8}$'),
  credencial_id uuid NOT NULL,
  certificado_sha256 text NOT NULL CHECK (certificado_sha256 ~ '^[0-9a-f]{64}$'),
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  habilitado boolean NOT NULL DEFAULT false,
  creado_en timestamptz NOT NULL DEFAULT now(),
  actualizado_en timestamptz NOT NULL DEFAULT now(),
  actualizado_por uuid REFERENCES public.usuarios(id)
);
CREATE INDEX IF NOT EXISTS fiscal_emisores_prod_cert_idx
  ON public.fiscal_emisores_produccion(certificado_sha256, credencial_id);

-- 2. Operaciones y series de Facturas A/B/C (CbteTipo 1, 6, 11) en Producción
CREATE TABLE IF NOT EXISTS public.fiscal_operaciones_produccion (
  id uuid PRIMARY KEY,
  kiosco_id uuid NOT NULL REFERENCES public.kioscos(id) ON DELETE RESTRICT,
  venta_id uuid NOT NULL REFERENCES public.ventas(id) ON DELETE RESTRICT,
  usuario_id uuid NOT NULL REFERENCES public.usuarios(id) ON DELETE RESTRICT,
  actor_auth_id uuid NOT NULL,
  entorno text NOT NULL DEFAULT 'PRODUCCION' CHECK (entorno = 'PRODUCCION'),
  estado text NOT NULL DEFAULT 'PREPARADA' CHECK (estado IN ('PREPARADA', 'CANCELADA', 'SUSTITUIDA', 'RECHAZO_CORREGIDO')),
  datos_preparacion jsonb NOT NULL,
  venta_snapshot jsonb NOT NULL,
  creado_en timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS fiscal_operacion_prod_activa_venta
  ON public.fiscal_operaciones_produccion(kiosco_id, venta_id, entorno)
  WHERE estado = 'PREPARADA';

CREATE TABLE IF NOT EXISTS public.fiscal_series_produccion (
  cuit_emisor text NOT NULL CHECK (cuit_emisor ~ '^[0-9]{11}$'),
  punto_venta integer NOT NULL CHECK (punto_venta BETWEEN 1 AND 99999),
  tipo_comprobante smallint NOT NULL CHECK (tipo_comprobante IN (1, 6, 11)),
  ultimo_observado integer NOT NULL CHECK (ultimo_observado BETWEEN 0 AND 99999999),
  observado_en timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (cuit_emisor, punto_venta, tipo_comprobante)
);

CREATE TABLE IF NOT EXISTS public.fiscal_reservas_produccion (
  operacion_id uuid PRIMARY KEY REFERENCES public.fiscal_operaciones_produccion(id) ON DELETE RESTRICT,
  cuit_emisor text NOT NULL CHECK (cuit_emisor ~ '^[0-9]{11}$'),
  punto_venta integer NOT NULL CHECK (punto_venta BETWEEN 1 AND 99999),
  tipo_comprobante smallint NOT NULL CHECK (tipo_comprobante IN (1, 6, 11)),
  numero integer NOT NULL CHECK (numero BETWEEN 1 AND 99999999),
  estado text NOT NULL DEFAULT 'RESERVADA' CHECK (estado IN ('RESERVADA', 'ENVIO_INCIERTO', 'AUTORIZADA', 'RECHAZO_CORREGIDO')),
  intento_id uuid UNIQUE,
  solicitud_sha256 text NOT NULL CHECK (solicitud_sha256 ~ '^[0-9a-f]{64}$'),
  creado_en timestamptz NOT NULL DEFAULT now(),
  intento_en timestamptz,
  FOREIGN KEY (cuit_emisor, punto_venta, tipo_comprobante)
    REFERENCES public.fiscal_series_produccion(cuit_emisor, punto_venta, tipo_comprobante)
    ON DELETE RESTRICT
);
CREATE UNIQUE INDEX IF NOT EXISTS fiscal_reserva_prod_pendiente_serie
  ON public.fiscal_reservas_produccion(cuit_emisor, punto_venta, tipo_comprobante)
  WHERE estado IN ('RESERVADA', 'ENVIO_INCIERTO');
CREATE UNIQUE INDEX IF NOT EXISTS fiscal_reserva_prod_numero_unico
  ON public.fiscal_reservas_produccion(cuit_emisor, punto_venta, tipo_comprobante, numero);

CREATE TABLE IF NOT EXISTS public.fiscal_solicitudes_produccion (
  operacion_id uuid PRIMARY KEY REFERENCES public.fiscal_reservas_produccion(operacion_id) ON DELETE RESTRICT,
  cuerpo_canonico text NOT NULL CHECK (octet_length(cuerpo_canonico) BETWEEN 2 AND 262144),
  cuerpo jsonb NOT NULL CHECK (cuerpo = cuerpo_canonico::jsonb),
  solicitud_sha256 text NOT NULL CHECK (solicitud_sha256 ~ '^[0-9a-f]{64}$'),
  presentacion_emisor jsonb NOT NULL,
  creado_en timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.fiscal_autorizaciones_produccion (
  operacion_id uuid PRIMARY KEY REFERENCES public.fiscal_reservas_produccion(operacion_id) ON DELETE RESTRICT,
  intento_id uuid NOT NULL,
  solicitud_sha256 text NOT NULL CHECK (solicitud_sha256 ~ '^[0-9a-f]{64}$'),
  cae text NOT NULL CHECK (cae ~ '^[0-9]{14}$' AND cae <> '00000000000000'),
  vencimiento text NOT NULL CHECK (vencimiento ~ '^[0-9]{8}$'),
  procesado_en text NOT NULL,
  resultado jsonb NOT NULL,
  confirmado_en timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.fiscal_reconciliaciones_produccion (
  id uuid PRIMARY KEY,
  operacion_id uuid NOT NULL REFERENCES public.fiscal_reservas_produccion(operacion_id) ON DELETE RESTRICT,
  intento_id uuid,
  solicitud_sha256 text NOT NULL CHECK (solicitud_sha256 ~ '^[0-9a-f]{64}$'),
  decision jsonb NOT NULL,
  resultado jsonb NOT NULL,
  consultado_en timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.fiscal_respuestas_emision_produccion (
  operacion_id uuid NOT NULL REFERENCES public.fiscal_reservas_produccion(operacion_id) ON DELETE RESTRICT,
  intento_id uuid NOT NULL,
  actor_auth_id uuid NOT NULL,
  solicitud_sha256 text NOT NULL CHECK (solicitud_sha256 ~ '^[0-9a-f]{64}$'),
  respuesta jsonb NOT NULL,
  registrado_en timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (operacion_id, intento_id)
);

-- 3. Notas de Crédito A/B/C (CbteTipo 3, 8, 13) en Producción
CREATE TABLE IF NOT EXISTS public.fiscal_nc_series_produccion (
  cuit_emisor text NOT NULL CHECK (cuit_emisor ~ '^[0-9]{11}$'),
  punto_venta integer NOT NULL CHECK (punto_venta BETWEEN 1 AND 99999),
  tipo_comprobante smallint NOT NULL CHECK (tipo_comprobante IN (3, 8, 13)),
  ultimo_observado integer NOT NULL CHECK (ultimo_observado BETWEEN 0 AND 99999999),
  observado_en timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (cuit_emisor, punto_venta, tipo_comprobante)
);

CREATE TABLE IF NOT EXISTS public.fiscal_nc_operaciones_produccion (
  id uuid PRIMARY KEY,
  kiosco_id uuid NOT NULL REFERENCES public.kioscos(id) ON DELETE RESTRICT,
  venta_id uuid NOT NULL REFERENCES public.ventas(id) ON DELETE RESTRICT,
  operacion_origen_id uuid NOT NULL REFERENCES public.fiscal_autorizaciones_produccion(operacion_id) ON DELETE RESTRICT,
  usuario_id uuid NOT NULL REFERENCES public.usuarios(id) ON DELETE RESTRICT,
  actor_auth_id uuid NOT NULL,
  entorno text NOT NULL DEFAULT 'PRODUCCION' CHECK (entorno = 'PRODUCCION'),
  estado text NOT NULL DEFAULT 'BORRADOR' CHECK (estado IN ('BORRADOR', 'CANCELADA', 'RESERVADA', 'ENVIO_INCIERTO', 'AUTORIZADA', 'CONFLICTO')),
  solicitud jsonb NOT NULL,
  solicitud_sha256 text NOT NULL CHECK (solicitud_sha256 ~ '^[0-9a-f]{64}$'),
  creado_en timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.fiscal_nc_reservas_produccion (
  solicitud_id uuid PRIMARY KEY REFERENCES public.fiscal_nc_operaciones_produccion(id) ON DELETE RESTRICT,
  cuit_emisor text NOT NULL CHECK (cuit_emisor ~ '^[0-9]{11}$'),
  punto_venta integer NOT NULL CHECK (punto_venta BETWEEN 1 AND 99999),
  tipo_comprobante smallint NOT NULL CHECK (tipo_comprobante IN (3, 8, 13)),
  numero integer NOT NULL CHECK (numero BETWEEN 1 AND 99999999),
  estado text NOT NULL DEFAULT 'RESERVADA' CHECK (estado IN ('RESERVADA', 'ENVIO_INCIERTO', 'AUTORIZADA', 'CONFLICTO')),
  intento_id uuid UNIQUE,
  cuerpo_canonico text NOT NULL CHECK (octet_length(cuerpo_canonico) BETWEEN 2 AND 262144),
  cuerpo_sha256 text NOT NULL CHECK (cuerpo_sha256 ~ '^[0-9a-f]{64}$'),
  creado_en timestamptz NOT NULL DEFAULT now(),
  intento_en timestamptz,
  FOREIGN KEY (cuit_emisor, punto_venta, tipo_comprobante)
    REFERENCES public.fiscal_nc_series_produccion(cuit_emisor, punto_venta, tipo_comprobante)
    ON DELETE RESTRICT
);
CREATE UNIQUE INDEX IF NOT EXISTS fiscal_nc_reserva_prod_pendiente_serie
  ON public.fiscal_nc_reservas_produccion(cuit_emisor, punto_venta, tipo_comprobante)
  WHERE estado IN ('RESERVADA', 'ENVIO_INCIERTO');
CREATE UNIQUE INDEX IF NOT EXISTS fiscal_nc_reserva_prod_numero_unico
  ON public.fiscal_nc_reservas_produccion(cuit_emisor, punto_venta, tipo_comprobante, numero);

CREATE TABLE IF NOT EXISTS public.fiscal_nc_intenciones_produccion (
  solicitud_id uuid PRIMARY KEY REFERENCES public.fiscal_nc_reservas_produccion(solicitud_id) ON DELETE RESTRICT,
  intento_id uuid NOT NULL UNIQUE,
  actor_auth_id uuid NOT NULL,
  cuerpo_sha256 text NOT NULL CHECK (cuerpo_sha256 ~ '^[0-9a-f]{64}$'),
  registrado_en timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.fiscal_nc_autorizaciones_produccion (
  solicitud_id uuid PRIMARY KEY REFERENCES public.fiscal_nc_reservas_produccion(solicitud_id) ON DELETE RESTRICT,
  intento_id uuid NOT NULL,
  cuerpo_sha256 text NOT NULL CHECK (cuerpo_sha256 ~ '^[0-9a-f]{64}$'),
  cuit_emisor text NOT NULL CHECK (cuit_emisor ~ '^[0-9]{11}$'),
  punto_venta integer NOT NULL CHECK (punto_venta BETWEEN 1 AND 99999),
  tipo_comprobante smallint NOT NULL CHECK (tipo_comprobante IN (3, 8, 13)),
  numero integer NOT NULL CHECK (numero BETWEEN 1 AND 99999999),
  cae text NOT NULL CHECK (cae ~ '^[0-9]{14}$' AND cae <> '00000000000000'),
  vencimiento text NOT NULL CHECK (vencimiento ~ '^[0-9]{8}$'),
  resultado jsonb NOT NULL,
  confirmado_en timestamptz NOT NULL DEFAULT now(),
  UNIQUE (cuit_emisor, punto_venta, tipo_comprobante, numero)
);

CREATE TABLE IF NOT EXISTS public.fiscal_nc_reconciliaciones_produccion (
  id uuid PRIMARY KEY,
  solicitud_id uuid NOT NULL REFERENCES public.fiscal_nc_reservas_produccion(solicitud_id) ON DELETE RESTRICT,
  intento_id uuid,
  cuerpo_sha256 text NOT NULL CHECK (cuerpo_sha256 ~ '^[0-9a-f]{64}$'),
  decision jsonb NOT NULL,
  resultado jsonb NOT NULL,
  consultado_en timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.fiscal_nc_aplicaciones_produccion (
  solicitud_id uuid PRIMARY KEY REFERENCES public.fiscal_nc_autorizaciones_produccion(solicitud_id) ON DELETE RESTRICT,
  devolucion_id uuid NOT NULL UNIQUE REFERENCES public.devoluciones_venta(id) ON DELETE RESTRICT,
  kiosco_id uuid NOT NULL REFERENCES public.kioscos(id) ON DELETE RESTRICT,
  venta_id uuid NOT NULL REFERENCES public.ventas(id) ON DELETE RESTRICT,
  sesion_caja_id uuid NOT NULL REFERENCES public.sesiones_caja(id) ON DELETE RESTRICT,
  importe numeric(12, 2) NOT NULL CHECK (importe > 0),
  resultado jsonb NOT NULL,
  aplicado_en timestamptz NOT NULL DEFAULT now()
);

-- 4. Triggers de inmutabilidad append-only (idempotentes)
DO $$
DECLARE
  t text;
  tbls text[] := ARRAY[
    'fiscal_solicitudes_produccion',
    'fiscal_autorizaciones_produccion',
    'fiscal_reconciliaciones_produccion',
    'fiscal_respuestas_emision_produccion',
    'fiscal_nc_intenciones_produccion',
    'fiscal_nc_autorizaciones_produccion',
    'fiscal_nc_reconciliaciones_produccion',
    'fiscal_nc_aplicaciones_produccion'
  ];
BEGIN
  FOREACH t IN ARRAY tbls LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', t || '_inmutable', t);
    EXECUTE format(
      'CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.fiscal_produccion_registro_inmutable()',
      t || '_inmutable',
      t
    );
  END LOOP;
END;
$$;

-- 5. RLS fail-closed y revocación total en todas las tablas del archivo 001
DO $$
DECLARE
  t text;
  tbls text[] := ARRAY[
    'fiscal_emisores_produccion',
    'fiscal_operaciones_produccion',
    'fiscal_series_produccion',
    'fiscal_reservas_produccion',
    'fiscal_solicitudes_produccion',
    'fiscal_autorizaciones_produccion',
    'fiscal_reconciliaciones_produccion',
    'fiscal_respuestas_emision_produccion',
    'fiscal_nc_series_produccion',
    'fiscal_nc_operaciones_produccion',
    'fiscal_nc_reservas_produccion',
    'fiscal_nc_intenciones_produccion',
    'fiscal_nc_autorizaciones_produccion',
    'fiscal_nc_reconciliaciones_produccion',
    'fiscal_nc_aplicaciones_produccion'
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
