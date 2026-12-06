-- ============================================================================
-- KIOSKOPOS ARCA PRODUCCION (HITO 1) — 003: RPCS SECURITY DEFINER
-- Ficha fiscal multi-tenant persistente, coordinación de TA compartido por
-- certificado_sha256 (certificado SaaS delegado wsfe), importación Vía 2 de
-- catálogos y reservas/intenciones durables con advisory locks y gate comercial.
-- ============================================================================
BEGIN;

-- 1. Guardar / actualizar ficha fiscal persistente por comercio (kiosco_id)
CREATE OR REPLACE FUNCTION public.guardar_emisor_fiscal_produccion(
  p_actor_auth_id uuid,
  p_kiosco_id uuid,
  p_cuit_emisor text,
  p_punto_venta integer,
  p_razon_social text,
  p_domicilio_comercial text,
  p_condicion_iva text,
  p_ingresos_brutos text,
  p_inicio_actividades text,
  p_credencial_id uuid,
  p_certificado_sha256 text,
  p_revision integer DEFAULT 1,
  p_habilitado boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_actor public.usuarios%ROWTYPE;
  v_row public.fiscal_emisores_produccion%ROWTYPE;
BEGIN
  IF p_actor_auth_id IS NULL OR p_kiosco_id IS NULL THEN
    RAISE EXCEPTION 'FISCAL_PRODUCCION_PARAMETROS_INVALIDOS';
  END IF;

  SELECT * INTO v_actor
  FROM public.usuarios
  WHERE auth_user_id = p_actor_auth_id AND activo = true
  LIMIT 1;

  IF NOT FOUND OR (NOT v_actor.es_superadmin AND NOT (v_actor.kiosco_id = p_kiosco_id AND v_actor.rol = 'DUEÑO')) THEN
    RAISE EXCEPTION 'FISCAL_PRODUCCION_NO_AUTORIZADO';
  END IF;

  PERFORM public.exigir_comercio_operativo(p_kiosco_id);
  PERFORM pg_advisory_xact_lock(hashtext('fiscal_emisor_prod:' || p_kiosco_id::text));

  INSERT INTO public.fiscal_emisores_produccion (
    kiosco_id, entorno, cuit_emisor, punto_venta, razon_social, domicilio_comercial,
    condicion_iva, ingresos_brutos, inicio_actividades, credencial_id,
    certificado_sha256, revision, habilitado, actualizado_en, actualizado_por
  ) VALUES (
    p_kiosco_id, 'PRODUCCION', btrim(p_cuit_emisor), p_punto_venta, btrim(p_razon_social),
    btrim(p_domicilio_comercial), btrim(p_condicion_iva), btrim(p_ingresos_brutos),
    btrim(p_inicio_actividades), p_credencial_id, lower(btrim(p_certificado_sha256)),
    p_revision, COALESCE(p_habilitado, false), now(), v_actor.id
  )
  ON CONFLICT (kiosco_id) DO UPDATE SET
    cuit_emisor = EXCLUDED.cuit_emisor,
    punto_venta = EXCLUDED.punto_venta,
    razon_social = EXCLUDED.razon_social,
    domicilio_comercial = EXCLUDED.domicilio_comercial,
    condicion_iva = EXCLUDED.condicion_iva,
    ingresos_brutos = EXCLUDED.ingresos_brutos,
    inicio_actividades = EXCLUDED.inicio_actividades,
    credencial_id = EXCLUDED.credencial_id,
    certificado_sha256 = EXCLUDED.certificado_sha256,
    revision = EXCLUDED.revision,
    habilitado = EXCLUDED.habilitado,
    actualizado_en = now(),
    actualizado_por = v_actor.id
  RETURNING * INTO v_row;

  RETURN jsonb_build_object(
    'kiosco_id', v_row.kiosco_id,
    'entorno', v_row.entorno,
    'cuit_emisor', v_row.cuit_emisor,
    'punto_venta', v_row.punto_venta,
    'razon_social', v_row.razon_social,
    'domicilio_comercial', v_row.domicilio_comercial,
    'condicion_iva', v_row.condicion_iva,
    'ingresos_brutos', v_row.ingresos_brutos,
    'inicio_actividades', v_row.inicio_actividades,
    'credencial_id', v_row.credencial_id,
    'certificado_sha256', v_row.certificado_sha256,
    'revision', v_row.revision,
    'habilitado', v_row.habilitado,
    'actualizado_en', v_row.actualizado_en
  );
END;
$$;

-- 2. Cargar ficha fiscal persistente de un comercio (solo lectura autorizada)
CREATE OR REPLACE FUNCTION public.cargar_emisor_fiscal_produccion(
  p_actor_auth_id uuid,
  p_kiosco_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_actor public.usuarios%ROWTYPE;
  v_row public.fiscal_emisores_produccion%ROWTYPE;
BEGIN
  IF p_actor_auth_id IS NULL OR p_kiosco_id IS NULL THEN
    RAISE EXCEPTION 'FISCAL_PRODUCCION_PARAMETROS_INVALIDOS';
  END IF;

  SELECT * INTO v_actor
  FROM public.usuarios
  WHERE auth_user_id = p_actor_auth_id AND activo = true
  LIMIT 1;

  IF NOT FOUND OR (NOT v_actor.es_superadmin AND v_actor.kiosco_id IS DISTINCT FROM p_kiosco_id) THEN
    RAISE EXCEPTION 'FISCAL_PRODUCCION_NO_AUTORIZADO';
  END IF;

  SELECT * INTO v_row
  FROM public.fiscal_emisores_produccion
  WHERE kiosco_id = p_kiosco_id;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  RETURN jsonb_build_object(
    'kiosco_id', v_row.kiosco_id,
    'entorno', v_row.entorno,
    'cuit_emisor', v_row.cuit_emisor,
    'punto_venta', v_row.punto_venta,
    'razon_social', v_row.razon_social,
    'domicilio_comercial', v_row.domicilio_comercial,
    'condicion_iva', v_row.condicion_iva,
    'ingresos_brutos', v_row.ingresos_brutos,
    'inicio_actividades', v_row.inicio_actividades,
    'credencial_id', v_row.credencial_id,
    'certificado_sha256', v_row.certificado_sha256,
    'revision', v_row.revision,
    'habilitado', v_row.habilitado,
    'creado_en', v_row.creado_en,
    'actualizado_en', v_row.actualizado_en
  );
END;
$$;

-- 3. Coordinación de TA cifrado compartido por certificado_sha256 (2 fases CAS)
CREATE OR REPLACE FUNCTION public.solicitar_ta_produccion(
  p_operacion_id uuid,
  p_credencial_id uuid,
  p_huella text,
  p_revision integer,
  p_intento_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_ta public.fiscal_ta_produccion%ROWTYPE;
  v_next_rev bigint;
BEGIN
  IF p_credencial_id IS NULL OR p_intento_id IS NULL OR p_huella !~ '^[0-9a-f]{64}$' OR p_revision < 1 THEN
    RAISE EXCEPTION 'FISCAL_TA_PROD_PARAMETROS_INVALIDOS';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.fiscal_emisores_produccion
    WHERE credencial_id = p_credencial_id
      AND certificado_sha256 = p_huella
      AND revision = p_revision
      AND habilitado = true
  ) THEN
    RAISE EXCEPTION 'FISCAL_TA_PROD_EMISOR_NO_HABILITADO';
  END IF;

  INSERT INTO public.fiscal_ta_produccion (certificado_sha256)
  VALUES (p_huella)
  ON CONFLICT (certificado_sha256) DO NOTHING;

  SELECT * INTO v_ta
  FROM public.fiscal_ta_produccion
  WHERE certificado_sha256 = p_huella
  FOR UPDATE;

  IF v_ta.estado = 'DISPONIBLE' AND v_ta.cifrado IS NOT NULL AND v_ta.vence_en > now() + interval '60 seconds' THEN
    RETURN jsonb_build_object(
      'estado', 'DISPONIBLE',
      'nuevo_intento', false,
      'revision', v_ta.revision,
      'cifrado', v_ta.cifrado
    );
  END IF;

  IF v_ta.estado IN ('PREPARADA', 'ENVIO_INCIERTO') THEN
    RETURN jsonb_build_object(
      'estado', v_ta.estado,
      'nuevo_intento', false,
      'revision', v_ta.revision
    );
  END IF;

  v_next_rev := v_ta.revision + 1;
  UPDATE public.fiscal_ta_produccion
  SET revision = v_next_rev,
      estado = 'PREPARADA',
      intento_id = p_intento_id,
      actualizado_en = now()
  WHERE certificado_sha256 = p_huella;

  INSERT INTO public.fiscal_ta_intentos_produccion (id, certificado_sha256, revision, operacion_origen_id)
  VALUES (p_intento_id, p_huella, v_next_rev, p_operacion_id);

  RETURN jsonb_build_object(
    'estado', 'RENOVAR',
    'nuevo_intento', true,
    'intento_id', p_intento_id,
    'revision', v_next_rev
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.iniciar_envio_ta_produccion(
  p_operacion_id uuid,
  p_credencial_id uuid,
  p_huella text,
  p_revision integer,
  p_intento_id uuid,
  p_generacion bigint
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_ta public.fiscal_ta_produccion%ROWTYPE;
BEGIN
  SELECT * INTO v_ta
  FROM public.fiscal_ta_produccion
  WHERE certificado_sha256 = p_huella
  FOR UPDATE;

  IF NOT FOUND OR v_ta.estado <> 'PREPARADA' OR v_ta.intento_id IS DISTINCT FROM p_intento_id OR v_ta.revision <> p_generacion THEN
    RAISE EXCEPTION 'FISCAL_TA_PROD_TRANSICION_INVALIDA';
  END IF;

  UPDATE public.fiscal_ta_produccion
  SET estado = 'ENVIO_INCIERTO',
      actualizado_en = now()
  WHERE certificado_sha256 = p_huella;

  UPDATE public.fiscal_ta_intentos_produccion
  SET envio_iniciado_en = now()
  WHERE id = p_intento_id;

  RETURN jsonb_build_object(
    'estado', 'ENVIO_INCIERTO',
    'nuevo_envio', true,
    'intento_id', p_intento_id,
    'revision', p_generacion
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.cancelar_preparacion_ta_produccion(
  p_operacion_id uuid,
  p_credencial_id uuid,
  p_huella text,
  p_revision integer,
  p_intento_id uuid,
  p_generacion bigint
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_ta public.fiscal_ta_produccion%ROWTYPE;
BEGIN
  SELECT * INTO v_ta
  FROM public.fiscal_ta_produccion
  WHERE certificado_sha256 = p_huella
  FOR UPDATE;

  IF NOT FOUND OR v_ta.estado <> 'PREPARADA' OR v_ta.intento_id IS DISTINCT FROM p_intento_id OR v_ta.revision <> p_generacion THEN
    RAISE EXCEPTION 'FISCAL_TA_PROD_CANCELACION_NO_PERMITIDA';
  END IF;

  UPDATE public.fiscal_ta_produccion
  SET estado = 'VACIO',
      intento_id = NULL,
      actualizado_en = now()
  WHERE certificado_sha256 = p_huella;

  UPDATE public.fiscal_ta_intentos_produccion
  SET cancelado_en = now()
  WHERE id = p_intento_id;

  RETURN jsonb_build_object('estado', 'VACIO', 'cancelado', true, 'intento_id', p_intento_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.confirmar_ta_produccion(
  p_operacion_id uuid,
  p_credencial_id uuid,
  p_huella text,
  p_revision integer,
  p_intento_id uuid,
  p_generacion bigint,
  p_cifrado jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_ta public.fiscal_ta_produccion%ROWTYPE;
  v_exp bigint;
  v_sha text;
BEGIN
  IF p_cifrado IS NULL OR jsonb_typeof(p_cifrado) <> 'object' OR NOT (p_cifrado ? 'expiresAt') THEN
    RAISE EXCEPTION 'FISCAL_TA_PROD_CIFRADO_INVALIDO';
  END IF;

  v_exp := (p_cifrado->>'expiresAt')::bigint;

  SELECT * INTO v_ta
  FROM public.fiscal_ta_produccion
  WHERE certificado_sha256 = p_huella
  FOR UPDATE;

  IF NOT FOUND OR v_ta.estado <> 'ENVIO_INCIERTO' OR v_ta.intento_id IS DISTINCT FROM p_intento_id OR v_ta.revision <> p_generacion THEN
    RAISE EXCEPTION 'FISCAL_TA_PROD_CONFIRMACION_INVALIDA';
  END IF;

  v_sha := encode(pg_catalog.sha256(convert_to(p_cifrado::text, 'UTF8')), 'hex');

  UPDATE public.fiscal_ta_produccion
  SET estado = 'DISPONIBLE',
      cifrado = p_cifrado,
      vence_en = to_timestamp(v_exp / 1000.0),
      actualizado_en = now()
  WHERE certificado_sha256 = p_huella;

  UPDATE public.fiscal_ta_intentos_produccion
  SET resultado = jsonb_build_object('estado', 'DISPONIBLE', 'cifrado_sha256', v_sha)
  WHERE id = p_intento_id;

  RETURN jsonb_build_object(
    'estado', 'DISPONIBLE',
    'intento_id', p_intento_id,
    'revision', p_generacion,
    'cifrado_sha256', v_sha
  );
END;
$$;

-- 4. Catálogos oficiales Vía 2 (importación controlada por operador, cerrada por defecto)
CREATE OR REPLACE FUNCTION public.importar_parametros_fiscales_produccion(
  p_revision integer,
  p_condiciones jsonb,
  p_alicuotas jsonb,
  p_fuente_sha256 text,
  p_operador_identidad text,
  p_consultado_en timestamptz,
  p_vence_en timestamptz
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_existing public.fiscal_parametros_produccion%ROWTYPE;
BEGIN
  IF p_revision IS NULL OR p_revision < 1 OR p_fuente_sha256 !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'FISCAL_PARAMETROS_PROD_INVALIDOS';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('fiscal_parametros_prod'));

  SELECT * INTO v_existing
  FROM public.fiscal_parametros_produccion
  WHERE revision = p_revision;

  IF FOUND THEN
    IF v_existing.fuente_sha256 = p_fuente_sha256
      AND v_existing.condiciones = p_condiciones
      AND v_existing.alicuotas = p_alicuotas
    THEN
      RETURN jsonb_build_object(
        'revision', v_existing.revision,
        'entorno', 'PRODUCCION',
        'habilitado', v_existing.habilitado,
        'idempotente', true,
        'fuente_sha256', v_existing.fuente_sha256
      );
    END IF;
    RAISE EXCEPTION 'FISCAL_PARAMETROS_PROD_CONFLICTO_REVISION';
  END IF;

  INSERT INTO public.fiscal_parametros_produccion (
    revision, entorno, condiciones, alicuotas, fuente_sha256,
    operador_identidad, consultado_en, vence_en, habilitado
  ) VALUES (
    p_revision, 'PRODUCCION', p_condiciones, p_alicuotas, lower(p_fuente_sha256),
    btrim(p_operador_identidad), p_consultado_en, p_vence_en, false
  );

  RETURN jsonb_build_object(
    'revision', p_revision,
    'entorno', 'PRODUCCION',
    'habilitado', false,
    'idempotente', false,
    'fuente_sha256', lower(p_fuente_sha256)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.habilitar_parametros_fiscales_produccion(
  p_revision integer,
  p_fuente_sha256 text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_row public.fiscal_parametros_produccion%ROWTYPE;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('fiscal_parametros_prod'));

  SELECT * INTO v_row
  FROM public.fiscal_parametros_produccion
  WHERE revision = p_revision
    AND fuente_sha256 = lower(p_fuente_sha256)
  FOR UPDATE;

  IF NOT FOUND OR v_row.vence_en <= now() THEN
    RAISE EXCEPTION 'FISCAL_PARAMETROS_PROD_NO_HABILITABLES';
  END IF;

  UPDATE public.fiscal_parametros_produccion
  SET habilitado = false
  WHERE habilitado = true AND revision <> p_revision;

  UPDATE public.fiscal_parametros_produccion
  SET habilitado = true
  WHERE revision = p_revision;

  RETURN jsonb_build_object(
    'revision', p_revision,
    'entorno', 'PRODUCCION',
    'habilitado', true,
    'fuente_sha256', v_row.fuente_sha256
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.cargar_parametros_fiscales_produccion()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_row public.fiscal_parametros_produccion%ROWTYPE;
BEGIN
  SELECT * INTO v_row
  FROM public.fiscal_parametros_produccion
  WHERE habilitado = true AND vence_en > now()
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  RETURN jsonb_build_object(
    'revision', v_row.revision,
    'entorno', v_row.entorno,
    'condiciones', v_row.condiciones,
    'alicuotas', v_row.alicuotas,
    'tipos_nc', v_row.tipos_nc,
    'fuente_sha256', v_row.fuente_sha256,
    'consultado_en', v_row.consultado_en,
    'vence_en', v_row.vence_en
  );
END;
$$;

-- 5. Privilegios explícitos (solo service_role; cero permisos a anon/authenticated/PUBLIC)
DO $$
DECLARE
  fn text;
  sigs text[] := ARRAY[
    'public.guardar_emisor_fiscal_produccion(uuid,uuid,text,integer,text,text,text,text,text,uuid,text,integer,boolean)',
    'public.cargar_emisor_fiscal_produccion(uuid,uuid)',
    'public.solicitar_ta_produccion(uuid,uuid,text,integer,uuid)',
    'public.iniciar_envio_ta_produccion(uuid,uuid,text,integer,uuid,bigint)',
    'public.cancelar_preparacion_ta_produccion(uuid,uuid,text,integer,uuid,bigint)',
    'public.confirmar_ta_produccion(uuid,uuid,text,integer,uuid,bigint,jsonb)',
    'public.importar_parametros_fiscales_produccion(integer,jsonb,jsonb,text,text,timestamptz,timestamptz)',
    'public.habilitar_parametros_fiscales_produccion(integer,text)',
    'public.cargar_parametros_fiscales_produccion()'
  ];
BEGIN
  FOREACH fn IN ARRAY sigs LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO postgres', fn);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role', fn);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fn);
  END LOOP;
END;
$$;

NOTIFY pgrst, 'reload schema';
COMMIT;
