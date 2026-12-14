-- ============================================================================
-- KIOSKOPOS ARCA PRODUCCION (HITO 3) — 005: CICLO COMPLETO DE EMISION Y NC
-- Aditivo e idempotente sobre 001..004 y la cadena comercial de 56 scripts.
-- Cubre en entorno PRODUCCION:
--   1. Preparación y reserva atómica de Facturas A/B/C (1, 6, 11) desde ficha
--      persistente habilitada + catálogo activo + bloqueo de envases + locks.
--   2. Intención durable ENVIO_INCIERTO antes de red y conciliación FECompConsultar
--      hacia AUTORIZADA (CAE) o RECHAZO_CORREGIDO, sin re-enviar números inciertos.
--   3. Ciclo completo de Notas de Crédito A/B/C (3, 8, 13) con CbteAsoc inmutable
--      derivado de la factura autorizada (1->3, 6->8, 11->13), anti-duplicado,
--      anti-autorreferencia y tope de monto acumulado <= factura original.
--   4. Consultas de estado fiscal por venta e historial del comercio para UI
--      (authenticated, RBAC por kiosco_id, cero secretos ni XML crudo).
-- ============================================================================
BEGIN;

-- 1. Helper interno de autorización multi-tenant (revocado de roles API)
CREATE OR REPLACE FUNCTION public.fiscal_prod_validar_actor_comercio(
  p_actor_auth_id uuid,
  p_kiosco_id uuid,
  p_solo_dueno boolean DEFAULT false
)
RETURNS public.usuarios
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_actor public.usuarios%ROWTYPE;
BEGIN
  IF p_actor_auth_id IS NULL OR p_kiosco_id IS NULL THEN
    RAISE EXCEPTION 'FISCAL_PROD_ACTOR_INVALIDO' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_actor
  FROM public.usuarios
  WHERE auth_user_id = p_actor_auth_id
    AND activo = true
  LIMIT 1;

  IF NOT FOUND
    OR v_actor.es_superadmin
    OR v_actor.kiosco_id IS DISTINCT FROM p_kiosco_id
    OR (p_solo_dueno AND v_actor.rol <> 'DUEÑO')
    OR (NOT p_solo_dueno AND v_actor.rol NOT IN ('DUEÑO', 'ENCARGADO', 'CAJERO'))
  THEN
    RAISE EXCEPTION 'FISCAL_PROD_ACCESO_NO_AUTORIZADO' USING ERRCODE = '42501';
  END IF;

  RETURN v_actor;
END;
$$;

