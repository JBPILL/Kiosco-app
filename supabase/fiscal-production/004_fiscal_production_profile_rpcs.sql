-- ============================================================================
-- KIOSKOPOS ARCA PRODUCCION (HITO 2) — 004: RPCS DE GESTION DE FICHA FISCAL
-- Aditivo e idempotente sobre 001..003 y la cadena comercial de 56 scripts.
-- Separación RBAC estricta (SAFE_RPC):
--   - anon/PUBLIC: revocado por defecto en todas las funciones.
--   - DUEÑO operativo: lee y guarda borrador/identidad comercial de su comercio;
--     nunca puede auto-habilitarse ni alterar credencial_id/certificado_sha256/revision;
--     con habilitado = true no puede modificar cuit_emisor, punto_venta ni condicion_iva.
--   - SuperAdmin: lista y gestiona fichas de todos los comercios, vincula referencias
--     del certificado SaaS delegado (compartible entre múltiples comercios), valida
--     fail-closed antes de habilitar y registra auditoría comercial sin secretos.
-- ============================================================================
BEGIN;

-- 1. Transición idempotente para permitir borradores del Dueño antes de vincular
--    el certificado SaaS delegado por SuperAdmin, manteniendo integridad estricta
--    fail-closed al habilitar (habilitado = true).
ALTER TABLE public.fiscal_emisores_produccion
  ALTER COLUMN credencial_id DROP NOT NULL,
  ALTER COLUMN certificado_sha256 DROP NOT NULL,
  ALTER COLUMN ingresos_brutos DROP NOT NULL,
  ALTER COLUMN inicio_actividades DROP NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.fiscal_emisores_produccion'::regclass
      AND conname = 'fiscal_emisores_prod_habilitado_completo_check'
  ) THEN
    ALTER TABLE public.fiscal_emisores_produccion
      ADD CONSTRAINT fiscal_emisores_prod_habilitado_completo_check
      CHECK (
        (NOT habilitado) OR (
          cuit_emisor ~ '^[0-9]{11}$'
          AND punto_venta BETWEEN 1 AND 99998
          AND length(btrim(razon_social)) BETWEEN 2 AND 160
          AND length(btrim(domicilio_comercial)) BETWEEN 3 AND 240
          AND condicion_iva IN ('RESPONSABLE_INSCRIPTO', 'MONOTRIBUTO', 'EXENTO')
          AND credencial_id IS NOT NULL
          AND certificado_sha256 IS NOT NULL
          AND certificado_sha256 ~ '^[0-9a-f]{64}$'
          AND revision >= 1
        )
      );
  END IF;
END;
$$;

-- 2. Helpers internos de validación (revocados de roles API)
CREATE OR REPLACE FUNCTION public.fiscal_validar_cuit_mod11(p_cuit text)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_clean text;
  v_prefijo text;
  v_pesos integer[] := ARRAY[5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  v_suma integer := 0;
  v_resto integer;
  v_esperado integer;
  v_i integer;
BEGIN
  IF p_cuit IS NULL THEN
    RETURN false;
  END IF;
  v_clean := btrim(p_cuit);
  IF v_clean !~ '^[0-9]{11}$' THEN
    RETURN false;
  END IF;
  v_prefijo := substr(v_clean, 1, 2);
  IF v_prefijo NOT IN ('20', '23', '24', '27', '30', '33', '34') THEN
    RETURN false;
  END IF;
  FOR v_i IN 1..10 LOOP
    v_suma := v_suma + (substr(v_clean, v_i, 1)::integer * v_pesos[v_i]);
  END LOOP;
  v_resto := v_suma % 11;
  v_esperado := 11 - v_resto;
  IF v_esperado = 11 THEN
    v_esperado := 0;
  ELSIF v_esperado = 10 THEN
    v_esperado := 9;
  END IF;
  RETURN substr(v_clean, 11, 1)::integer = v_esperado;
END;
$$;

CREATE OR REPLACE FUNCTION public.fiscal_normalizar_fecha_inicio(p_valor text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_txt text;
  v_anio integer;
  v_mes integer;
  v_dia integer;
  v_fecha date;
BEGIN
  IF p_valor IS NULL OR btrim(p_valor) = '' THEN
    RETURN NULL;
  END IF;
  v_txt := btrim(p_valor);
  IF v_txt ~ '^[0-9]{8}$' THEN
    v_anio := substr(v_txt, 1, 4)::integer;
    v_mes := substr(v_txt, 5, 2)::integer;
    v_dia := substr(v_txt, 7, 2)::integer;
  ELSIF v_txt ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN
    v_anio := substr(v_txt, 1, 4)::integer;
    v_mes := substr(v_txt, 6, 2)::integer;
    v_dia := substr(v_txt, 9, 2)::integer;
  ELSIF v_txt ~ '^[0-9]{2}/[0-9]{2}/[0-9]{4}$' THEN
    v_dia := substr(v_txt, 1, 2)::integer;
    v_mes := substr(v_txt, 4, 2)::integer;
    v_anio := substr(v_txt, 7, 4)::integer;
  ELSE
    RAISE EXCEPTION 'FISCAL_PROD_FECHA_INICIO_INVALIDA' USING ERRCODE = '22023';
  END IF;

  IF v_anio < 1900 OR v_anio > 2100 OR v_mes < 1 OR v_mes > 12 OR v_dia < 1 OR v_dia > 31 THEN
    RAISE EXCEPTION 'FISCAL_PROD_FECHA_INICIO_INVALIDA' USING ERRCODE = '22023';
  END IF;

  BEGIN
    v_fecha := pg_catalog.make_date(v_anio, v_mes, v_dia);
  EXCEPTION WHEN OTHERS THEN
    RAISE EXCEPTION 'FISCAL_PROD_FECHA_INICIO_INVALIDA' USING ERRCODE = '22023';
  END;

  RETURN pg_catalog.to_char(v_fecha, 'YYYYMMDD');
END;
$$;

-- 3. Lectura controlada de ficha fiscal para Dueño autenticado (sin secretos)
CREATE OR REPLACE FUNCTION public.leer_ficha_fiscal_produccion_dueno()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor public.usuarios%ROWTYPE;
  v_row public.fiscal_emisores_produccion%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR NOT coalesce(auth.role() = 'authenticated', false) THEN
    RAISE EXCEPTION 'Autenticación requerida' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_actor
  FROM public.usuarios
  WHERE auth_user_id = auth.uid() AND activo = true
  LIMIT 1;

  IF NOT FOUND OR v_actor.rol <> 'DUEÑO' OR v_actor.es_superadmin OR v_actor.kiosco_id IS NULL THEN
    RAISE EXCEPTION 'Solo el Dueño activo puede consultar la ficha fiscal' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_row
  FROM public.fiscal_emisores_produccion
  WHERE kiosco_id = v_actor.kiosco_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'existe', false,
      'kiosco_id', v_actor.kiosco_id,
      'entorno', 'PRODUCCION',
      'cuit_emisor', NULL,
      'punto_venta', NULL,
      'razon_social', NULL,
      'domicilio_comercial', NULL,
      'condicion_iva', NULL,
      'ingresos_brutos', NULL,
      'inicio_actividades', NULL,
      'habilitado', false,
      'certificado_delegado_vinculado', false,
      'updated_at', NULL
    );
  END IF;

  RETURN jsonb_build_object(
    'existe', true,
    'kiosco_id', v_row.kiosco_id,
    'entorno', v_row.entorno,
    'cuit_emisor', v_row.cuit_emisor,
    'punto_venta', v_row.punto_venta,
    'razon_social', v_row.razon_social,
    'domicilio_comercial', v_row.domicilio_comercial,
    'condicion_iva', v_row.condicion_iva,
    'ingresos_brutos', v_row.ingresos_brutos,
    'inicio_actividades', v_row.inicio_actividades,
    'habilitado', v_row.habilitado,
    'certificado_delegado_vinculado', (v_row.credencial_id IS NOT NULL AND v_row.certificado_sha256 IS NOT NULL),
    'creado_en', v_row.creado_en,
    'actualizado_en', v_row.actualizado_en,
    'updated_at', v_row.actualizado_en
  );
END;
$$;

-- 4. Guardado controlado para Dueño operativo (sin auto-habilitación ni credenciales)
CREATE OR REPLACE FUNCTION public.guardar_ficha_fiscal_produccion_dueno(p_datos jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor public.usuarios%ROWTYPE;
  v_existing public.fiscal_emisores_produccion%ROWTYPE;
  v_existed boolean := false;
  v_row public.fiscal_emisores_produccion%ROWTYPE;
  v_cuit text;
  v_pv integer;
  v_pv_txt text;
  v_condicion text;
  v_razon text;
  v_domicilio text;
  v_iibb text;
  v_inicio text;
BEGIN
  IF auth.uid() IS NULL OR NOT coalesce(auth.role() = 'authenticated', false) THEN
    RAISE EXCEPTION 'Autenticación requerida' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_actor
  FROM public.usuarios
  WHERE auth_user_id = auth.uid() AND activo = true
  LIMIT 1;

  IF NOT FOUND OR v_actor.rol <> 'DUEÑO' OR v_actor.es_superadmin OR v_actor.kiosco_id IS NULL THEN
    RAISE EXCEPTION 'Solo el Dueño activo puede modificar la ficha fiscal' USING ERRCODE = '42501';
  END IF;

  PERFORM public.exigir_comercio_operativo(v_actor.kiosco_id);

  IF p_datos IS NULL OR jsonb_typeof(p_datos) <> 'object' THEN
    RAISE EXCEPTION 'FISCAL_PROD_DATOS_INVALIDOS' USING ERRCODE = '22023';
  END IF;

  IF p_datos ? 'habilitado'
    OR p_datos ? 'credencial_id'
    OR p_datos ? 'certificado_sha256'
    OR p_datos ? 'revision'
    OR p_datos ? 'kiosco_id'
    OR p_datos ? 'entorno'
  THEN
    RAISE EXCEPTION 'FISCAL_PROD_DUENO_CAMPO_RESERVADO' USING ERRCODE = '42501';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_object_keys(p_datos) AS k
    WHERE k NOT IN (
      'cuit_emisor',
      'punto_venta',
      'razon_social',
      'domicilio_comercial',
      'condicion_iva',
      'ingresos_brutos',
      'inicio_actividades'
    )
  ) THEN
    RAISE EXCEPTION 'FISCAL_PROD_CAMPO_NO_PERMITIDO' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('fiscal_emisor_prod:' || v_actor.kiosco_id::text));

  SELECT * INTO v_existing
  FROM public.fiscal_emisores_produccion
  WHERE kiosco_id = v_actor.kiosco_id
  FOR UPDATE;
  v_existed := FOUND;

  -- Si el emisor ya está habilitado, bloquear cambios de CUIT, PV o condición IVA
  IF v_existed AND v_existing.habilitado THEN
    IF p_datos ? 'cuit_emisor' THEN
      v_cuit := regexp_replace(coalesce(p_datos->>'cuit_emisor', ''), '[^0-9]', '', 'g');
      IF v_cuit IS DISTINCT FROM v_existing.cuit_emisor THEN
        RAISE EXCEPTION 'FISCAL_PROD_CAMPO_BLOQUEADO_HABILITADO:cuit_emisor' USING ERRCODE = '42501';
      END IF;
    END IF;

    IF p_datos ? 'punto_venta' THEN
      v_pv_txt := btrim(coalesce(p_datos->>'punto_venta', ''));
      IF v_pv_txt !~ '^[0-9]+$' OR v_pv_txt::integer IS DISTINCT FROM v_existing.punto_venta THEN
        RAISE EXCEPTION 'FISCAL_PROD_CAMPO_BLOQUEADO_HABILITADO:punto_venta' USING ERRCODE = '42501';
      END IF;
    END IF;

    IF p_datos ? 'condicion_iva' THEN
      v_condicion := btrim(coalesce(p_datos->>'condicion_iva', ''));
      IF v_condicion IS DISTINCT FROM v_existing.condicion_iva THEN
        RAISE EXCEPTION 'FISCAL_PROD_CAMPO_BLOQUEADO_HABILITADO:condicion_iva' USING ERRCODE = '42501';
      END IF;
    END IF;

    v_cuit := v_existing.cuit_emisor;
    v_pv := v_existing.punto_venta;
    v_condicion := v_existing.condicion_iva;
  ELSE
    -- Borrador o ficha aún no habilitada
    IF p_datos ? 'cuit_emisor' THEN
      v_cuit := regexp_replace(coalesce(p_datos->>'cuit_emisor', ''), '[^0-9]', '', 'g');
    ELSIF v_existed THEN
      v_cuit := v_existing.cuit_emisor;
    ELSE
      v_cuit := NULL;
    END IF;

    IF NOT public.fiscal_validar_cuit_mod11(v_cuit) THEN
      RAISE EXCEPTION 'FISCAL_PROD_CUIT_INVALIDO' USING ERRCODE = '22023';
    END IF;

    IF p_datos ? 'punto_venta' THEN
      v_pv_txt := btrim(coalesce(p_datos->>'punto_venta', ''));
      IF v_pv_txt !~ '^[0-9]{1,5}$' THEN
        RAISE EXCEPTION 'FISCAL_PROD_PUNTO_VENTA_INVALIDO' USING ERRCODE = '22023';
      END IF;
      v_pv := v_pv_txt::integer;
    ELSIF v_existed THEN
      v_pv := v_existing.punto_venta;
    ELSE
      v_pv := NULL;
    END IF;

    IF v_pv IS NULL OR v_pv NOT BETWEEN 1 AND 99998 THEN
      RAISE EXCEPTION 'FISCAL_PROD_PUNTO_VENTA_INVALIDO' USING ERRCODE = '22023';
    END IF;

    IF p_datos ? 'condicion_iva' THEN
      v_condicion := btrim(coalesce(p_datos->>'condicion_iva', ''));
    ELSIF v_existed THEN
      v_condicion := v_existing.condicion_iva;
    ELSE
      v_condicion := NULL;
    END IF;

    IF v_condicion IS NULL OR v_condicion NOT IN ('RESPONSABLE_INSCRIPTO', 'MONOTRIBUTO', 'EXENTO') THEN
      RAISE EXCEPTION 'FISCAL_PROD_CONDICION_IVA_INVALIDA' USING ERRCODE = '22023';
    END IF;
  END IF;

  -- Identidad comercial editable por el Dueño
  IF p_datos ? 'razon_social' THEN
    v_razon := btrim(coalesce(p_datos->>'razon_social', ''));
  ELSIF v_existed THEN
    v_razon := v_existing.razon_social;
  ELSE
    v_razon := NULL;
  END IF;
  IF v_razon IS NULL OR length(v_razon) NOT BETWEEN 2 AND 160 THEN
    RAISE EXCEPTION 'FISCAL_PROD_RAZON_SOCIAL_INVALIDA' USING ERRCODE = '22023';
  END IF;

  IF p_datos ? 'domicilio_comercial' THEN
    v_domicilio := btrim(coalesce(p_datos->>'domicilio_comercial', ''));
  ELSIF v_existed THEN
    v_domicilio := v_existing.domicilio_comercial;
  ELSE
    v_domicilio := NULL;
  END IF;
  IF v_domicilio IS NULL OR length(v_domicilio) NOT BETWEEN 3 AND 240 THEN
    RAISE EXCEPTION 'FISCAL_PROD_DOMICILIO_INVALIDO' USING ERRCODE = '22023';
  END IF;

  IF p_datos ? 'ingresos_brutos' THEN
    v_iibb := nullif(btrim(coalesce(p_datos->>'ingresos_brutos', '')), '');
  ELSIF v_existed THEN
    v_iibb := v_existing.ingresos_brutos;
  ELSE
    v_iibb := NULL;
  END IF;
  IF v_iibb IS NOT NULL AND length(v_iibb) NOT BETWEEN 2 AND 60 THEN
    RAISE EXCEPTION 'FISCAL_PROD_INGRESOS_BRUTOS_INVALIDO' USING ERRCODE = '22023';
  END IF;

  IF p_datos ? 'inicio_actividades' THEN
    v_inicio := public.fiscal_normalizar_fecha_inicio(p_datos->>'inicio_actividades');
  ELSIF v_existed THEN
    v_inicio := v_existing.inicio_actividades;
  ELSE
    v_inicio := NULL;
  END IF;

  INSERT INTO public.fiscal_emisores_produccion (
    kiosco_id, entorno, cuit_emisor, punto_venta, razon_social, domicilio_comercial,
    condicion_iva, ingresos_brutos, inicio_actividades, credencial_id,
    certificado_sha256, revision, habilitado, actualizado_en, actualizado_por
  ) VALUES (
    v_actor.kiosco_id, 'PRODUCCION', v_cuit, v_pv, v_razon, v_domicilio,
    v_condicion, v_iibb, v_inicio,
    CASE WHEN v_existed THEN v_existing.credencial_id ELSE NULL END,
    CASE WHEN v_existed THEN v_existing.certificado_sha256 ELSE NULL END,
    CASE WHEN v_existed THEN v_existing.revision ELSE 1 END,
    CASE WHEN v_existed THEN v_existing.habilitado ELSE false END,
    now(), v_actor.id
  )
  ON CONFLICT (kiosco_id) DO UPDATE SET
    cuit_emisor = EXCLUDED.cuit_emisor,
    punto_venta = EXCLUDED.punto_venta,
    razon_social = EXCLUDED.razon_social,
    domicilio_comercial = EXCLUDED.domicilio_comercial,
    condicion_iva = EXCLUDED.condicion_iva,
    ingresos_brutos = EXCLUDED.ingresos_brutos,
    inicio_actividades = EXCLUDED.inicio_actividades,
    actualizado_en = now(),
    actualizado_por = v_actor.id
  RETURNING * INTO v_row;

  INSERT INTO public.auditoria_operaciones (
    kiosco_id, usuario_id, actor_auth_id, actor_rol, accion, entidad, entidad_id, motivo
  ) VALUES (
    v_actor.kiosco_id,
    v_actor.id,
    auth.uid(),
    v_actor.rol,
    'ACTUALIZAR_FICHA_FISCAL_DUENO',
    'fiscal_emisores_produccion',
    v_actor.kiosco_id,
    CASE WHEN v_row.habilitado
      THEN 'Actualización de identidad comercial en ficha fiscal habilitada'
      ELSE 'Actualización de borrador de ficha fiscal por Dueño'
    END
  );

  RETURN jsonb_build_object(
    'existe', true,
    'kiosco_id', v_row.kiosco_id,
    'entorno', v_row.entorno,
    'cuit_emisor', v_row.cuit_emisor,
    'punto_venta', v_row.punto_venta,
    'razon_social', v_row.razon_social,
    'domicilio_comercial', v_row.domicilio_comercial,
    'condicion_iva', v_row.condicion_iva,
    'ingresos_brutos', v_row.ingresos_brutos,
    'inicio_actividades', v_row.inicio_actividades,
    'habilitado', v_row.habilitado,
    'certificado_delegado_vinculado', (v_row.credencial_id IS NOT NULL AND v_row.certificado_sha256 IS NOT NULL),
    'creado_en', v_row.creado_en,
    'actualizado_en', v_row.actualizado_en,
    'updated_at', v_row.actualizado_en
  );