-- 2. Contexto completo de preparación/emisión para el worker privado (service_role)
CREATE OR REPLACE FUNCTION public.cargar_contexto_emision_produccion(
  p_actor_auth_id uuid,
  p_venta_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_venta public.ventas%ROWTYPE;
  v_actor public.usuarios%ROWTYPE;
  v_emisor public.fiscal_emisores_produccion%ROWTYPE;
  v_emisor_existe boolean := false;
  v_params public.fiscal_parametros_produccion%ROWTYPE;
  v_params_ok boolean := false;
  v_op public.fiscal_operaciones_produccion%ROWTYPE;
  v_res public.fiscal_reservas_produccion%ROWTYPE;
  v_aut public.fiscal_autorizaciones_produccion%ROWTYPE;
  v_incluye_envases boolean;
  v_tiene_lineas boolean;
  v_op_json jsonb := NULL;
BEGIN
  IF p_venta_id IS NULL THEN
    RAISE EXCEPTION 'FISCAL_PROD_VENTA_INVALIDA' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_venta
  FROM public.ventas
  WHERE id = p_venta_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'FISCAL_PROD_VENTA_NO_ENCONTRADA' USING ERRCODE = '42501';
  END IF;

  v_actor := public.fiscal_prod_validar_actor_comercio(p_actor_auth_id, v_venta.kiosco_id, false);
  PERFORM public.exigir_comercio_operativo(v_venta.kiosco_id);

  v_incluye_envases := EXISTS (
    SELECT 1
    FROM public.detalles_venta d
    WHERE d.venta_id = v_venta.id
      AND coalesce(d.es_devolucion_envase, false)
  );

  v_tiene_lineas := EXISTS (
    SELECT 1
    FROM public.detalles_venta d
    WHERE d.venta_id = v_venta.id
  );

  SELECT * INTO v_emisor
  FROM public.fiscal_emisores_produccion
  WHERE kiosco_id = v_venta.kiosco_id;
  v_emisor_existe := FOUND;

  SELECT * INTO v_params
  FROM public.fiscal_parametros_produccion
  WHERE habilitado = true
    AND consultado_en <= now()
    AND vence_en > now()
  ORDER BY revision DESC
  LIMIT 1;
  v_params_ok := FOUND;

  SELECT * INTO v_op
  FROM public.fiscal_operaciones_produccion
  WHERE kiosco_id = v_venta.kiosco_id
    AND venta_id = v_venta.id
    AND entorno = 'PRODUCCION'
    AND estado = 'PREPARADA'
  ORDER BY creado_en DESC
  LIMIT 1;

  IF FOUND THEN
    SELECT * INTO v_res
    FROM public.fiscal_reservas_produccion
    WHERE operacion_id = v_op.id;

    SELECT * INTO v_aut
    FROM public.fiscal_autorizaciones_produccion
    WHERE operacion_id = v_op.id;

    v_op_json := jsonb_build_object(
      'operacion_id', v_op.id,
      'estado_operacion', v_op.estado,
      'estado_reserva', v_res.estado,
      'tipo_comprobante', v_res.tipo_comprobante,
      'punto_venta', v_res.punto_venta,
      'numero', v_res.numero,
      'intento_id', v_res.intento_id,
      'solicitud_sha256', v_res.solicitud_sha256,
      'cae', v_aut.cae,
      'cae_vencimiento', v_aut.vencimiento
    );
  END IF;

  RETURN jsonb_build_object(
    'entorno', 'PRODUCCION',
    'actor_usuario_id', v_actor.id,
    'actor_rol', v_actor.rol,
    'venta', jsonb_build_object(
      'id', v_venta.id,
      'kiosco_id', v_venta.kiosco_id,
      'estado', v_venta.estado,
      'total', to_char(round(v_venta.total::numeric, 2), 'FM9999999990.00'),
      'fecha_hora', v_venta.fecha_hora,
      'tiene_lineas', v_tiene_lineas,
      'incluye_recepcion_envases', v_incluye_envases,
      'tiene_cae_heredado', (nullif(btrim(to_jsonb(v_venta)->>'afip_cae'), '') IS NOT NULL)
    ),
    'emisor', CASE WHEN v_emisor_existe THEN jsonb_build_object(
      'existe', true,
      'habilitado', v_emisor.habilitado,
      'cuit_emisor', v_emisor.cuit_emisor,
      'punto_venta', v_emisor.punto_venta,
      'razon_social', v_emisor.razon_social,
      'domicilio_comercial', v_emisor.domicilio_comercial,
      'condicion_iva', v_emisor.condicion_iva,
      'ingresos_brutos', v_emisor.ingresos_brutos,
      'inicio_actividades', v_emisor.inicio_actividades,
      'credencial_id', v_emisor.credencial_id,
      'certificado_sha256', v_emisor.certificado_sha256,
      'revision', v_emisor.revision
    ) ELSE jsonb_build_object('existe', false, 'habilitado', false) END,
    'parametros', CASE WHEN v_params_ok THEN jsonb_build_object(
      'vigente', true,
      'revision', v_params.revision,
      'condiciones', v_params.condiciones,
      'alicuotas', v_params.alicuotas,
      'tipos_nc', v_params.tipos_nc,
      'fuente_sha256', v_params.fuente_sha256,
      'vence_en', v_params.vence_en
    ) ELSE jsonb_build_object('vigente', false) END,
    'operacion_activa', v_op_json
  );
END;
$$;

-- 3. Preparación y reserva atómica de Factura A/B/C (1, 6, 11) en Producción
CREATE OR REPLACE FUNCTION public.preparar_y_reservar_factura_produccion(
  p_actor_auth_id uuid,
  p_venta_id uuid,
  p_operacion_id uuid,
  p_tipo_comprobante integer,
  p_ultimo_autorizado integer,
  p_numero integer,
  p_datos_preparacion jsonb,
  p_cuerpo_canonico text,
  p_solicitud_sha256 text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_venta public.ventas%ROWTYPE;
  v_actor public.usuarios%ROWTYPE;
  v_emisor public.fiscal_emisores_produccion%ROWTYPE;
  v_params public.fiscal_parametros_produccion%ROWTYPE;
  v_op_existing public.fiscal_operaciones_produccion%ROWTYPE;
  v_res_existing public.fiscal_reservas_produccion%ROWTYPE;
  v_serie public.fiscal_series_produccion%ROWTYPE;
  v_cuerpo jsonb;
  v_detalles jsonb;
  v_venta_snapshot jsonb;
  v_presentacion_emisor jsonb;
BEGIN
  IF p_venta_id IS NULL
    OR p_operacion_id IS NULL
    OR p_tipo_comprobante IS NULL
    OR p_tipo_comprobante NOT IN (1, 6, 11)
    OR p_ultimo_autorizado IS NULL
    OR p_ultimo_autorizado NOT BETWEEN 0 AND 99999998
    OR p_numero IS NULL
    OR p_numero NOT BETWEEN 1 AND 99999999
    OR p_datos_preparacion IS NULL
    OR jsonb_typeof(p_datos_preparacion) <> 'object'
    OR p_cuerpo_canonico IS NULL
    OR octet_length(p_cuerpo_canonico) NOT BETWEEN 2 AND 262144
    OR p_solicitud_sha256 IS NULL
    OR p_solicitud_sha256 !~ '^[0-9a-f]{64}$'
  THEN
    RAISE EXCEPTION 'FISCAL_PROD_PARAMETROS_RESERVA_INVALIDOS' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_venta
  FROM public.ventas
  WHERE id = p_venta_id
  FOR SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'FISCAL_PROD_VENTA_NO_ENCONTRADA' USING ERRCODE = '42501';
  END IF;

  v_actor := public.fiscal_prod_validar_actor_comercio(p_actor_auth_id, v_venta.kiosco_id, false);
  PERFORM public.exigir_comercio_operativo(v_venta.kiosco_id);

  IF v_venta.estado IS DISTINCT FROM 'COMPLETADA'
    OR v_venta.total IS NULL
    OR v_venta.total <= 0
    OR nullif(btrim(to_jsonb(v_venta)->>'afip_cae'), '') IS NOT NULL
    OR NOT EXISTS (SELECT 1 FROM public.detalles_venta d WHERE d.venta_id = v_venta.id)
  THEN
    RAISE EXCEPTION 'FISCAL_PROD_VENTA_NO_FACTURABLE' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.detalles_venta d
    WHERE d.venta_id = v_venta.id
      AND coalesce(d.es_devolucion_envase, false)
  ) THEN
    RAISE EXCEPTION 'FISCAL_ENVASES_REQUIERE_CRITERIO_CONFIRMADO' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_emisor
  FROM public.fiscal_emisores_produccion
  WHERE kiosco_id = v_venta.kiosco_id
  FOR SHARE;

  IF NOT FOUND
    OR NOT v_emisor.habilitado
    OR v_emisor.credencial_id IS NULL
    OR v_emisor.certificado_sha256 IS NULL
    OR v_emisor.certificado_sha256 !~ '^[0-9a-f]{64}$'
    OR v_emisor.punto_venta NOT BETWEEN 1 AND 99998
  THEN
    RAISE EXCEPTION 'FISCAL_PROD_EMISOR_NO_HABILITADO' USING ERRCODE = '42501';
  END IF;

  IF v_emisor.condicion_iva = 'RESPONSABLE_INSCRIPTO' THEN
    IF p_tipo_comprobante NOT IN (1, 6) THEN
      RAISE EXCEPTION 'FISCAL_PROD_TIPO_COMPROBANTE_INCOMPATIBLE_EMISOR' USING ERRCODE = '22023';
    END IF;
  ELSE
    IF p_tipo_comprobante <> 11 THEN
      RAISE EXCEPTION 'FISCAL_PROD_TIPO_COMPROBANTE_INCOMPATIBLE_EMISOR' USING ERRCODE = '22023';
    END IF;
  END IF;

  SELECT * INTO v_params
  FROM public.fiscal_parametros_produccion
  WHERE habilitado = true
    AND consultado_en <= now()
    AND vence_en > now()
  ORDER BY revision DESC
  LIMIT 1
  FOR SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'FISCAL_PROD_PARAMETROS_NO_VIGENTES' USING ERRCODE = '22023';
  END IF;

  -- Advisory locks deterministas por venta y por (kiosco_id, punto_venta, cbte_tipo)
  PERFORM pg_advisory_xact_lock(hashtext('fiscal_prod_venta:' || v_venta.id::text));
  PERFORM pg_advisory_xact_lock(
    hashtext('fiscal_prod_serie:' || v_emisor.kiosco_id::text || ':' || v_emisor.punto_venta::text || ':' || p_tipo_comprobante::text)
  );

  -- Anti-doble-facturación sobre la misma venta
  SELECT * INTO v_op_existing
  FROM public.fiscal_operaciones_produccion
  WHERE kiosco_id = v_venta.kiosco_id
    AND venta_id = v_venta.id
    AND entorno = 'PRODUCCION'
    AND estado = 'PREPARADA'
  FOR UPDATE;

  IF FOUND THEN
    SELECT * INTO v_res_existing
    FROM public.fiscal_reservas_produccion
    WHERE operacion_id = v_op_existing.id
    FOR UPDATE;

    IF v_op_existing.id = p_operacion_id AND v_res_existing.solicitud_sha256 = p_solicitud_sha256 THEN
      RETURN jsonb_build_object(
        'operacion_id', v_op_existing.id,
        'venta_id', v_venta.id,
        'cuit_emisor', v_res_existing.cuit_emisor,
        'punto_venta', v_res_existing.punto_venta,
        'tipo_comprobante', v_res_existing.tipo_comprobante,
        'numero', v_res_existing.numero,
        'estado', v_res_existing.estado,
        'solicitud_sha256', v_res_existing.solicitud_sha256,
        'idempotente', true
      );
    END IF;
    RAISE EXCEPTION 'FISCAL_PROD_VENTA_YA_TIENE_OPERACION_ACTIVA' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.fiscal_operaciones_produccion o
    JOIN public.fiscal_autorizaciones_produccion a ON a.operacion_id = o.id
    WHERE o.kiosco_id = v_venta.kiosco_id
      AND o.venta_id = v_venta.id
  ) THEN
    RAISE EXCEPTION 'FISCAL_PROD_VENTA_YA_AUTORIZADA' USING ERRCODE = '22023';
  END IF;

  -- Impedir nueva reserva si la serie tiene un comprobante RESERVADA o ENVIO_INCIERTO sin resolver
  IF EXISTS (
    SELECT 1
    FROM public.fiscal_reservas_produccion r
    WHERE r.cuit_emisor = v_emisor.cuit_emisor
      AND r.punto_venta = v_emisor.punto_venta
      AND r.tipo_comprobante = p_tipo_comprobante
      AND r.estado IN ('RESERVADA', 'ENVIO_INCIERTO')
  ) THEN
    RAISE EXCEPTION 'FISCAL_PROD_SERIE_CON_RESERVA_PENDIENTE' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.fiscal_series_produccion (
    cuit_emisor, punto_venta, tipo_comprobante, ultimo_observado, observado_en
  ) VALUES (
    v_emisor.cuit_emisor, v_emisor.punto_venta, p_tipo_comprobante::smallint, p_ultimo_autorizado, now()
  )
  ON CONFLICT (cuit_emisor, punto_venta, tipo_comprobante) DO UPDATE SET
    ultimo_observado = greatest(public.fiscal_series_produccion.ultimo_observado, EXCLUDED.ultimo_observado),
    observado_en = now()
  RETURNING * INTO v_serie;

  IF p_numero <> (v_serie.ultimo_observado + 1)
    OR EXISTS (
      SELECT 1
      FROM public.fiscal_reservas_produccion r
      WHERE r.cuit_emisor = v_emisor.cuit_emisor
        AND r.punto_venta = v_emisor.punto_venta
        AND r.tipo_comprobante = p_tipo_comprobante
        AND r.numero >= p_numero
    )
  THEN
    RAISE EXCEPTION 'FISCAL_PROD_NUMERO_CORRELATIVO_INVALIDO' USING ERRCODE = '22023';
  END IF;

  v_cuerpo := p_cuerpo_canonico::jsonb;
  IF v_cuerpo->>'entorno' <> 'PRODUCCION'
    OR v_cuerpo->>'cuitEmisor' <> v_emisor.cuit_emisor
    OR (v_cuerpo->>'puntoVenta')::integer <> v_emisor.punto_venta
    OR (v_cuerpo->>'tipoComprobante')::integer <> p_tipo_comprobante
    OR (v_cuerpo->>'numero')::integer <> p_numero
    OR round((v_cuerpo#>>'{importes,total}')::numeric, 2) <> round(v_venta.total::numeric, 2)
  THEN
    RAISE EXCEPTION 'FISCAL_PROD_CUERPO_INCONSISTENTE' USING ERRCODE = '22023';
  END IF;

  -- Si Factura A (1), el receptor debe identificarse con CUIT (80)
  IF p_tipo_comprobante = 1 AND (v_cuerpo->>'tipoDocumento')::integer <> 80 THEN
    RAISE EXCEPTION 'FISCAL_PROD_FACTURA_A_REQUIERE_CUIT_RECEPTOR' USING ERRCODE = '22023';
  END IF;

  SELECT coalesce(jsonb_agg(to_jsonb(d) ORDER BY d.id), '[]'::jsonb)
  INTO v_detalles
  FROM public.detalles_venta d
  WHERE d.venta_id = v_venta.id;

  v_venta_snapshot := jsonb_build_object(
    'venta_id', v_venta.id,
    'kiosco_id', v_venta.kiosco_id,
    'total', round(v_venta.total::numeric, 2),
    'fecha_hora', v_venta.fecha_hora,
    'detalles', v_detalles
  );

  v_presentacion_emisor := jsonb_build_object(
    'cuit_emisor', v_emisor.cuit_emisor,
    'punto_venta', v_emisor.punto_venta,
    'razon_social', v_emisor.razon_social,
    'domicilio_comercial', v_emisor.domicilio_comercial,
    'condicion_iva', v_emisor.condicion_iva,
    'ingresos_brutos', v_emisor.ingresos_brutos,
    'inicio_actividades', v_emisor.inicio_actividades,
    'parametros_revision', v_params.revision
  );

  INSERT INTO public.fiscal_operaciones_produccion (
    id, kiosco_id, venta_id, usuario_id, actor_auth_id, entorno, estado, datos_preparacion, venta_snapshot
  ) VALUES (
    p_operacion_id, v_venta.kiosco_id, v_venta.id, v_actor.id, p_actor_auth_id,
    'PRODUCCION', 'PREPARADA', p_datos_preparacion, v_venta_snapshot
  );

  INSERT INTO public.fiscal_reservas_produccion (
    operacion_id, cuit_emisor, punto_venta, tipo_comprobante, numero, estado, solicitud_sha256
  ) VALUES (
    p_operacion_id, v_emisor.cuit_emisor, v_emisor.punto_venta, p_tipo_comprobante::smallint,
    p_numero, 'RESERVADA', lower(p_solicitud_sha256)
  );

  INSERT INTO public.fiscal_solicitudes_produccion (
    operacion_id, cuerpo_canonico, cuerpo, solicitud_sha256, presentacion_emisor
  ) VALUES (
    p_operacion_id, p_cuerpo_canonico, v_cuerpo, lower(p_solicitud_sha256), v_presentacion_emisor
  );

  RETURN jsonb_build_object(
    'operacion_id', p_operacion_id,
    'venta_id', v_venta.id,
    'cuit_emisor', v_emisor.cuit_emisor,
    'punto_venta', v_emisor.punto_venta,
    'tipo_comprobante', p_tipo_comprobante,
    'numero', p_numero,
    'estado', 'RESERVADA',
    'solicitud_sha256', lower(p_solicitud_sha256),
    'idempotente', false
  );
END;
$$;

-- 4. Registro durable de intención ENVIO_INCIERTO antes de llamar FECAESolicitar
CREATE OR REPLACE FUNCTION public.registrar_intencion_envio_factura_produccion(
  p_actor_auth_id uuid,
  p_operacion_id uuid,
  p_intento_id uuid,
  p_solicitud_sha256 text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_op public.fiscal_operaciones_produccion%ROWTYPE;
  v_res public.fiscal_reservas_produccion%ROWTYPE;
BEGIN
  IF p_operacion_id IS NULL OR p_intento_id IS NULL OR p_solicitud_sha256 !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'FISCAL_PROD_INTENCION_PARAMETROS_INVALIDOS' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_op
  FROM public.fiscal_operaciones_produccion
  WHERE id = p_operacion_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'FISCAL_PROD_OPERACION_NO_ENCONTRADA' USING ERRCODE = '22023';
  END IF;

  PERFORM public.fiscal_prod_validar_actor_comercio(p_actor_auth_id, v_op.kiosco_id, false);
  PERFORM public.exigir_comercio_operativo(v_op.kiosco_id);

  SELECT * INTO v_res
  FROM public.fiscal_reservas_produccion
  WHERE operacion_id = p_operacion_id
  FOR UPDATE;

  IF NOT FOUND OR v_res.solicitud_sha256 <> lower(p_solicitud_sha256) THEN
    RAISE EXCEPTION 'FISCAL_PROD_RESERVA_SHA_NO_COINCIDE' USING ERRCODE = '22023';
  END IF;

  IF v_res.estado = 'AUTORIZADA' THEN
    RAISE EXCEPTION 'FISCAL_PROD_OPERACION_YA_AUTORIZADA' USING ERRCODE = '22023';
  END IF;

  IF v_res.estado = 'ENVIO_INCIERTO' THEN
    RAISE EXCEPTION 'FISCAL_PROD_REQUIERE_CONCILIACION_PREVIA' USING ERRCODE = '22023';
  END IF;

  IF v_res.estado <> 'RESERVADA' OR v_op.estado <> 'PREPARADA' THEN
    RAISE EXCEPTION 'FISCAL_PROD_ESTADO_NO_ENVIABLE' USING ERRCODE = '22023';
  END IF;

  UPDATE public.fiscal_reservas_produccion
  SET estado = 'ENVIO_INCIERTO',
      intento_id = p_intento_id,
      intento_en = now()
  WHERE operacion_id = p_operacion_id;

  RETURN jsonb_build_object(
    'operacion_id', p_operacion_id,
    'intento_id', p_intento_id,
    'numero', v_res.numero,
    'estado', 'ENVIO_INCIERTO',
    'solicitud_sha256', v_res.solicitud_sha256,
    'nuevo_envio', true
  );
END;
$$;

-- 5. Registro de respuesta candidata de FECAESolicitar (append-only)
CREATE OR REPLACE FUNCTION public.registrar_respuesta_emision_factura_produccion(
  p_actor_auth_id uuid,
  p_operacion_id uuid,
  p_intento_id uuid,
  p_solicitud_sha256 text,
  p_respuesta jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_op public.fiscal_operaciones_produccion%ROWTYPE;
  v_res public.fiscal_reservas_produccion%ROWTYPE;
BEGIN
  IF p_operacion_id IS NULL OR p_intento_id IS NULL OR p_respuesta IS NULL OR jsonb_typeof(p_respuesta) <> 'object' THEN
    RAISE EXCEPTION 'FISCAL_PROD_RESPUESTA_INVALIDA' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_op FROM public.fiscal_operaciones_produccion WHERE id = p_operacion_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'FISCAL_PROD_OPERACION_NO_ENCONTRADA' USING ERRCODE = '22023';
  END IF;

  PERFORM public.fiscal_prod_validar_actor_comercio(p_actor_auth_id, v_op.kiosco_id, false);

  SELECT * INTO v_res FROM public.fiscal_reservas_produccion WHERE operacion_id = p_operacion_id;
  IF NOT FOUND OR v_res.intento_id IS DISTINCT FROM p_intento_id OR v_res.solicitud_sha256 <> lower(p_solicitud_sha256) THEN
    RAISE EXCEPTION 'FISCAL_PROD_INTENTO_NO_COINCIDE' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.fiscal_respuestas_emision_produccion (
    operacion_id, intento_id, actor_auth_id, solicitud_sha256, respuesta
  ) VALUES (
    p_operacion_id, p_intento_id, p_actor_auth_id, v_res.solicitud_sha256, p_respuesta
  )
  ON CONFLICT (operacion_id, intento_id) DO NOTHING;

  RETURN jsonb_build_object(
    'operacion_id', p_operacion_id,
    'intento_id', p_intento_id,
    'registrado', true
  );
END;
$$;

-- 6. Registro de conciliación FECompConsultar y transición controlada de estado
CREATE OR REPLACE FUNCTION public.registrar_conciliacion_factura_produccion(
  p_actor_auth_id uuid,
  p_operacion_id uuid,
  p_conciliacion_id uuid,
  p_solicitud_sha256 text,
  p_estado text,
  p_cae text DEFAULT NULL,
  p_vencimiento text DEFAULT NULL,
  p_procesado_en text DEFAULT NULL,
  p_decision jsonb DEFAULT '{}'::jsonb,
  p_resultado jsonb DEFAULT '{}'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_op public.fiscal_operaciones_produccion%ROWTYPE;
  v_res public.fiscal_reservas_produccion%ROWTYPE;
  v_aut public.fiscal_autorizaciones_produccion%ROWTYPE;
BEGIN
  IF p_operacion_id IS NULL
    OR p_conciliacion_id IS NULL
    OR p_solicitud_sha256 !~ '^[0-9a-f]{64}$'
    OR p_estado NOT IN ('AUTORIZADA', 'PENDIENTE_CONCILIACION', 'RECHAZO_CONFIRMADO')
  THEN
    RAISE EXCEPTION 'FISCAL_PROD_CONCILIACION_PARAMETROS_INVALIDOS' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_op
  FROM public.fiscal_operaciones_produccion
  WHERE id = p_operacion_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'FISCAL_PROD_OPERACION_NO_ENCONTRADA' USING ERRCODE = '22023';
  END IF;

  PERFORM public.fiscal_prod_validar_actor_comercio(p_actor_auth_id, v_op.kiosco_id, false);

  SELECT * INTO v_res
  FROM public.fiscal_reservas_produccion
  WHERE operacion_id = p_operacion_id
  FOR UPDATE;

  IF NOT FOUND OR v_res.solicitud_sha256 <> lower(p_solicitud_sha256) THEN
    RAISE EXCEPTION 'FISCAL_PROD_RESERVA_SHA_NO_COINCIDE' USING ERRCODE = '22023';
  END IF;

  IF v_res.estado = 'AUTORIZADA' THEN
    SELECT * INTO v_aut FROM public.fiscal_autorizaciones_produccion WHERE operacion_id = p_operacion_id;
    RETURN jsonb_build_object(
      'operacion_id', p_operacion_id,
      'estado', 'AUTORIZADA',
      'numero', v_res.numero,
      'tipo_comprobante', v_res.tipo_comprobante,
      'punto_venta', v_res.punto_venta,
      'cae', v_aut.cae,
      'vencimiento', v_aut.vencimiento,
      'procesado_en', v_aut.procesado_en,
      'solicitud_sha256', v_res.solicitud_sha256,
      'idempotente', true
    );
  END IF;

  IF v_res.estado <> 'ENVIO_INCIERTO' OR v_res.intento_id IS NULL THEN
    RAISE EXCEPTION 'FISCAL_PROD_CONCILIACION_ESTADO_INVALIDO' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.fiscal_reconciliaciones_produccion (
    id, operacion_id, intento_id, solicitud_sha256, decision, resultado
  ) VALUES (
    p_conciliacion_id, p_operacion_id, v_res.intento_id, v_res.solicitud_sha256,
    coalesce(p_decision, '{}'::jsonb), coalesce(p_resultado, '{}'::jsonb)
  )
  ON CONFLICT (id) DO NOTHING;

  IF p_estado = 'AUTORIZADA' THEN
    IF p_cae IS NULL OR p_cae !~ '^[0-9]{14}$' OR p_cae = '00000000000000'
      OR p_vencimiento IS NULL OR p_vencimiento !~ '^[0-9]{8}$'
    THEN
      RAISE EXCEPTION 'FISCAL_PROD_CAE_INVALIDO' USING ERRCODE = '22023';
    END IF;

    INSERT INTO public.fiscal_autorizaciones_produccion (
      operacion_id, intento_id, solicitud_sha256, cae, vencimiento, procesado_en, resultado
    ) VALUES (
      p_operacion_id, v_res.intento_id, v_res.solicitud_sha256, p_cae, p_vencimiento,
      coalesce(nullif(btrim(p_procesado_en), ''), to_char(now() AT TIME ZONE 'UTC', 'YYYYMMDDHH24MISS')),
      coalesce(p_resultado, '{}'::jsonb)
    )
    ON CONFLICT (operacion_id) DO NOTHING;

    UPDATE public.fiscal_reservas_produccion
    SET estado = 'AUTORIZADA'
    WHERE operacion_id = p_operacion_id;

    UPDATE public.fiscal_series_produccion
    SET ultimo_observado = greatest(ultimo_observado, v_res.numero),
        observado_en = now()
    WHERE cuit_emisor = v_res.cuit_emisor
      AND punto_venta = v_res.punto_venta
      AND tipo_comprobante = v_res.tipo_comprobante;

    RETURN jsonb_build_object(
      'operacion_id', p_operacion_id,
      'estado', 'AUTORIZADA',
      'numero', v_res.numero,
      'tipo_comprobante', v_res.tipo_comprobante,
      'punto_venta', v_res.punto_venta,
      'cae', p_cae,
      'vencimiento', p_vencimiento,
      'procesado_en', p_procesado_en,
      'solicitud_sha256', v_res.solicitud_sha256,
      'idempotente', false
    );
  ELSIF p_estado = 'RECHAZO_CONFIRMADO' THEN
    UPDATE public.fiscal_reservas_produccion
    SET estado = 'RECHAZO_CORREGIDO'
    WHERE operacion_id = p_operacion_id;

    UPDATE public.fiscal_operaciones_produccion
    SET estado = 'RECHAZO_CORREGIDO'
    WHERE id = p_operacion_id;

    RETURN jsonb_build_object(
      'operacion_id', p_operacion_id,
      'estado', 'RECHAZO_CORREGIDO',
      'numero', v_res.numero,
      'solicitud_sha256', v_res.solicitud_sha256,
      'idempotente', false
    );
  END IF;

  RETURN jsonb_build_object(
    'operacion_id', p_operacion_id,
    'estado', 'ENVIO_INCIERTO',
    'numero', v_res.numero,
    'solicitud_sha256', v_res.solicitud_sha256,
    'requiere_conciliacion', true
  );
END;
$$;

-- 7. Cargar operación de factura para el worker privado (service_role)
CREATE OR REPLACE FUNCTION public.cargar_operacion_factura_produccion(
  p_actor_auth_id uuid,
  p_operacion_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_op public.fiscal_operaciones_produccion%ROWTYPE;
  v_res public.fiscal_reservas_produccion%ROWTYPE;
  v_sol public.fiscal_solicitudes_produccion%ROWTYPE;
  v_aut public.fiscal_autorizaciones_produccion%ROWTYPE;
  v_aut_found boolean := false;
  v_emisor public.fiscal_emisores_produccion%ROWTYPE;
  v_resp jsonb := NULL;
BEGIN
  IF p_operacion_id IS NULL THEN
    RAISE EXCEPTION 'FISCAL_PROD_OPERACION_INVALIDA' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_op FROM public.fiscal_operaciones_produccion WHERE id = p_operacion_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'FISCAL_PROD_OPERACION_NO_ENCONTRADA' USING ERRCODE = '42501';
  END IF;

  PERFORM public.fiscal_prod_validar_actor_comercio(p_actor_auth_id, v_op.kiosco_id, false);

  SELECT * INTO v_res FROM public.fiscal_reservas_produccion WHERE operacion_id = p_operacion_id;
  SELECT * INTO v_sol FROM public.fiscal_solicitudes_produccion WHERE operacion_id = p_operacion_id;
  SELECT * INTO v_aut FROM public.fiscal_autorizaciones_produccion WHERE operacion_id = p_operacion_id;
  v_aut_found := FOUND;
  SELECT * INTO v_emisor FROM public.fiscal_emisores_produccion WHERE kiosco_id = v_op.kiosco_id;

  IF v_res.intento_id IS NOT NULL THEN
    SELECT r.respuesta INTO v_resp
    FROM public.fiscal_respuestas_emision_produccion r
    WHERE r.operacion_id = p_operacion_id AND r.intento_id = v_res.intento_id;
  END IF;

  RETURN jsonb_build_object(
    'operacion_id', v_op.id,
    'kiosco_id', v_op.kiosco_id,
    'venta_id', v_op.venta_id,
    'estado_operacion', v_op.estado,
    'estado_reserva', v_res.estado,
    'intento_id', v_res.intento_id,
    'numero', v_res.numero,
    'tipo_comprobante', v_res.tipo_comprobante,
    'punto_venta', v_res.punto_venta,
    'cuit_emisor', v_res.cuit_emisor,
    'solicitud_sha256', v_sol.solicitud_sha256,
    'cuerpo_canonico', v_sol.cuerpo_canonico,
    'cuerpo', v_sol.cuerpo,
    'presentacion_emisor', v_sol.presentacion_emisor,
    'respuesta_emision', v_resp,
    'binding', jsonb_build_object(
      'entorno', 'PRODUCCION',
      'servicio', 'wsfe',
      'operacion_id', v_op.id,
      'kiosco_id', v_op.kiosco_id,
      'usuario_id', v_op.usuario_id,
      'cuit_emisor', v_emisor.cuit_emisor,
      'punto_venta', v_emisor.punto_venta,
      'credencial_id', v_emisor.credencial_id,
      'certificado_sha256', v_emisor.certificado_sha256,
      'revision', v_emisor.revision,
      'habilitado', v_emisor.habilitado
    ),
    'autorizacion', CASE WHEN v_aut_found THEN jsonb_build_object(
      'cae', v_aut.cae,
      'vencimiento', v_aut.vencimiento,
      'procesado_en', v_aut.procesado_en,
      'confirmado_en', v_aut.confirmado_en
    ) ELSE NULL END
  );
END;
$$;

-- ============================================================================
-- 8. CICLO COMPLETO DE NOTAS DE CREDITO A/B/C (3, 8, 13) EN PRODUCCION
-- ============================================================================

CREATE OR REPLACE FUNCTION public.preparar_y_reservar_nc_produccion(
  p_actor_auth_id uuid,
  p_venta_id uuid,
  p_operacion_origen_id uuid,
  p_solicitud_id uuid,
  p_ultimo_autorizado integer,
  p_numero integer,
  p_importe numeric,
  p_solicitud jsonb,
  p_cuerpo_canonico text,
  p_cuerpo_sha256 text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_venta public.ventas%ROWTYPE;
  v_actor public.usuarios%ROWTYPE;
  v_emisor public.fiscal_emisores_produccion%ROWTYPE;
  v_op_origen public.fiscal_operaciones_produccion%ROWTYPE;
  v_res_origen public.fiscal_reservas_produccion%ROWTYPE;
  v_sol_origen public.fiscal_solicitudes_produccion%ROWTYPE;
  v_aut_origen public.fiscal_autorizaciones_produccion%ROWTYPE;
  v_nc_existing public.fiscal_nc_operaciones_produccion%ROWTYPE;
  v_nc_res_existing public.fiscal_nc_reservas_produccion%ROWTYPE;
  v_nc_serie public.fiscal_nc_series_produccion%ROWTYPE;
  v_tipo_nc integer;
  v_total_origen numeric(12, 2);
  v_total_nc_previas numeric(12, 2);
  v_cuerpo jsonb;
  v_asoc jsonb;
BEGIN
  IF p_venta_id IS NULL
    OR p_operacion_origen_id IS NULL
    OR p_solicitud_id IS NULL
    OR p_solicitud_id = p_operacion_origen_id
    OR p_ultimo_autorizado IS NULL
    OR p_ultimo_autorizado NOT BETWEEN 0 AND 99999998
    OR p_numero IS NULL
    OR p_numero NOT BETWEEN 1 AND 99999999
    OR p_importe IS NULL
    OR p_importe <= 0
    OR p_importe <> round(p_importe, 2)
    OR p_solicitud IS NULL
    OR jsonb_typeof(p_solicitud) <> 'object'
    OR p_cuerpo_canonico IS NULL
    OR octet_length(p_cuerpo_canonico) NOT BETWEEN 2 AND 262144
    OR p_cuerpo_sha256 IS NULL
    OR p_cuerpo_sha256 !~ '^[0-9a-f]{64}$'
  THEN
    RAISE EXCEPTION 'FISCAL_PROD_NC_PARAMETROS_INVALIDOS' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_venta FROM public.ventas WHERE id = p_venta_id FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'FISCAL_PROD_VENTA_NO_ENCONTRADA' USING ERRCODE = '42501';
  END IF;

  -- Solo Dueño activo del comercio puede emitir Notas de Crédito
  v_actor := public.fiscal_prod_validar_actor_comercio(p_actor_auth_id, v_venta.kiosco_id, true);
  PERFORM public.exigir_comercio_operativo(v_venta.kiosco_id);

  SELECT * INTO v_emisor
  FROM public.fiscal_emisores_produccion
  WHERE kiosco_id = v_venta.kiosco_id
  FOR SHARE;

  IF NOT FOUND OR NOT v_emisor.habilitado OR v_emisor.credencial_id IS NULL OR v_emisor.certificado_sha256 IS NULL THEN
    RAISE EXCEPTION 'FISCAL_PROD_EMISOR_NO_HABILITADO' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_op_origen FROM public.fiscal_operaciones_produccion WHERE id = p_operacion_origen_id FOR SHARE;
  IF NOT FOUND OR v_op_origen.kiosco_id <> v_venta.kiosco_id OR v_op_origen.venta_id <> v_venta.id THEN
    RAISE EXCEPTION 'FISCAL_PROD_NC_FACTURA_ORIGEN_INVALIDA' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_res_origen FROM public.fiscal_reservas_produccion WHERE operacion_id = p_operacion_origen_id FOR SHARE;
  SELECT * INTO v_sol_origen FROM public.fiscal_solicitudes_produccion WHERE operacion_id = p_operacion_origen_id FOR SHARE;
  SELECT * INTO v_aut_origen FROM public.fiscal_autorizaciones_produccion WHERE operacion_id = p_operacion_origen_id FOR SHARE;

  IF NOT FOUND OR v_res_origen.estado <> 'AUTORIZADA' THEN
    RAISE EXCEPTION 'FISCAL_PROD_NC_FACTURA_NO_AUTORIZADA' USING ERRCODE = '22023';
  END IF;

  -- Derivación inmutable 1->3, 6->8, 11->13
  v_tipo_nc := CASE v_res_origen.tipo_comprobante
    WHEN 1 THEN 3
    WHEN 6 THEN 8
    WHEN 11 THEN 13
    ELSE NULL
  END;
  IF v_tipo_nc IS NULL THEN
    RAISE EXCEPTION 'FISCAL_PROD_NC_TIPO_ORIGEN_INVALIDO' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('fiscal_prod_nc_origen:' || p_operacion_origen_id::text));
  PERFORM pg_advisory_xact_lock(
    hashtext('fiscal_prod_nc_serie:' || v_emisor.kiosco_id::text || ':' || v_res_origen.punto_venta::text || ':' || v_tipo_nc::text)
  );

  -- Idempotencia exacta si ya existe esta misma solicitud_id
  SELECT * INTO v_nc_existing FROM public.fiscal_nc_operaciones_produccion WHERE id = p_solicitud_id FOR UPDATE;
  IF FOUND THEN
    SELECT * INTO v_nc_res_existing FROM public.fiscal_nc_reservas_produccion WHERE solicitud_id = p_solicitud_id FOR UPDATE;
    IF v_nc_existing.operacion_origen_id = p_operacion_origen_id AND v_nc_res_existing.cuerpo_sha256 = lower(p_cuerpo_sha256) THEN
      RETURN jsonb_build_object(
        'solicitud_id', v_nc_existing.id,
        'operacion_origen_id', p_operacion_origen_id,
        'venta_id', v_venta.id,
        'tipo_comprobante', v_nc_res_existing.tipo_comprobante,
        'punto_venta', v_nc_res_existing.punto_venta,
        'numero', v_nc_res_existing.numero,
        'estado', v_nc_res_existing.estado,
        'cuerpo_sha256', v_nc_res_existing.cuerpo_sha256,
        'idempotente', true
      );
    END IF;
    RAISE EXCEPTION 'FISCAL_PROD_NC_SOLICITUD_CONFLICTO' USING ERRCODE = '22023';
  END IF;

  -- Bloquear NC en vuelo sobre el mismo comprobante original
  IF EXISTS (
    SELECT 1
    FROM public.fiscal_nc_operaciones_produccion n
    WHERE n.operacion_origen_id = p_operacion_origen_id
      AND n.estado IN ('BORRADOR', 'RESERVADA', 'ENVIO_INCIERTO')
  ) THEN
    RAISE EXCEPTION 'FISCAL_PROD_NC_EN_CURSO_EXISTENTE' USING ERRCODE = '22023';
  END IF;

  -- Tope estricto de monto acumulado <= total de la factura original (impide NC duplicada o superior)
  v_total_origen := round((v_sol_origen.cuerpo#>>'{importes,total}')::numeric, 2);
  SELECT coalesce(sum(round((r.cuerpo_canonico::jsonb#>>'{importes,total}')::numeric, 2)), 0)
  INTO v_total_nc_previas
  FROM public.fiscal_nc_operaciones_produccion n
  JOIN public.fiscal_nc_reservas_produccion r ON r.solicitud_id = n.id
  JOIN public.fiscal_nc_autorizaciones_produccion a ON a.solicitud_id = n.id
  WHERE n.operacion_origen_id = p_operacion_origen_id;

  IF v_total_nc_previas >= v_total_origen THEN
    RAISE EXCEPTION 'FISCAL_PROD_NC_DUPLICADA_TOTAL_CUBIERTO' USING ERRCODE = '22023';
  END IF;

  IF (v_total_nc_previas + p_importe) > v_total_origen THEN
    RAISE EXCEPTION 'FISCAL_PROD_NC_IMPORTE_EXCEDE_FACTURA' USING ERRCODE = '22023';
  END IF;

  -- Validar CbteAsoc inmutable y prohibir autorreferencia en el cuerpo canónico
  v_cuerpo := p_cuerpo_canonico::jsonb;
  IF v_cuerpo->>'entorno' <> 'PRODUCCION'
    OR v_cuerpo->>'cuitEmisor' <> v_res_origen.cuit_emisor
    OR (v_cuerpo->>'puntoVenta')::integer <> v_res_origen.punto_venta
    OR (v_cuerpo->>'tipoComprobante')::integer <> v_tipo_nc
    OR (v_cuerpo->>'numero')::integer <> p_numero
    OR round((v_cuerpo#>>'{importes,total}')::numeric, 2) <> round(p_importe, 2)
    OR jsonb_typeof(v_cuerpo->'comprobantesAsociados') <> 'array'
    OR jsonb_array_length(v_cuerpo->'comprobantesAsociados') <> 1
  THEN
    RAISE EXCEPTION 'FISCAL_PROD_NC_CUERPO_INVALIDO' USING ERRCODE = '22023';
  END IF;

  v_asoc := v_cuerpo->'comprobantesAsociados'->0;
  IF (v_asoc->>'tipo')::integer <> v_res_origen.tipo_comprobante
    OR (v_asoc->>'tipo')::integer IN (3, 8, 13)
    OR (v_asoc->>'puntoVenta')::integer <> v_res_origen.punto_venta
    OR (v_asoc->>'numero')::integer <> v_res_origen.numero
    OR v_asoc->>'cuit' <> v_res_origen.cuit_emisor
    OR v_asoc->>'fecha' <> (v_sol_origen.cuerpo->>'fecha')
  THEN
    RAISE EXCEPTION 'FISCAL_PROD_NC_CBTE_ASOC_INVALIDO' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.fiscal_nc_reservas_produccion r
    WHERE r.cuit_emisor = v_res_origen.cuit_emisor
      AND r.punto_venta = v_res_origen.punto_venta
      AND r.tipo_comprobante = v_tipo_nc
      AND r.estado IN ('RESERVADA', 'ENVIO_INCIERTO')
  ) THEN
    RAISE EXCEPTION 'FISCAL_PROD_NC_SERIE_CON_RESERVA_PENDIENTE' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.fiscal_nc_series_produccion (
    cuit_emisor, punto_venta, tipo_comprobante, ultimo_observado, observado_en
  ) VALUES (
    v_res_origen.cuit_emisor, v_res_origen.punto_venta, v_tipo_nc::smallint, p_ultimo_autorizado, now()
  )
  ON CONFLICT (cuit_emisor, punto_venta, tipo_comprobante) DO UPDATE SET
    ultimo_observado = greatest(public.fiscal_nc_series_produccion.ultimo_observado, EXCLUDED.ultimo_observado),
    observado_en = now()
  RETURNING * INTO v_nc_serie;

  IF p_numero <> (v_nc_serie.ultimo_observado + 1)
    OR EXISTS (
      SELECT 1
      FROM public.fiscal_nc_reservas_produccion r
      WHERE r.cuit_emisor = v_res_origen.cuit_emisor
        AND r.punto_venta = v_res_origen.punto_venta
        AND r.tipo_comprobante = v_tipo_nc
        AND r.numero >= p_numero
    )
  THEN
    RAISE EXCEPTION 'FISCAL_PROD_NC_NUMERO_CORRELATIVO_INVALIDO' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.fiscal_nc_operaciones_produccion (
    id, kiosco_id, venta_id, operacion_origen_id, usuario_id, actor_auth_id,
    entorno, estado, solicitud, solicitud_sha256
  ) VALUES (
    p_solicitud_id, v_venta.kiosco_id, v_venta.id, p_operacion_origen_id, v_actor.id, p_actor_auth_id,
    'PRODUCCION', 'RESERVADA', p_solicitud, lower(p_cuerpo_sha256)
  );

  INSERT INTO public.fiscal_nc_reservas_produccion (
    solicitud_id, cuit_emisor, punto_venta, tipo_comprobante, numero, estado, cuerpo_canonico, cuerpo_sha256
  ) VALUES (
    p_solicitud_id, v_res_origen.cuit_emisor, v_res_origen.punto_venta, v_tipo_nc::smallint,
    p_numero, 'RESERVADA', p_cuerpo_canonico, lower(p_cuerpo_sha256)
  );

  RETURN jsonb_build_object(
    'solicitud_id', p_solicitud_id,
    'operacion_origen_id', p_operacion_origen_id,
    'venta_id', v_venta.id,
    'cuit_emisor', v_res_origen.cuit_emisor,
    'punto_venta', v_res_origen.punto_venta,
    'tipo_comprobante', v_tipo_nc,
    'numero', p_numero,
    'estado', 'RESERVADA',
    'cuerpo_sha256', lower(p_cuerpo_sha256),
    'idempotente', false
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.registrar_intencion_envio_nc_produccion(
  p_actor_auth_id uuid,
  p_solicitud_id uuid,
  p_intento_id uuid,
  p_cuerpo_sha256 text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_op public.fiscal_nc_operaciones_produccion%ROWTYPE;
  v_res public.fiscal_nc_reservas_produccion%ROWTYPE;
BEGIN
  IF p_solicitud_id IS NULL OR p_intento_id IS NULL OR p_cuerpo_sha256 !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'FISCAL_PROD_NC_INTENCION_INVALIDA' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_op FROM public.fiscal_nc_operaciones_produccion WHERE id = p_solicitud_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'FISCAL_PROD_NC_NO_ENCONTRADA' USING ERRCODE = '22023';
  END IF;

  PERFORM public.fiscal_prod_validar_actor_comercio(p_actor_auth_id, v_op.kiosco_id, true);
  PERFORM public.exigir_comercio_operativo(v_op.kiosco_id);

  SELECT * INTO v_res FROM public.fiscal_nc_reservas_produccion WHERE solicitud_id = p_solicitud_id FOR UPDATE;
  IF NOT FOUND OR v_res.cuerpo_sha256 <> lower(p_cuerpo_sha256) THEN
    RAISE EXCEPTION 'FISCAL_PROD_NC_SHA_NO_COINCIDE' USING ERRCODE = '22023';
  END IF;

  IF v_res.estado = 'AUTORIZADA' THEN
    RAISE EXCEPTION 'FISCAL_PROD_NC_YA_AUTORIZADA' USING ERRCODE = '22023';
  END IF;

  IF v_res.estado = 'ENVIO_INCIERTO' THEN
    RAISE EXCEPTION 'FISCAL_PROD_NC_REQUIERE_CONCILIACION_PREVIA' USING ERRCODE = '22023';
  END IF;

  IF v_res.estado <> 'RESERVADA' THEN
    RAISE EXCEPTION 'FISCAL_PROD_NC_ESTADO_NO_ENVIABLE' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.fiscal_nc_intenciones_produccion (
    solicitud_id, intento_id, actor_auth_id, cuerpo_sha256
  ) VALUES (
    p_solicitud_id, p_intento_id, p_actor_auth_id, v_res.cuerpo_sha256
  );

  UPDATE public.fiscal_nc_operaciones_produccion
  SET estado = 'ENVIO_INCIERTO'
  WHERE id = p_solicitud_id;

  UPDATE public.fiscal_nc_reservas_produccion
  SET estado = 'ENVIO_INCIERTO',
      intento_id = p_intento_id,
      intento_en = now()
  WHERE solicitud_id = p_solicitud_id;

  RETURN jsonb_build_object(
    'solicitud_id', p_solicitud_id,
    'intento_id', p_intento_id,
    'numero', v_res.numero,
    'estado', 'ENVIO_INCIERTO',
    'cuerpo_sha256', v_res.cuerpo_sha256,
    'nuevo_envio', true
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.registrar_conciliacion_nc_produccion(
  p_actor_auth_id uuid,
  p_solicitud_id uuid,
  p_conciliacion_id uuid,
  p_cuerpo_sha256 text,
  p_estado text,
  p_cae text DEFAULT NULL,
  p_vencimiento text DEFAULT NULL,
  p_decision jsonb DEFAULT '{}'::jsonb,
  p_resultado jsonb DEFAULT '{}'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_op public.fiscal_nc_operaciones_produccion%ROWTYPE;
  v_res public.fiscal_nc_reservas_produccion%ROWTYPE;
  v_aut public.fiscal_nc_autorizaciones_produccion%ROWTYPE;
BEGIN
  IF p_solicitud_id IS NULL
    OR p_conciliacion_id IS NULL
    OR p_cuerpo_sha256 !~ '^[0-9a-f]{64}$'
    OR p_estado NOT IN ('AUTORIZADA', 'PENDIENTE_CONCILIACION', 'CONFLICTO')
  THEN
    RAISE EXCEPTION 'FISCAL_PROD_NC_CONCILIACION_PARAMETROS_INVALIDOS' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_op FROM public.fiscal_nc_operaciones_produccion WHERE id = p_solicitud_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'FISCAL_PROD_NC_NO_ENCONTRADA' USING ERRCODE = '22023';
  END IF;

  PERFORM public.fiscal_prod_validar_actor_comercio(p_actor_auth_id, v_op.kiosco_id, true);

  SELECT * INTO v_res FROM public.fiscal_nc_reservas_produccion WHERE solicitud_id = p_solicitud_id FOR UPDATE;
  IF NOT FOUND OR v_res.cuerpo_sha256 <> lower(p_cuerpo_sha256) THEN
    RAISE EXCEPTION 'FISCAL_PROD_NC_SHA_NO_COINCIDE' USING ERRCODE = '22023';
  END IF;

  IF v_res.estado = 'AUTORIZADA' THEN
    SELECT * INTO v_aut FROM public.fiscal_nc_autorizaciones_produccion WHERE solicitud_id = p_solicitud_id;
    RETURN jsonb_build_object(
      'solicitud_id', p_solicitud_id,
      'estado', 'AUTORIZADA',
      'numero', v_res.numero,
      'tipo_comprobante', v_res.tipo_comprobante,
      'punto_venta', v_res.punto_venta,
      'cae', v_aut.cae,
      'vencimiento', v_aut.vencimiento,
      'cuerpo_sha256', v_res.cuerpo_sha256,
      'idempotente', true
    );
  END IF;

  IF v_res.estado <> 'ENVIO_INCIERTO' OR v_res.intento_id IS NULL THEN
    RAISE EXCEPTION 'FISCAL_PROD_NC_CONCILIACION_ESTADO_INVALIDO' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.fiscal_nc_reconciliaciones_produccion (
    id, solicitud_id, intento_id, cuerpo_sha256, decision, resultado
  ) VALUES (
    p_conciliacion_id, p_solicitud_id, v_res.intento_id, v_res.cuerpo_sha256,
    coalesce(p_decision, '{}'::jsonb), coalesce(p_resultado, '{}'::jsonb)
  )
  ON CONFLICT (id) DO NOTHING;

  IF p_estado = 'AUTORIZADA' THEN
    IF p_cae IS NULL OR p_cae !~ '^[0-9]{14}$' OR p_cae = '00000000000000'
      OR p_vencimiento IS NULL OR p_vencimiento !~ '^[0-9]{8}$'
    THEN
      RAISE EXCEPTION 'FISCAL_PROD_NC_CAE_INVALIDO' USING ERRCODE = '22023';
    END IF;

    INSERT INTO public.fiscal_nc_autorizaciones_produccion (
      solicitud_id, intento_id, cuerpo_sha256, cuit_emisor, punto_venta,
      tipo_comprobante, numero, cae, vencimiento, resultado
    ) VALUES (
      p_solicitud_id, v_res.intento_id, v_res.cuerpo_sha256, v_res.cuit_emisor,
      v_res.punto_venta, v_res.tipo_comprobante, v_res.numero, p_cae, p_vencimiento,
      coalesce(p_resultado, '{}'::jsonb)
    )
    ON CONFLICT (solicitud_id) DO NOTHING;

    UPDATE public.fiscal_nc_operaciones_produccion SET estado = 'AUTORIZADA' WHERE id = p_solicitud_id;
    UPDATE public.fiscal_nc_reservas_produccion SET estado = 'AUTORIZADA' WHERE solicitud_id = p_solicitud_id;

    UPDATE public.fiscal_nc_series_produccion
    SET ultimo_observado = greatest(ultimo_observado, v_res.numero),
        observado_en = now()
    WHERE cuit_emisor = v_res.cuit_emisor
      AND punto_venta = v_res.punto_venta
      AND tipo_comprobante = v_res.tipo_comprobante;

    RETURN jsonb_build_object(
      'solicitud_id', p_solicitud_id,
      'estado', 'AUTORIZADA',
      'numero', v_res.numero,
      'tipo_comprobante', v_res.tipo_comprobante,
      'punto_venta', v_res.punto_venta,
      'cae', p_cae,
      'vencimiento', p_vencimiento,
      'cuerpo_sha256', v_res.cuerpo_sha256,
      'idempotente', false
    );
  ELSIF p_estado = 'CONFLICTO' THEN
    UPDATE public.fiscal_nc_operaciones_produccion SET estado = 'CONFLICTO' WHERE id = p_solicitud_id;
    UPDATE public.fiscal_nc_reservas_produccion SET estado = 'CONFLICTO' WHERE solicitud_id = p_solicitud_id;
    RETURN jsonb_build_object(
      'solicitud_id', p_solicitud_id,
      'estado', 'CONFLICTO',
      'numero', v_res.numero,
      'cuerpo_sha256', v_res.cuerpo_sha256
    );
  END IF;

  RETURN jsonb_build_object(
    'solicitud_id', p_solicitud_id,
    'estado', 'ENVIO_INCIERTO',
    'numero', v_res.numero,
    'cuerpo_sha256', v_res.cuerpo_sha256,
    'requiere_conciliacion', true
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.cargar_operacion_nc_produccion(
  p_actor_auth_id uuid,
  p_solicitud_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_op public.fiscal_nc_operaciones_produccion%ROWTYPE;
  v_res public.fiscal_nc_reservas_produccion%ROWTYPE;
  v_aut public.fiscal_nc_autorizaciones_produccion%ROWTYPE;
  v_aut_found boolean := false;
  v_emisor public.fiscal_emisores_produccion%ROWTYPE;
BEGIN
  IF p_solicitud_id IS NULL THEN
    RAISE EXCEPTION 'FISCAL_PROD_NC_INVALIDA' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_op FROM public.fiscal_nc_operaciones_produccion WHERE id = p_solicitud_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'FISCAL_PROD_NC_NO_ENCONTRADA' USING ERRCODE = '42501';
  END IF;

  PERFORM public.fiscal_prod_validar_actor_comercio(p_actor_auth_id, v_op.kiosco_id, true);

  SELECT * INTO v_res FROM public.fiscal_nc_reservas_produccion WHERE solicitud_id = p_solicitud_id;
  SELECT * INTO v_aut FROM public.fiscal_nc_autorizaciones_produccion WHERE solicitud_id = p_solicitud_id;
  v_aut_found := FOUND;
  SELECT * INTO v_emisor FROM public.fiscal_emisores_produccion WHERE kiosco_id = v_op.kiosco_id;

  RETURN jsonb_build_object(
    'solicitud_id', v_op.id,
    'operacion_origen_id', v_op.operacion_origen_id,
    'kiosco_id', v_op.kiosco_id,
    'venta_id', v_op.venta_id,
    'estado_operacion', v_op.estado,
    'estado_reserva', v_res.estado,
    'intento_id', v_res.intento_id,
    'numero', v_res.numero,
    'tipo_comprobante', v_res.tipo_comprobante,
    'punto_venta', v_res.punto_venta,
    'cuit_emisor', v_res.cuit_emisor,
    'cuerpo_sha256', v_res.cuerpo_sha256,
    'cuerpo_canonico', v_res.cuerpo_canonico,
    'cuerpo', v_res.cuerpo_canonico::jsonb,
    'binding', jsonb_build_object(
      'entorno', 'PRODUCCION',
      'servicio', 'wsfe',
      'operacion_id', v_op.id,
      'kiosco_id', v_op.kiosco_id,
      'usuario_id', v_op.usuario_id,
      'cuit_emisor', v_emisor.cuit_emisor,
      'punto_venta', v_emisor.punto_venta,
      'credencial_id', v_emisor.credencial_id,
      'certificado_sha256', v_emisor.certificado_sha256,
      'revision', v_emisor.revision,
      'habilitado', v_emisor.habilitado
    ),
    'autorizacion', CASE WHEN v_aut_found THEN jsonb_build_object(
      'cae', v_aut.cae,
      'vencimiento', v_aut.vencimiento,
      'confirmado_en', v_aut.confirmado_en
    ) ELSE NULL END
  );
END;
$$;

-- ============================================================================
-- 9. CONSULTAS SEGURAS DE ESTADO FISCAL E HISTORIAL PARA UI (authenticated)
--    Sin secretos, sin credencial_id/certificado_sha256 y sin XML crudo.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.consultar_estado_fiscal_venta_produccion(
  p_venta_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor public.usuarios%ROWTYPE;
  v_venta public.ventas%ROWTYPE;
  v_emisor public.fiscal_emisores_produccion%ROWTYPE;
  v_emisor_found boolean := false;
  v_params public.fiscal_parametros_produccion%ROWTYPE;
  v_params_found boolean := false;
  v_op public.fiscal_operaciones_produccion%ROWTYPE;
  v_res public.fiscal_reservas_produccion%ROWTYPE;
  v_sol public.fiscal_solicitudes_produccion%ROWTYPE;
  v_aut public.fiscal_autorizaciones_produccion%ROWTYPE;
  v_aut_found boolean := false;
  v_factura jsonb := NULL;
  v_ncs jsonb := '[]'::jsonb;
  v_lineas_venta jsonb := '[]'::jsonb;
  v_pagos_venta jsonb := '[]'::jsonb;
  v_incluye_envases boolean;
BEGIN
  IF auth.uid() IS NULL OR NOT coalesce(auth.role() = 'authenticated', false) THEN
    RAISE EXCEPTION 'Autenticación requerida' USING ERRCODE = '42501';
  END IF;

  IF p_venta_id IS NULL THEN
    RAISE EXCEPTION 'FISCAL_PROD_VENTA_INVALIDA' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_venta FROM public.ventas WHERE id = p_venta_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'FISCAL_PROD_VENTA_NO_ENCONTRADA' USING ERRCODE = '42501';
  END IF;

  v_actor := public.fiscal_prod_validar_actor_comercio(auth.uid(), v_venta.kiosco_id, false);

  v_incluye_envases := EXISTS (
    SELECT 1 FROM public.detalles_venta d
    WHERE d.venta_id = v_venta.id AND coalesce(d.es_devolucion_envase, false)
  );

  SELECT coalesce(
    jsonb_agg(
      jsonb_build_object(
        'descripcion', coalesce(nullif(btrim(p.descripcion), ''), 'Artículo'),
        'cantidad', d.cantidad,
        'precio_unitario', to_char(round(d.precio_unitario::numeric, 2), 'FM9999999990.00'),
        'subtotal', to_char(round(d.subtotal::numeric, 2), 'FM9999999990.00')
      )
      ORDER BY d.id
    ),
    '[]'::jsonb
  )
  INTO v_lineas_venta
  FROM public.detalles_venta d
  LEFT JOIN public.productos p ON p.id = d.producto_id
  WHERE d.venta_id = v_venta.id;

  SELECT coalesce(
    jsonb_agg(
      jsonb_build_object(
        'medio_pago', pv.medio_pago,
        'monto', to_char(round(pv.monto::numeric, 2), 'FM9999999990.00')
      )
      ORDER BY pv.id
    ),
    '[]'::jsonb
  )
  INTO v_pagos_venta
  FROM public.pagos_venta pv
  WHERE pv.venta_id = v_venta.id;

  SELECT * INTO v_emisor FROM public.fiscal_emisores_produccion WHERE kiosco_id = v_venta.kiosco_id;
  v_emisor_found := FOUND;

  SELECT * INTO v_params
  FROM public.fiscal_parametros_produccion
  WHERE habilitado = true AND consultado_en <= now() AND vence_en > now()
  ORDER BY revision DESC
  LIMIT 1;
  v_params_found := FOUND;

  SELECT * INTO v_op
  FROM public.fiscal_operaciones_produccion
  WHERE kiosco_id = v_venta.kiosco_id
    AND venta_id = v_venta.id
    AND entorno = 'PRODUCCION'
  ORDER BY creado_en DESC
  LIMIT 1;

  IF FOUND THEN
    SELECT * INTO v_res FROM public.fiscal_reservas_produccion WHERE operacion_id = v_op.id;
    SELECT * INTO v_sol FROM public.fiscal_solicitudes_produccion WHERE operacion_id = v_op.id;
    SELECT * INTO v_aut FROM public.fiscal_autorizaciones_produccion WHERE operacion_id = v_op.id;
    v_aut_found := FOUND;

    v_factura := jsonb_build_object(
      'operacion_id', v_op.id,
      'estado', v_res.estado,
      'cuit_emisor', v_res.cuit_emisor,
      'punto_venta', v_res.punto_venta,
      'tipo_comprobante', v_res.tipo_comprobante,
      'numero', v_res.numero,
      'solicitud_sha256', v_res.solicitud_sha256,
      'requiere_conciliacion', (v_res.estado = 'ENVIO_INCIERTO'),
      'presentacion_emisor', v_sol.presentacion_emisor,
      'comprobante', v_sol.cuerpo,
      'cae', CASE WHEN v_aut_found THEN v_aut.cae ELSE NULL END,
      'cae_vencimiento', CASE WHEN v_aut_found THEN v_aut.vencimiento ELSE NULL END,
      'procesado_en', CASE WHEN v_aut_found THEN v_aut.procesado_en ELSE NULL END,
      'confirmado_en', CASE WHEN v_aut_found THEN v_aut.confirmado_en ELSE NULL END
    );

    SELECT coalesce(
      jsonb_agg(
        jsonb_build_object(
          'solicitud_id', n.id,
          'operacion_origen_id', n.operacion_origen_id,
          'estado', nr.estado,
          'cuit_emisor', nr.cuit_emisor,
          'tipo_comprobante', nr.tipo_comprobante,
          'punto_venta', nr.punto_venta,
          'numero', nr.numero,
          'importe', (nr.cuerpo_canonico::jsonb#>>'{importes,total}'),
          'cuerpo_sha256', nr.cuerpo_sha256,
          'requiere_conciliacion', (nr.estado = 'ENVIO_INCIERTO'),
          'motivo', (n.solicitud->>'motivo'),
          'comprobante', (nr.cuerpo_canonico::jsonb),
          'cbte_asoc', (nr.cuerpo_canonico::jsonb->'comprobantesAsociados'->0),
          'cae', na.cae,
          'cae_vencimiento', na.vencimiento,
          'confirmado_en', na.confirmado_en
        )
        ORDER BY n.creado_en DESC
      ),
      '[]'::jsonb
    )
    INTO v_ncs
    FROM public.fiscal_nc_operaciones_produccion n
    JOIN public.fiscal_nc_reservas_produccion nr ON nr.solicitud_id = n.id
    LEFT JOIN public.fiscal_nc_autorizaciones_produccion na ON na.solicitud_id = n.id
    WHERE n.operacion_origen_id = v_op.id;
  END IF;

  RETURN jsonb_build_object(
    'entorno', 'PRODUCCION',
    'venta_id', v_venta.id,
    'kiosco_id', v_venta.kiosco_id,
    'estado_venta', v_venta.estado,
    'fecha_venta', v_venta.fecha_hora,
    'total_venta', to_char(round(v_venta.total::numeric, 2), 'FM9999999990.00'),
    'lineas_venta', v_lineas_venta,
    'pagos_venta', v_pagos_venta,
    'incluye_recepcion_envases', v_incluye_envases,
    'actor_rol', v_actor.rol,
    'emisor', CASE WHEN v_emisor_found THEN jsonb_build_object(
      'existe', true,
      'habilitado', v_emisor.habilitado,
      'cuit_emisor', v_emisor.cuit_emisor,
      'punto_venta', v_emisor.punto_venta,
      'razon_social', v_emisor.razon_social,
      'domicilio_comercial', v_emisor.domicilio_comercial,
      'condicion_iva', v_emisor.condicion_iva,
      'ingresos_brutos', v_emisor.ingresos_brutos,
      'inicio_actividades', v_emisor.inicio_actividades,
      'certificado_delegado_vinculado', (v_emisor.credencial_id IS NOT NULL AND v_emisor.certificado_sha256 IS NOT NULL)
    ) ELSE jsonb_build_object(
      'existe', false,
      'habilitado', false,
      'certificado_delegado_vinculado', false
    ) END,
    'parametros_vigentes', v_params_found,
    'condiciones_iva_receptor', CASE WHEN v_params_found THEN v_params.condiciones ELSE '[]'::jsonb END,
    'alicuotas_iva', CASE WHEN v_params_found THEN v_params.alicuotas ELSE '[]'::jsonb END,
    'factura', v_factura,
    'notas_credito', v_ncs
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.listar_historial_fiscal_comercio_produccion(
  p_limite integer DEFAULT 50
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor public.usuarios%ROWTYPE;
  v_lim integer;
BEGIN
  IF auth.uid() IS NULL OR NOT coalesce(auth.role() = 'authenticated', false) THEN
    RAISE EXCEPTION 'Autenticación requerida' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_actor
  FROM public.usuarios
  WHERE auth_user_id = auth.uid() AND activo = true
  LIMIT 1;

  IF NOT FOUND OR v_actor.es_superadmin OR v_actor.kiosco_id IS NULL THEN
    RAISE EXCEPTION 'FISCAL_PROD_ACCESO_NO_AUTORIZADO' USING ERRCODE = '42501';
  END IF;

  v_lim := least(greatest(coalesce(p_limite, 50), 1), 200);

  RETURN coalesce(
    (
      SELECT jsonb_agg(item ORDER BY creado_en DESC)
      FROM (
        SELECT
          o.creado_en,
          jsonb_build_object(
            'clase', 'FACTURA',
            'operacion_id', o.id,
            'venta_id', o.venta_id,
            'estado', r.estado,
            'tipo_comprobante', r.tipo_comprobante,
            'punto_venta', r.punto_venta,
            'numero', r.numero,
            'importe', (s.cuerpo#>>'{importes,total}'),
            'cae', a.cae,
            'cae_vencimiento', a.vencimiento,
            'creado_en', o.creado_en
          ) AS item
        FROM public.fiscal_operaciones_produccion o
        JOIN public.fiscal_reservas_produccion r ON r.operacion_id = o.id
        JOIN public.fiscal_solicitudes_produccion s ON s.operacion_id = o.id
        LEFT JOIN public.fiscal_autorizaciones_produccion a ON a.operacion_id = o.id
        WHERE o.kiosco_id = v_actor.kiosco_id
        UNION ALL
        SELECT
          n.creado_en,
          jsonb_build_object(
            'clase', 'NOTA_CREDITO',
            'operacion_id', n.id,
            'operacion_origen_id', n.operacion_origen_id,
            'venta_id', n.venta_id,
            'estado', nr.estado,
            'tipo_comprobante', nr.tipo_comprobante,
            'punto_venta', nr.punto_venta,
            'numero', nr.numero,
            'importe', (nr.cuerpo_canonico::jsonb#>>'{importes,total}'),
            'cae', na.cae,
            'cae_vencimiento', na.vencimiento,
            'creado_en', n.creado_en
          ) AS item
        FROM public.fiscal_nc_operaciones_produccion n
        JOIN public.fiscal_nc_reservas_produccion nr ON nr.solicitud_id = n.id
        LEFT JOIN public.fiscal_nc_autorizaciones_produccion na ON na.solicitud_id = n.id
        WHERE n.kiosco_id = v_actor.kiosco_id
        ORDER BY creado_en DESC
        LIMIT v_lim
      ) sub
    ),
    '[]'::jsonb
  );
END;
$$;

-- 10. Privilegios explícitos (helpers revocados; worker RPCs -> service_role; UI RPCs -> authenticated)
ALTER FUNCTION public.fiscal_prod_validar_actor_comercio(uuid, uuid, boolean) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.fiscal_prod_validar_actor_comercio(uuid, uuid, boolean) FROM PUBLIC, anon, authenticated, service_role;

DO $$
DECLARE
  fn text;
  worker_sigs text[] := ARRAY[
    'public.cargar_contexto_emision_produccion(uuid,uuid)',
    'public.preparar_y_reservar_factura_produccion(uuid,uuid,uuid,integer,integer,integer,jsonb,text,text)',
    'public.registrar_intencion_envio_factura_produccion(uuid,uuid,uuid,text)',
    'public.registrar_respuesta_emision_factura_produccion(uuid,uuid,uuid,text,jsonb)',
    'public.registrar_conciliacion_factura_produccion(uuid,uuid,uuid,text,text,text,text,text,jsonb,jsonb)',
    'public.cargar_operacion_factura_produccion(uuid,uuid)',
    'public.preparar_y_reservar_nc_produccion(uuid,uuid,uuid,uuid,integer,integer,numeric,jsonb,text,text)',
    'public.registrar_intencion_envio_nc_produccion(uuid,uuid,uuid,text)',
    'public.registrar_conciliacion_nc_produccion(uuid,uuid,uuid,text,text,text,text,jsonb,jsonb)',
    'public.cargar_operacion_nc_produccion(uuid,uuid)'
  ];
  ui_sigs text[] := ARRAY[
    'public.consultar_estado_fiscal_venta_produccion(uuid)',
    'public.listar_historial_fiscal_comercio_produccion(integer)'
  ];
BEGIN
  FOREACH fn IN ARRAY worker_sigs LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO postgres', fn);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role', fn);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fn);
  END LOOP;

  FOREACH fn IN ARRAY ui_sigs LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO postgres', fn);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role', fn);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', fn);
  END LOOP;
END;
$$;

NOTIFY pgrst, 'reload schema';
COMMIT;