END;
$$;

-- 5. Listado multi-tenant de fichas fiscales para SuperAdmin (sin secretos)
CREATE OR REPLACE FUNCTION public.listar_fichas_fiscales_produccion_admin()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT coalesce(auth.role() = 'authenticated', false) THEN
    RAISE EXCEPTION 'Autenticación requerida' USING ERRCODE = '42501';
  END IF;

  PERFORM public.comercial_actor(true);

  RETURN coalesce(
    (
      SELECT jsonb_agg(
        jsonb_build_object(
          'kiosco_id', k.id,
          'nombre_kiosco', k.nombre,
          'direccion_kiosco', k.direccion,
          'estado_comercial', public.estado_comercial_efectivo(k.id),
          'existe', (f.kiosco_id IS NOT NULL),
          'entorno', coalesce(f.entorno, 'PRODUCCION'),
          'cuit_emisor', f.cuit_emisor,
          'punto_venta', f.punto_venta,
          'razon_social', f.razon_social,
          'domicilio_comercial', f.domicilio_comercial,
          'condicion_iva', f.condicion_iva,
          'ingresos_brutos', f.ingresos_brutos,
          'inicio_actividades', f.inicio_actividades,
          'credencial_id', f.credencial_id,
          'certificado_sha256', f.certificado_sha256,
          'revision', coalesce(f.revision, 1),
          'habilitado', coalesce(f.habilitado, false),
          'certificado_delegado_vinculado', (f.credencial_id IS NOT NULL AND f.certificado_sha256 IS NOT NULL),
          'creado_en', f.creado_en,
          'actualizado_en', f.actualizado_en,
          'updated_at', f.actualizado_en
        )
        ORDER BY lower(k.nombre), k.id
      )
      FROM public.kioscos k
      LEFT JOIN public.fiscal_emisores_produccion f ON f.kiosco_id = k.id
    ),
    '[]'::jsonb
  );
END;
$$;

-- 6. Gestión multi-tenant para SuperAdmin (fail-closed al habilitar + auditoría comercial)
CREATE OR REPLACE FUNCTION public.gestionar_ficha_fiscal_produccion_admin(
  p_kiosco_id uuid,
  p_datos jsonb,
  p_operacion_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor public.usuarios%ROWTYPE;
  v_kiosco public.kioscos%ROWTYPE;
  v_existing public.fiscal_emisores_produccion%ROWTYPE;
  v_existed boolean := false;
  v_row public.fiscal_emisores_produccion%ROWTYPE;
  v_op_id uuid;
  v_cuit text;
  v_pv integer;
  v_pv_txt text;
  v_condicion text;
  v_razon text;
  v_domicilio text;
  v_iibb text;
  v_inicio text;
  v_cred_txt text;
  v_cred_id uuid;
  v_cert_sha text;
  v_rev_txt text;
  v_revision integer;
  v_habilitado boolean;
  v_accion text;
  v_anterior jsonb;
  v_nuevo jsonb;
  v_audit_datos jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT coalesce(auth.role() = 'authenticated', false) THEN
    RAISE EXCEPTION 'Autenticación requerida' USING ERRCODE = '42501';
  END IF;

  v_actor := public.comercial_actor(true);

  IF p_kiosco_id IS NULL OR p_datos IS NULL OR jsonb_typeof(p_datos) <> 'object' THEN
    RAISE EXCEPTION 'FISCAL_PROD_ADMIN_SOLICITUD_INVALIDA' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_object_keys(p_datos) AS k
    WHERE k NOT IN (
      'cuit_emisor',
      'punto_venta',
      'razon_social',
      'domicilio_comercial',
      'condicion_iva',
      'ingresos_brutos',
      'inicio_actividades',
      'credencial_id',
      'certificado_sha256',
      'revision',
      'habilitado'
    )
  ) THEN
    RAISE EXCEPTION 'FISCAL_PROD_ADMIN_CAMPO_NO_PERMITIDO' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_kiosco
  FROM public.kioscos
  WHERE id = p_kiosco_id
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'FISCAL_PROD_COMERCIO_NO_ENCONTRADO' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('fiscal_emisor_prod:' || p_kiosco_id::text));

  SELECT * INTO v_existing
  FROM public.fiscal_emisores_produccion
  WHERE kiosco_id = p_kiosco_id
  FOR UPDATE;
  v_existed := FOUND;

  v_anterior := CASE WHEN v_existed THEN
    jsonb_build_object(
      'cuit_emisor', v_existing.cuit_emisor,
      'punto_venta', v_existing.punto_venta,
      'razon_social', v_existing.razon_social,
      'domicilio_comercial', v_existing.domicilio_comercial,
      'condicion_iva', v_existing.condicion_iva,
      'ingresos_brutos', v_existing.ingresos_brutos,
      'inicio_actividades', v_existing.inicio_actividades,
      'credencial_id', v_existing.credencial_id,
      'certificado_sha256_prefijo', left(v_existing.certificado_sha256, 12),
      'certificado_delegado_vinculado', (v_existing.credencial_id IS NOT NULL AND v_existing.certificado_sha256 IS NOT NULL),
      'revision', v_existing.revision,
      'habilitado', v_existing.habilitado
    )
  ELSE NULL END;

  -- Resolver campos desde p_datos o registro existente
  IF p_datos ? 'cuit_emisor' THEN
    v_cuit := regexp_replace(coalesce(p_datos->>'cuit_emisor', ''), '[^0-9]', '', 'g');
  ELSIF v_existed THEN
    v_cuit := v_existing.cuit_emisor;
  ELSE
    v_cuit := NULL;
  END IF;
  IF NOT public.fiscal_validar_cuit_mod11(v_cuit) THEN
    RAISE EXCEPTION 'FISCAL_PROD_CUIT_INVALIDO' USING ERRCODE = '22023';
  END IF;

  IF p_datos ? 'punto_venta' THEN
    v_pv_txt := btrim(coalesce(p_datos->>'punto_venta', ''));
    IF v_pv_txt !~ '^[0-9]{1,5}$' THEN
      RAISE EXCEPTION 'FISCAL_PROD_PUNTO_VENTA_INVALIDO' USING ERRCODE = '22023';
    END IF;
    v_pv := v_pv_txt::integer;
  ELSIF v_existed THEN
    v_pv := v_existing.punto_venta;
  ELSE
    v_pv := NULL;
  END IF;
  IF v_pv IS NULL OR v_pv NOT BETWEEN 1 AND 99998 THEN
    RAISE EXCEPTION 'FISCAL_PROD_PUNTO_VENTA_INVALIDO' USING ERRCODE = '22023';
  END IF;

  IF p_datos ? 'razon_social' THEN
    v_razon := btrim(coalesce(p_datos->>'razon_social', ''));
  ELSIF v_existed THEN
    v_razon := v_existing.razon_social;
  ELSE
    v_razon := NULL;
  END IF;
  IF v_razon IS NULL OR length(v_razon) NOT BETWEEN 2 AND 160 THEN
    RAISE EXCEPTION 'FISCAL_PROD_RAZON_SOCIAL_INVALIDA' USING ERRCODE = '22023';
  END IF;

  IF p_datos ? 'domicilio_comercial' THEN
    v_domicilio := btrim(coalesce(p_datos->>'domicilio_comercial', ''));
  ELSIF v_existed THEN
    v_domicilio := v_existing.domicilio_comercial;
  ELSE
    v_domicilio := NULL;
  END IF;
  IF v_domicilio IS NULL OR length(v_domicilio) NOT BETWEEN 3 AND 240 THEN
    RAISE EXCEPTION 'FISCAL_PROD_DOMICILIO_INVALIDO' USING ERRCODE = '22023';
  END IF;

  IF p_datos ? 'condicion_iva' THEN
    v_condicion := btrim(coalesce(p_datos->>'condicion_iva', ''));
  ELSIF v_existed THEN
    v_condicion := v_existing.condicion_iva;
  ELSE
    v_condicion := NULL;
  END IF;
  IF v_condicion IS NULL OR v_condicion NOT IN ('RESPONSABLE_INSCRIPTO', 'MONOTRIBUTO', 'EXENTO') THEN
    RAISE EXCEPTION 'FISCAL_PROD_CONDICION_IVA_INVALIDA' USING ERRCODE = '22023';
  END IF;

  IF p_datos ? 'ingresos_brutos' THEN
    v_iibb := nullif(btrim(coalesce(p_datos->>'ingresos_brutos', '')), '');
  ELSIF v_existed THEN
    v_iibb := v_existing.ingresos_brutos;
  ELSE
    v_iibb := NULL;
  END IF;
  IF v_iibb IS NOT NULL AND length(v_iibb) NOT BETWEEN 2 AND 60 THEN
    RAISE EXCEPTION 'FISCAL_PROD_INGRESOS_BRUTOS_INVALIDO' USING ERRCODE = '22023';
  END IF;

  IF p_datos ? 'inicio_actividades' THEN
    v_inicio := public.fiscal_normalizar_fecha_inicio(p_datos->>'inicio_actividades');
  ELSIF v_existed THEN
    v_inicio := v_existing.inicio_actividades;
  ELSE
    v_inicio := NULL;
  END IF;

  IF p_datos ? 'credencial_id' THEN
    v_cred_txt := nullif(btrim(coalesce(p_datos->>'credencial_id', '')), '');
    IF v_cred_txt IS NULL THEN
      v_cred_id := NULL;
    ELSIF v_cred_txt ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      v_cred_id := v_cred_txt::uuid;
    ELSE
      RAISE EXCEPTION 'FISCAL_PROD_CREDENCIAL_ID_INVALIDA' USING ERRCODE = '22023';
    END IF;
  ELSIF v_existed THEN
    v_cred_id := v_existing.credencial_id;
  ELSE
    v_cred_id := NULL;
  END IF;

  IF p_datos ? 'certificado_sha256' THEN
    v_cert_sha := nullif(lower(btrim(coalesce(p_datos->>'certificado_sha256', ''))), '');
    IF v_cert_sha IS NOT NULL AND v_cert_sha !~ '^[0-9a-f]{64}$' THEN
      RAISE EXCEPTION 'FISCAL_PROD_CERTIFICADO_SHA256_INVALIDO' USING ERRCODE = '22023';
    END IF;
  ELSIF v_existed THEN
    v_cert_sha := v_existing.certificado_sha256;
  ELSE
    v_cert_sha := NULL;
  END IF;

  IF p_datos ? 'revision' THEN
    v_rev_txt := btrim(coalesce(p_datos->>'revision', ''));
    IF v_rev_txt !~ '^[0-9]{1,9}$' THEN
      RAISE EXCEPTION 'FISCAL_PROD_REVISION_INVALIDA' USING ERRCODE = '22023';
    END IF;
    v_revision := v_rev_txt::integer;
  ELSIF v_existed THEN
    v_revision := v_existing.revision;
  ELSE
    v_revision := 1;
  END IF;
  IF v_revision IS NULL OR v_revision < 1 THEN
    RAISE EXCEPTION 'FISCAL_PROD_REVISION_INVALIDA' USING ERRCODE = '22023';
  END IF;

  IF p_datos ? 'habilitado' THEN
    IF jsonb_typeof(p_datos->'habilitado') <> 'boolean' THEN
      RAISE EXCEPTION 'FISCAL_PROD_HABILITADO_INVALIDO' USING ERRCODE = '22023';
    END IF;
    v_habilitado := (p_datos->>'habilitado')::boolean;
  ELSIF v_existed THEN
    v_habilitado := v_existing.habilitado;
  ELSE
    v_habilitado := false;
  END IF;

  -- Regla fail-closed obligatoria antes de habilitar un comercio en Producción
  IF v_habilitado THEN
    IF v_cred_id IS NULL THEN
      RAISE EXCEPTION 'FISCAL_PROD_HABILITACION_SIN_CERTIFICADO:credencial_id' USING ERRCODE = '22023';
    END IF;
    IF v_cert_sha IS NULL OR v_cert_sha !~ '^[0-9a-f]{64}$' THEN
      RAISE EXCEPTION 'FISCAL_PROD_HABILITACION_SIN_CERTIFICADO:certificado_sha256' USING ERRCODE = '22023';
    END IF;
    IF v_revision < 1 THEN
      RAISE EXCEPTION 'FISCAL_PROD_HABILITACION_INCOMPLETA:revision' USING ERRCODE = '22023';
    END IF;
  END IF;

  INSERT INTO public.fiscal_emisores_produccion (
    kiosco_id, entorno, cuit_emisor, punto_venta, razon_social, domicilio_comercial,
    condicion_iva, ingresos_brutos, inicio_actividades, credencial_id,
    certificado_sha256, revision, habilitado, actualizado_en, actualizado_por
  ) VALUES (
    p_kiosco_id, 'PRODUCCION', v_cuit, v_pv, v_razon, v_domicilio,
    v_condicion, v_iibb, v_inicio, v_cred_id,
    v_cert_sha, v_revision, v_habilitado, now(), v_actor.id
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

  v_accion := CASE
    WHEN NOT v_existed THEN 'ALTA'
    WHEN v_row.habilitado AND NOT v_existing.habilitado THEN 'HABILITACION'
    WHEN NOT v_row.habilitado AND v_existing.habilitado THEN 'DESHABILITACION'
    ELSE 'ACTUALIZACION'
  END;

  v_nuevo := jsonb_build_object(
    'existe', true,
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
    'certificado_delegado_vinculado', (v_row.credencial_id IS NOT NULL AND v_row.certificado_sha256 IS NOT NULL),
    'creado_en', v_row.creado_en,
    'actualizado_en', v_row.actualizado_en,
    'updated_at', v_row.actualizado_en
  );

  v_audit_datos := jsonb_build_object(
    'accion', v_accion,
    'cuit_emisor', v_row.cuit_emisor,
    'punto_venta', v_row.punto_venta,
    'condicion_iva', v_row.condicion_iva,
    'credencial_id', v_row.credencial_id,
    'certificado_sha256_prefijo', left(v_row.certificado_sha256, 12),
    'certificado_delegado_vinculado', (v_row.credencial_id IS NOT NULL AND v_row.certificado_sha256 IS NOT NULL),
    'revision', v_row.revision,
    'habilitado', v_row.habilitado
  );

  v_op_id := coalesce(p_operacion_id, gen_random_uuid());
  INSERT INTO public.operaciones_comerciales (
    id, actor_usuario_id, kiosco_id, tipo, solicitud, resultado
  ) VALUES (
    v_op_id,
    v_actor.id,
    p_kiosco_id,
    'GESTION_FICHA_FISCAL_PRODUCCION',
    jsonb_build_object('kiosco_id', p_kiosco_id, 'datos', v_audit_datos),
    v_audit_datos
  );

  INSERT INTO public.auditoria_comercial_admin (
    operacion_id, actor_usuario_id, kiosco_id, tipo, estado_anterior, estado_nuevo, datos
  ) VALUES (
    v_op_id,
    v_actor.id,
    p_kiosco_id,
    'GESTION_FICHA_FISCAL_PRODUCCION',
    v_anterior,
    v_audit_datos,
    v_audit_datos
  );

  RETURN v_nuevo;
END;
$$;

-- 7. Privilegios explícitos (SAFE_RPC: helpers revocados; 4 RPCs solo authenticated)
ALTER FUNCTION public.fiscal_validar_cuit_mod11(text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.fiscal_validar_cuit_mod11(text) FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public.fiscal_normalizar_fecha_inicio(text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.fiscal_normalizar_fecha_inicio(text) FROM PUBLIC, anon, authenticated, service_role;

DO $$
DECLARE
  fn text;
  sigs text[] := ARRAY[
    'public.leer_ficha_fiscal_produccion_dueno()',
    'public.guardar_ficha_fiscal_produccion_dueno(jsonb)',
    'public.listar_fichas_fiscales_produccion_admin()',
    'public.gestionar_ficha_fiscal_produccion_admin(uuid,jsonb,uuid)'
  ];
BEGIN
  FOREACH fn IN ARRAY sigs LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO postgres', fn);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role', fn);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', fn);
  END LOOP;
END;
$$;

NOTIFY pgrst, 'reload schema';
COMMIT;
