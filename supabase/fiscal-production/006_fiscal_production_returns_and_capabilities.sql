-- ============================================================================
-- KIOSKOPOS ARCA PRODUCCION (PASO E1) — 006: CONVIVENCIA CON DEVOLUCIONES,
-- APLICACION COMERCIAL ATOMICA DE NC Y GESTION DE CAPACIDADES PILOTO
-- Aditivo e idempotente sobre 001..005 y la cadena comercial de 56 scripts.
-- Cubre en entorno PRODUCCION (aislado de pilot-fiscal (HOMOLOGACION)):
--   1. Brecha A: bloqueo fail-closed de facturacion sobre ventas con
--      devoluciones comerciales previas (FISCAL_VENTA_CON_DEVOLUCION_COMERCIAL)
--      + exposicion de tiene_devolucion_comercial y aplicacion_comercial de NC.
--   2. Brecha B: trigger BEFORE INSERT OR UPDATE OR DELETE sobre
--      public.devoluciones_venta que impide devoluciones comerciales directas
--      en ventas con operacion fiscal productiva, salvo paso formal autorizado
--      por current_setting('app.fiscal_prod_nc_apply_authorized', true) = 'true'.
--   3. Brecha C: RPC service_role-only aplicar_comercial_nc_produccion(...)
--      que aplica atomicamente en caja y stock (incluyendo lotes) una NC
--      autorizada/conciliada en ARCA Produccion y persiste el registro
--      inmutable en public.fiscal_nc_aplicaciones_produccion.
--   4. Gestion SuperAdmin + lectura Dueno de piloto_operaciones_capacidades
--      conservando REVOKE ALL directo (tabla y columnas) para anon,
--      authenticated y service_role.
-- ============================================================================
BEGIN;

-- 0. Prerrequisitos de la cadena comercial y fiscal productiva
DO $$
BEGIN
  IF to_regclass('public.piloto_operaciones_capacidades') IS NULL
    OR to_regclass('public.devoluciones_venta') IS NULL
    OR to_regclass('public.detalles_devolucion') IS NULL
    OR to_regclass('public.devolucion_reposiciones_atomicas') IS NULL
    OR to_regclass('public.fiscal_operaciones_produccion') IS NULL
    OR to_regclass('public.fiscal_nc_autorizaciones_produccion') IS NULL
    OR to_regclass('public.fiscal_nc_aplicaciones_produccion') IS NULL
  THEN
    RAISE EXCEPTION 'FISCAL_PROD_006_PRERREQUISITOS_AUSENTES';
  END IF;
END;
$$;

-- 1. Tabla privada append-only de reposiciones historicas de stock por NC productiva
--    (evita colisionar con devolucion_reposiciones_atomicas cuya FK apunta a
--    devoluciones_parciales_atomicas, y permite descontar disponibilidad de lotes/salidas).
CREATE TABLE IF NOT EXISTS public.fiscal_nc_reposiciones_produccion (
  solicitud_id uuid NOT NULL REFERENCES public.fiscal_nc_aplicaciones_produccion(solicitud_id) ON DELETE RESTRICT,
  movimiento_original_id uuid NOT NULL REFERENCES public.movimientos_stock(id) ON DELETE RESTRICT,
  movimiento_nuevo_id uuid NOT NULL UNIQUE REFERENCES public.movimientos_stock(id) ON DELETE RESTRICT,
  cantidad numeric(12, 3) NOT NULL CHECK (cantidad > 0),
  costo_unitario numeric(12, 2) NOT NULL CHECK (costo_unitario >= 0),
  PRIMARY KEY (solicitud_id, movimiento_original_id)
);

ALTER TABLE public.fiscal_nc_reposiciones_produccion ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fiscal_nc_reposiciones_produccion FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.fiscal_nc_reposiciones_produccion FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS fiscal_nc_reposiciones_produccion_inmutable ON public.fiscal_nc_reposiciones_produccion;
CREATE TRIGGER fiscal_nc_reposiciones_produccion_inmutable
  BEFORE UPDATE OR DELETE ON public.fiscal_nc_reposiciones_produccion
  FOR EACH ROW EXECUTE FUNCTION public.fiscal_produccion_registro_inmutable();

-- 2. Brecha A — Contexto, reserva de factura y consulta UI conscientes de devoluciones_venta y aplicacion NC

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
  v_tiene_devolucion boolean;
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

  v_tiene_devolucion := EXISTS (
    SELECT 1
    FROM public.devoluciones_venta dv
    WHERE dv.venta_id = v_venta.id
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
      'tiene_devolucion_comercial', v_tiene_devolucion,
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

  -- Serializar la venta con FOR UPDATE (mismo lock que toma devoluciones_venta)
  SELECT * INTO v_venta
  FROM public.ventas
  WHERE id = p_venta_id
  FOR UPDATE;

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

  -- Brecha A: bloquear fail-closed si la venta ya registra devolucion comercial
  IF EXISTS (
    SELECT 1
    FROM public.devoluciones_venta dv
    WHERE dv.venta_id = v_venta.id
  ) THEN
    RAISE EXCEPTION 'FISCAL_VENTA_CON_DEVOLUCION_COMERCIAL' USING ERRCODE = '22023';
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

  PERFORM pg_advisory_xact_lock(hashtext('fiscal_prod_venta:' || v_venta.id::text));
  PERFORM pg_advisory_xact_lock(
    hashtext('fiscal_prod_serie:' || v_emisor.kiosco_id::text || ':' || v_emisor.punto_venta::text || ':' || p_tipo_comprobante::text)
  );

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

    IF v_op_existing.id = p_operacion_id AND v_res_existing.solicitud_sha256 = lower(p_solicitud_sha256) THEN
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
  v_tiene_devolucion boolean;
  v_pago_integro_efectivo boolean;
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

  -- Devolucion comercial previa (excluyendo devoluciones originadas por una aplicacion formal de NC productiva)
  v_tiene_devolucion := EXISTS (
    SELECT 1
    FROM public.devoluciones_venta dv
    WHERE dv.venta_id = v_venta.id
      AND NOT EXISTS (
        SELECT 1
        FROM public.fiscal_nc_aplicaciones_produccion ap
        WHERE ap.devolucion_id = dv.id
      )
  );

  v_pago_integro_efectivo := EXISTS (
    SELECT 1 FROM public.pagos_venta pv WHERE pv.venta_id = v_venta.id
  ) AND NOT EXISTS (
    SELECT 1 FROM public.pagos_venta pv WHERE pv.venta_id = v_venta.id AND pv.medio_pago <> 'EFECTIVO'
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
          'confirmado_en', na.confirmado_en,
          'aplicada_comercialmente', (ap.solicitud_id IS NOT NULL),
          'aplicacion_comercial', CASE WHEN ap.solicitud_id IS NOT NULL THEN jsonb_build_object(
            'devolucion_id', ap.devolucion_id,
            'sesion_caja_id', ap.sesion_caja_id,
            'importe', to_char(round(ap.importe::numeric, 2), 'FM9999999990.00'),
            'reingresa_stock', coalesce((ap.resultado->>'reingresa_stock')::boolean, false),
            'egreso_caja_registrado', coalesce((ap.resultado->>'egreso_caja_registrado')::boolean, false),
            'aplicado_en', ap.aplicado_en
          ) ELSE NULL END
        )
        ORDER BY n.creado_en DESC
      ),
      '[]'::jsonb
    )
    INTO v_ncs
    FROM public.fiscal_nc_operaciones_produccion n
    JOIN public.fiscal_nc_reservas_produccion nr ON nr.solicitud_id = n.id
    LEFT JOIN public.fiscal_nc_autorizaciones_produccion na ON na.solicitud_id = n.id
    LEFT JOIN public.fiscal_nc_aplicaciones_produccion ap ON ap.solicitud_id = n.id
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
    'pago_integro_efectivo', v_pago_integro_efectivo,
    'incluye_recepcion_envases', v_incluye_envases,
    'tiene_devolucion_comercial', v_tiene_devolucion,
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

-- 3. Brecha B — Exclusión de devoluciones comerciales directas sobre ventas facturadas en Produccion
--    + extension segura de proteger_devolucion_venta_vigente para el worker privado service_role

CREATE OR REPLACE FUNCTION public.proteger_devolucion_venta_vigente()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_prod_actor_txt text;
  v_prod_actor_id uuid;
  v_prod_sol_txt text;
  v_prod_sol_id uuid;
BEGIN
  -- 1. Paso formal autorizado desde aplicar_comercial_nc_produccion (worker service_role)
  IF TG_OP = 'INSERT'
    AND coalesce(auth.role() = 'service_role', false)
    AND current_setting('app.fiscal_prod_nc_apply_authorized', true) = 'true'
  THEN
    v_prod_actor_txt := nullif(btrim(coalesce(current_setting('app.fiscal_prod_nc_apply_actor_auth_id', true), '')), '');
    v_prod_sol_txt := nullif(btrim(coalesce(current_setting('app.fiscal_prod_nc_apply_solicitud_id', true), '')), '');
    IF v_prod_actor_txt IS NOT NULL
      AND v_prod_sol_txt IS NOT NULL
      AND v_prod_actor_txt ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      AND v_prod_sol_txt ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    THEN
      v_prod_actor_id := v_prod_actor_txt::uuid;
      v_prod_sol_id := v_prod_sol_txt::uuid;
      IF EXISTS (
        SELECT 1
        FROM public.fiscal_nc_operaciones_produccion n
        JOIN public.fiscal_nc_autorizaciones_produccion na ON na.solicitud_id = n.id
        JOIN public.usuarios u ON u.id = NEW.usuario_id
        WHERE n.id = v_prod_sol_id
          AND n.venta_id = NEW.venta_id
          AND n.kiosco_id = NEW.kiosco_id
          AND u.auth_user_id = v_prod_actor_id
          AND u.activo = true
          AND NOT u.es_superadmin
          AND u.rol = 'DUEÑO'
          AND u.kiosco_id = NEW.kiosco_id
      ) THEN
        PERFORM 1
        FROM public.ventas
        WHERE id = NEW.venta_id
          AND kiosco_id = NEW.kiosco_id
          AND estado = 'COMPLETADA'
        FOR UPDATE;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'La venta no admite devoluciones.' USING ERRCODE = '22023';
        END IF;
        RETURN NEW;
      END IF;
    END IF;
    RAISE EXCEPTION 'FISCAL_PROD_NC_APLICACION_CONTEXTO_INVALIDO' USING ERRCODE = '42501';
  END IF;

  -- 2. Compatibilidad intacta si la tabla de aplicaciones de pilot-fiscal existe en el entorno
  IF TG_OP = 'INSERT' AND to_regclass('public.fiscal_nc_aplicaciones_homologacion') IS NOT NULL THEN
    IF EXISTS (
      SELECT 1
      FROM public.fiscal_nc_aplicaciones_homologacion a
      JOIN public.usuarios u ON u.id = a.usuario_id AND u.auth_user_id = a.actor_auth_id
      WHERE a.solicitud_id = NEW.id
        AND a.venta_id = NEW.venta_id
        AND a.kiosco_id = NEW.kiosco_id
        AND a.usuario_id = NEW.usuario_id
        AND a.importe = NEW.monto_total
        AND NEW.metodo_reintegro = 'EFECTIVO_CAJA'
        AND u.activo
        AND u.rol = 'DUEÑO'
        AND u.kiosco_id = a.kiosco_id
    ) THEN
      PERFORM 1 FROM public.ventas WHERE id = NEW.venta_id AND kiosco_id = NEW.kiosco_id AND estado = 'COMPLETADA' FOR UPDATE;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'La venta no admite devoluciones.' USING ERRCODE = '22023';
      END IF;
      RETURN NEW;
    END IF;
  END IF;

  -- 3. Flujo estandar de usuario autenticado (confirmar_devolucion_efectivo_piloto)
  IF (SELECT count(*) FROM public.usuarios WHERE auth_user_id = auth.uid() AND activo) <> 1
    OR NOT EXISTS (
      SELECT 1
      FROM public.usuarios
      WHERE auth_user_id = auth.uid()
        AND activo
        AND kiosco_id = NEW.kiosco_id
        AND rol IN ('DUEÑO', 'CAJERO')
    )
  THEN
    RAISE EXCEPTION 'Devolución no autorizada.' USING ERRCODE = '42501';
  END IF;

  IF TG_OP = 'UPDATE' AND (
    NEW.id IS DISTINCT FROM OLD.id
    OR NEW.venta_id IS DISTINCT FROM OLD.venta_id
    OR NEW.kiosco_id IS DISTINCT FROM OLD.kiosco_id
  ) THEN
    RAISE EXCEPTION 'La identidad de la devolución es inmutable.';
  END IF;

  PERFORM 1
  FROM public.ventas
  WHERE id = NEW.venta_id
    AND kiosco_id = NEW.kiosco_id
    AND estado = 'COMPLETADA'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'La venta no admite devoluciones.' USING ERRCODE = '22023';
  END IF;

  RETURN NEW;
END;
$$;

ALTER FUNCTION public.proteger_devolucion_venta_vigente() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.proteger_devolucion_venta_vigente() FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fiscal_prod_proteger_devolucion_comercial()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_ids uuid[];
  v_sol_txt text;
  v_sol_id uuid;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'La exclusión fiscal productiva requiere READ COMMITTED.' USING ERRCODE = '25001';
  END IF;

  v_ids := CASE TG_OP
    WHEN 'INSERT' THEN ARRAY[NEW.venta_id]
    WHEN 'DELETE' THEN ARRAY[OLD.venta_id]
    ELSE ARRAY[OLD.venta_id, NEW.venta_id]
  END;

  PERFORM 1 FROM public.ventas WHERE id = ANY(v_ids) ORDER BY id FOR UPDATE;

  IF EXISTS (
    SELECT 1
    FROM public.fiscal_operaciones_produccion f
    WHERE f.venta_id = ANY(v_ids)
  ) THEN
    IF TG_OP = 'INSERT'
      AND coalesce(auth.role() = 'service_role', false)
      AND current_setting('app.fiscal_prod_nc_apply_authorized', true) = 'true'
    THEN
      v_sol_txt := nullif(btrim(coalesce(current_setting('app.fiscal_prod_nc_apply_solicitud_id', true), '')), '');
      IF v_sol_txt IS NOT NULL
        AND v_sol_txt ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      THEN
        v_sol_id := v_sol_txt::uuid;
        IF EXISTS (
          SELECT 1
          FROM public.fiscal_nc_operaciones_produccion n
          JOIN public.fiscal_nc_autorizaciones_produccion na ON na.solicitud_id = n.id
          JOIN public.fiscal_nc_reservas_produccion nr ON nr.solicitud_id = n.id
          WHERE n.id = v_sol_id
            AND n.venta_id = NEW.venta_id
            AND n.kiosco_id = NEW.kiosco_id
            AND round((nr.cuerpo_canonico::jsonb#>>'{importes,total}')::numeric, 2) = round(NEW.monto_total::numeric, 2)
        ) THEN
          RETURN NEW;
        END IF;
      END IF;
    END IF;

    RAISE EXCEPTION 'FISCAL_PROD_DEVOLUCION_REQUIERE_NOTA_CREDITO' USING ERRCODE = '55000';
  END IF;

  -- Bloquear mutacion o borrado posterior de una devolucion vinculada a una aplicacion NC productiva
  IF TG_OP IN ('UPDATE', 'DELETE') AND EXISTS (
    SELECT 1
    FROM public.fiscal_nc_aplicaciones_produccion ap
    WHERE ap.devolucion_id = OLD.id
  ) THEN
    RAISE EXCEPTION 'FISCAL_PROD_DEVOLUCION_NC_INMUTABLE' USING ERRCODE = '55000';
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

ALTER FUNCTION public.fiscal_prod_proteger_devolucion_comercial() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.fiscal_prod_proteger_devolucion_comercial() FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS trg_fiscal_prod_proteger_devolucion ON public.devoluciones_venta;
CREATE TRIGGER trg_fiscal_prod_proteger_devolucion
  BEFORE INSERT OR UPDATE OR DELETE ON public.devoluciones_venta
  FOR EACH ROW EXECUTE FUNCTION public.fiscal_prod_proteger_devolucion_comercial();

-- Trigger espejo en fiscal_operaciones_produccion para blindar cualquier insercion futura si la venta ya fue devuelta
CREATE OR REPLACE FUNCTION public.fiscal_prod_proteger_reserva_sobre_devolucion()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'La exclusión fiscal productiva requiere READ COMMITTED.' USING ERRCODE = '25001';
  END IF;

  PERFORM 1 FROM public.ventas WHERE id = NEW.venta_id FOR UPDATE;

  IF EXISTS (
    SELECT 1
    FROM public.devoluciones_venta dv
    WHERE dv.venta_id = NEW.venta_id
  ) THEN
    RAISE EXCEPTION 'FISCAL_VENTA_CON_DEVOLUCION_COMERCIAL' USING ERRCODE = '22023';
  END IF;

  RETURN NEW;
END;
$$;

ALTER FUNCTION public.fiscal_prod_proteger_reserva_sobre_devolucion() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.fiscal_prod_proteger_reserva_sobre_devolucion() FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS trg_fiscal_prod_proteger_reserva_devuelta ON public.fiscal_operaciones_produccion;
CREATE TRIGGER trg_fiscal_prod_proteger_reserva_devuelta
  BEFORE INSERT ON public.fiscal_operaciones_produccion
  FOR EACH ROW EXECUTE FUNCTION public.fiscal_prod_proteger_reserva_sobre_devolucion();

-- 4. Brecha C — Aplicacion comercial atomica de Nota de Credito autorizada en Produccion

CREATE OR REPLACE FUNCTION public.aplicar_comercial_nc_produccion(
  p_actor_auth_id uuid,
  p_solicitud_id uuid,
  p_sesion_caja_id uuid DEFAULT NULL,
  p_reingresa_stock boolean DEFAULT true,
  p_motivo text DEFAULT 'OTRO',
  p_notas text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_nc_op public.fiscal_nc_operaciones_produccion%ROWTYPE;
  v_nc_res public.fiscal_nc_reservas_produccion%ROWTYPE;
  v_nc_aut public.fiscal_nc_autorizaciones_produccion%ROWTYPE;
  v_op_origen public.fiscal_operaciones_produccion%ROWTYPE;
  v_sol_origen public.fiscal_solicitudes_produccion%ROWTYPE;
  v_venta public.ventas%ROWTYPE;
  v_actor public.usuarios%ROWTYPE;
  v_caja public.sesiones_caja%ROWTYPE;
  v_aplic_existente public.fiscal_nc_aplicaciones_produccion%ROWTYPE;
  v_checkout public.checkout_manuales%ROWTYPE;
  v_tiene_checkout boolean := false;
  v_importe_nc numeric(12, 2);
  v_total_factura numeric(12, 2);
  v_es_nc_total boolean;
  v_pago_integro_efectivo boolean;
  v_metodo_reintegro text;
  v_motivo_limpio text;
  v_notas_limpias text;
  v_devolucion_id uuid;
  v_movimiento_caja_id uuid := NULL;
  v_fisicos jsonb := '[]'::jsonb;
  v_stocks jsonb := '[]'::jsonb;
  v_reposiciones jsonb := '[]'::jsonb;
  v_detalles_json jsonb := '[]'::jsonb;
  v_original jsonb;
  v_componente jsonb;
  v_prod_row record;
  v_mov_orig record;
  v_det_venta record;
  v_pendiente numeric(12, 3);
  v_disponible numeric(12, 3);
  v_usado_homolog numeric(12, 3);
  v_tomar numeric(12, 3);
  v_anterior_stock numeric(12, 3);
  v_nuevo_stock numeric(12, 3);
  v_costo numeric(12, 2);
  v_costo_confirmado numeric(12, 2);
  v_lote_antes numeric(12, 3);
  v_lote_despues numeric(12, 3);
  v_mov_nuevo_id uuid;
  v_resultado jsonb;
  v_filas integer;
BEGIN
  IF NOT coalesce(auth.role() = 'service_role', false) THEN
    RAISE EXCEPTION 'FISCAL_PROD_TRABAJADOR_PRIVADO_REQUERIDO' USING ERRCODE = '42501';
  END IF;

  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'FISCAL_PROD_NC_APLICACION_REQUIERE_READ_COMMITTED' USING ERRCODE = '25001';
  END IF;

  IF p_actor_auth_id IS NULL OR p_solicitud_id IS NULL THEN
    RAISE EXCEPTION 'FISCAL_PROD_NC_APLICACION_PARAMETROS_INVALIDOS' USING ERRCODE = '22023';
  END IF;

  v_motivo_limpio := coalesce(nullif(btrim(p_motivo), ''), 'OTRO');
  IF v_motivo_limpio NOT IN ('CAMBIO_PRODUCTO', 'FALLA_ROTURA', 'VENCIDO', 'ERROR_COBRO', 'OTRO') THEN
    RAISE EXCEPTION 'FISCAL_PROD_NC_MOTIVO_DEVOLUCION_INVALIDO' USING ERRCODE = '22023';
  END IF;

  v_notas_limpias := nullif(btrim(coalesce(p_notas, '')), '');
  IF v_notas_limpias IS NOT NULL AND length(v_notas_limpias) > 1000 THEN
    RAISE EXCEPTION 'FISCAL_PROD_NC_NOTAS_INVALIDAS' USING ERRCODE = '22023';
  END IF;

  -- Serializar por solicitud_id
  PERFORM pg_advisory_xact_lock(hashtext('fiscal_prod_nc_apply:' || p_solicitud_id::text));

  SELECT * INTO v_nc_op
  FROM public.fiscal_nc_operaciones_produccion
  WHERE id = p_solicitud_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'FISCAL_PROD_NC_NO_ENCONTRADA' USING ERRCODE = '42501';
  END IF;

  -- Solo el DUENO activo del comercio propietario puede aplicar comercialmente la NC
  v_actor := public.fiscal_prod_validar_actor_comercio(p_actor_auth_id, v_nc_op.kiosco_id, true);

  -- Idempotencia: si esta solicitud_id ya fue aplicada, devolver su resultado inmutable
  SELECT * INTO v_aplic_existente
  FROM public.fiscal_nc_aplicaciones_produccion
  WHERE solicitud_id = p_solicitud_id
  FOR SHARE;

  IF FOUND THEN
    IF p_sesion_caja_id IS NOT NULL AND v_aplic_existente.sesion_caja_id IS DISTINCT FROM p_sesion_caja_id THEN
      RAISE EXCEPTION 'FISCAL_PROD_NC_CAJA_APLICACION_DISTINTA' USING ERRCODE = '22023';
    END IF;
    RETURN v_aplic_existente.resultado || jsonb_build_object('idempotente', true);
  END IF;

  PERFORM public.exigir_comercio_operativo(v_nc_op.kiosco_id);

  SELECT * INTO v_nc_res
  FROM public.fiscal_nc_reservas_produccion
  WHERE solicitud_id = p_solicitud_id
  FOR UPDATE;

  SELECT * INTO v_nc_aut
  FROM public.fiscal_nc_autorizaciones_produccion
  WHERE solicitud_id = p_solicitud_id
  FOR SHARE;

  IF NOT FOUND
    OR v_nc_res.estado <> 'AUTORIZADA'
    OR v_nc_aut.cae IS NULL
    OR v_nc_aut.cae !~ '^[0-9]{14}$'
  THEN
    RAISE EXCEPTION 'FISCAL_PROD_NC_NO_AUTORIZADA_PARA_APLICAR' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_op_origen
  FROM public.fiscal_operaciones_produccion
  WHERE id = v_nc_op.operacion_origen_id
  FOR SHARE;

  SELECT * INTO v_sol_origen
  FROM public.fiscal_solicitudes_produccion
  WHERE operacion_id = v_nc_op.operacion_origen_id
  FOR SHARE;

  IF NOT FOUND OR v_op_origen.venta_id IS DISTINCT FROM v_nc_op.venta_id THEN
    RAISE EXCEPTION 'FISCAL_PROD_NC_FACTURA_ORIGEN_INVALIDA' USING ERRCODE = '22023';
  END IF;

  -- Orden de lock identico al circuito comercial: checkout_manuales (si existe) -> ventas -> sesiones_caja -> productos/lotes
  SELECT * INTO v_checkout
  FROM public.checkout_manuales
  WHERE venta_id = v_nc_op.venta_id
    AND kiosco_id = v_nc_op.kiosco_id
  FOR UPDATE;
  v_tiene_checkout := FOUND AND v_checkout.resultado IS NOT NULL;

  SELECT * INTO v_venta
  FROM public.ventas
  WHERE id = v_nc_op.venta_id
    AND kiosco_id = v_nc_op.kiosco_id
  FOR UPDATE;

  IF NOT FOUND OR v_venta.estado IS DISTINCT FROM 'COMPLETADA' THEN
    RAISE EXCEPTION 'FISCAL_PROD_NC_VENTA_NO_DISPONIBLE' USING ERRCODE = '22023';
  END IF;

  -- Re-verificar tras tomar el lock de venta que no exista otra aplicacion o devolucion conflictiva
  SELECT * INTO v_aplic_existente
  FROM public.fiscal_nc_aplicaciones_produccion
  WHERE solicitud_id = p_solicitud_id
  FOR SHARE;
  IF FOUND THEN
    RETURN v_aplic_existente.resultado || jsonb_build_object('idempotente', true);
  END IF;

  v_importe_nc := round((v_nc_res.cuerpo_canonico::jsonb#>>'{importes,total}')::numeric, 2);
  v_total_factura := round((v_sol_origen.cuerpo#>>'{importes,total}')::numeric, 2);

  IF v_importe_nc <= 0 OR v_importe_nc > v_total_factura THEN
    RAISE EXCEPTION 'FISCAL_PROD_NC_IMPORTE_APLICACION_INVALIDO' USING ERRCODE = '22023';
  END IF;

  v_es_nc_total := (v_importe_nc = v_total_factura);
  IF coalesce(p_reingresa_stock, false) AND NOT v_es_nc_total THEN
    RAISE EXCEPTION 'FISCAL_PROD_NC_PARCIAL_NO_ADMITE_REINGRESO_AUTOMATICO' USING ERRCODE = '22023';
  END IF;

  -- Impedir que la suma de devoluciones aplicadas supere el total de la venta
  IF (
    SELECT coalesce(sum(dv.monto_total), 0)
    FROM public.devoluciones_venta dv
    WHERE dv.venta_id = v_venta.id
  ) + v_importe_nc > round(v_venta.total::numeric, 2) THEN
    RAISE EXCEPTION 'FISCAL_PROD_NC_SALDO_COMERCIAL_EXCEDIDO' USING ERRCODE = '22023';
  END IF;

  -- Exigir sesion de caja ABIERTA del comercio (requerida por FK de fiscal_nc_aplicaciones_produccion
  -- y necesaria para registrar el egreso cuando el pago original fue en EFECTIVO)
  IF p_sesion_caja_id IS NOT NULL THEN
    SELECT * INTO v_caja
    FROM public.sesiones_caja
    WHERE id = p_sesion_caja_id
      AND kiosco_id = v_nc_op.kiosco_id
      AND estado = 'ABIERTA'
      AND fecha_cierre IS NULL
    FOR UPDATE;
  ELSE
    SELECT * INTO v_caja
    FROM public.sesiones_caja
    WHERE kiosco_id = v_nc_op.kiosco_id
      AND estado = 'ABIERTA'
      AND fecha_cierre IS NULL
    ORDER BY (usuario_id = v_actor.id) DESC, fecha_apertura DESC
    LIMIT 1
    FOR UPDATE;
  END IF;

  IF NOT FOUND OR v_caja.id IS NULL THEN
    RAISE EXCEPTION 'FISCAL_PROD_NC_REQUIERE_CAJA_ABIERTA' USING ERRCODE = '22023';
  END IF;

  v_pago_integro_efectivo := EXISTS (
    SELECT 1 FROM public.pagos_venta pv WHERE pv.venta_id = v_venta.id
  ) AND NOT EXISTS (
    SELECT 1 FROM public.pagos_venta pv WHERE pv.venta_id = v_venta.id AND pv.medio_pago <> 'EFECTIVO'
  );

  v_metodo_reintegro := CASE WHEN v_pago_integro_efectivo THEN 'EFECTIVO_CAJA' ELSE 'OTRO' END;

  -- Reposicion atomica de stock y lotes si p_reingresa_stock = true (solo NC total)
  IF coalesce(p_reingresa_stock, false) THEN
    IF v_tiene_checkout AND jsonb_typeof(v_checkout.solicitud->'detalles') = 'array' THEN
      FOR v_original IN SELECT value FROM jsonb_array_elements(v_checkout.solicitud->'detalles') LOOP
        IF coalesce((v_original->>'es_devolucion_envase')::boolean, false) THEN
          RAISE EXCEPTION 'FISCAL_ENVASES_REQUIERE_CRITERIO_CONFIRMADO' USING ERRCODE = '22023';
        END IF;
        IF jsonb_typeof(v_original->'articulo_libre') = 'object' THEN
          CONTINUE;
        END IF;
        FOR v_componente IN
          SELECT value
          FROM jsonb_array_elements(
            CASE
              WHEN jsonb_typeof(v_original->'componentes') = 'array' AND jsonb_array_length(v_original->'componentes') > 0
                THEN v_original->'componentes'
              ELSE jsonb_build_array(jsonb_build_object('producto_id', v_original->>'producto_id', 'cantidad', 1))
            END
          )
        LOOP
          v_fisicos := v_fisicos || jsonb_build_array(
            jsonb_build_object(
              'producto_id', v_componente->>'producto_id',
              'cantidad', (v_original->>'cantidad')::numeric * (v_componente->>'cantidad')::numeric
            )
          );
        END LOOP;
      END LOOP;
    ELSE
      FOR v_det_venta IN
        SELECT d.producto_id, d.cantidad
        FROM public.detalles_venta d
        WHERE d.venta_id = v_venta.id
        ORDER BY d.id
      LOOP
        IF v_det_venta.producto_id IS NOT NULL THEN
          v_fisicos := v_fisicos || jsonb_build_array(
            jsonb_build_object('producto_id', v_det_venta.producto_id, 'cantidad', v_det_venta.cantidad)
          );
        END IF;
      END LOOP;
    END IF;

    FOR v_prod_row IN
      SELECT (e->>'producto_id')::uuid AS producto_id, sum((e->>'cantidad')::numeric) AS cantidad
      FROM jsonb_array_elements(v_fisicos) e
      WHERE nullif(e->>'producto_id', '') IS NOT NULL
      GROUP BY 1
      ORDER BY 1
    LOOP
      SELECT stock_actual INTO v_anterior_stock
      FROM public.productos
      WHERE id = v_prod_row.producto_id
        AND kiosco_id = v_nc_op.kiosco_id
      FOR UPDATE;

      IF NOT FOUND OR v_anterior_stock IS NULL OR v_anterior_stock::text IN ('NaN', 'Infinity', '-Infinity') THEN
        RAISE EXCEPTION 'FISCAL_PROD_NC_PRODUCTO_NO_DISPONIBLE' USING ERRCODE = '22023';
      END IF;

      v_pendiente := v_prod_row.cantidad;

      FOR v_mov_orig IN
        SELECT *
        FROM public.movimientos_stock
        WHERE producto_id = v_prod_row.producto_id
          AND kiosco_id = v_nc_op.kiosco_id
          AND tipo = 'EGRESO'
          AND motivo = 'VENTA'
          AND notas = 'Checkout manual ' || v_venta.id::text
        ORDER BY lote_producto_id NULLS LAST, id
      LOOP
        v_usado_homolog := 0;
        IF to_regclass('public.fiscal_nc_reposiciones_homologacion') IS NOT NULL THEN
          EXECUTE 'SELECT coalesce(sum(cantidad), 0) FROM public.fiscal_nc_reposiciones_homologacion WHERE movimiento_original_id = $1'
            INTO v_usado_homolog
            USING v_mov_orig.id;
        END IF;

        SELECT v_mov_orig.cantidad
          - coalesce((SELECT sum(cantidad) FROM public.devolucion_reposiciones_atomicas WHERE movimiento_original_id = v_mov_orig.id), 0)
          - coalesce((SELECT sum(cantidad) FROM public.fiscal_nc_reposiciones_produccion WHERE movimiento_original_id = v_mov_orig.id), 0)
          - coalesce(v_usado_homolog, 0)
        INTO v_disponible;

        IF v_disponible < 0 THEN
          RAISE EXCEPTION 'FISCAL_PROD_NC_REPOSICION_HISTORICA_INCONSISTENTE' USING ERRCODE = '22023';
        END IF;

        v_tomar := least(v_pendiente, v_disponible);
        IF v_tomar <= 0 THEN
          CONTINUE;
        END IF;

        SELECT precio_costo INTO v_costo
        FROM public.movimiento_stock_costos
        WHERE movimiento_id = v_mov_orig.id
          AND kiosco_id = v_nc_op.kiosco_id;

        IF NOT FOUND OR v_costo IS NULL OR v_costo::text IN ('NaN', 'Infinity', '-Infinity') THEN
          SELECT pc.precio_costo INTO v_costo
          FROM public.producto_costos pc
          WHERE pc.producto_id = v_prod_row.producto_id
            AND pc.kiosco_id = v_nc_op.kiosco_id;
          v_costo := coalesce(v_costo, 0);
        END IF;

        IF v_mov_orig.lote_producto_id IS NOT NULL THEN
          SELECT cantidad_actual INTO v_lote_antes
          FROM public.lotes_producto
          WHERE id = v_mov_orig.lote_producto_id
            AND producto_id = v_prod_row.producto_id
            AND kiosco_id = v_nc_op.kiosco_id
          FOR UPDATE;

          IF NOT FOUND OR v_lote_antes IS NULL OR v_lote_antes::text IN ('NaN', 'Infinity', '-Infinity') THEN
            RAISE EXCEPTION 'FISCAL_PROD_NC_LOTE_NO_DISPONIBLE' USING ERRCODE = '22023';
          END IF;

          UPDATE public.lotes_producto
          SET cantidad_actual = cantidad_actual + v_tomar,
              activo = CASE WHEN cantidad_actual = 0 THEN true ELSE activo END
          WHERE id = v_mov_orig.lote_producto_id
          RETURNING cantidad_actual INTO v_lote_despues;

          IF NOT FOUND OR v_lote_despues IS DISTINCT FROM (v_lote_antes + v_tomar) THEN
            RAISE EXCEPTION 'FISCAL_PROD_NC_LOTE_NO_CONFIRMADO' USING ERRCODE = '22023';
          END IF;
        END IF;

        INSERT INTO public.movimientos_stock (
          kiosco_id, producto_id, tipo, cantidad, motivo, notas, usuario_id, lote_producto_id
        ) VALUES (
          v_nc_op.kiosco_id,
          v_prod_row.producto_id,
          'INGRESO',
          v_tomar,
          'DEVOLUCION',
          'Aplicación NC ARCA ' || p_solicitud_id::text,
          v_actor.id,
          v_mov_orig.lote_producto_id
        )
        RETURNING id INTO v_mov_nuevo_id;

        UPDATE public.movimiento_stock_costos
        SET precio_costo = v_costo
        WHERE movimiento_id = v_mov_nuevo_id
          AND kiosco_id = v_nc_op.kiosco_id
        RETURNING precio_costo INTO v_costo_confirmado;

        v_reposiciones := v_reposiciones || jsonb_build_array(
          jsonb_build_object(
            'movimiento_original_id', v_mov_orig.id,
            'movimiento_nuevo_id', v_mov_nuevo_id,
            'cantidad', v_tomar,
            'costo_unitario', coalesce(v_costo_confirmado, v_costo)
          )
        );

        v_pendiente := v_pendiente - v_tomar;
        EXIT WHEN v_pendiente = 0;
      END LOOP;

      -- Si la venta proviene de una carga sin movimientos "Checkout manual <id>", registrar ingreso directo sin lote
      IF v_pendiente > 0 THEN
        IF jsonb_array_length(v_reposiciones) > 0 THEN
          RAISE EXCEPTION 'FISCAL_PROD_NC_SALIDAS_STOCK_INCOMPLETAS' USING ERRCODE = '22023';
        END IF;

        INSERT INTO public.movimientos_stock (
          kiosco_id, producto_id, tipo, cantidad, motivo, notas, usuario_id, lote_producto_id
        ) VALUES (
          v_nc_op.kiosco_id,
          v_prod_row.producto_id,
          'INGRESO',
          v_pendiente,
          'DEVOLUCION',
          'Aplicación NC ARCA ' || p_solicitud_id::text,
          v_actor.id,
          NULL
        )
        RETURNING id INTO v_mov_nuevo_id;

        v_pendiente := 0;
      END IF;

      UPDATE public.productos
      SET stock_actual = stock_actual + v_prod_row.cantidad,
          fecha_actualizacion = now()
      WHERE id = v_prod_row.producto_id
        AND kiosco_id = v_nc_op.kiosco_id
      RETURNING stock_actual INTO v_nuevo_stock;

      IF NOT FOUND OR v_nuevo_stock IS DISTINCT FROM (v_anterior_stock + v_prod_row.cantidad) THEN
        RAISE EXCEPTION 'FISCAL_PROD_NC_STOCK_NO_CONFIRMADO' USING ERRCODE = '22023';
      END IF;

      v_stocks := v_stocks || jsonb_build_array(
        jsonb_build_object(
          'producto_id', v_prod_row.producto_id,
          'cantidad_repuesta', v_prod_row.cantidad,
          'stock_actual', v_nuevo_stock
        )
      );
    END LOOP;
  END IF;

  -- Activar marcador interno estrictamente local a esta transaccion (is_local = true)
  v_devolucion_id := p_solicitud_id;
  PERFORM set_config('app.fiscal_prod_nc_apply_authorized', 'true', true);
  PERFORM set_config('app.fiscal_prod_nc_apply_actor_auth_id', p_actor_auth_id::text, true);
  PERFORM set_config('app.fiscal_prod_nc_apply_solicitud_id', p_solicitud_id::text, true);

  INSERT INTO public.devoluciones_venta (
    id, venta_id, kiosco_id, usuario_id, metodo_reintegro, motivo, monto_total, notas
  ) VALUES (
    v_devolucion_id,
    v_venta.id,
    v_nc_op.kiosco_id,
    v_actor.id,
    v_metodo_reintegro,
    v_motivo_limpio,
    v_importe_nc,
    coalesce(v_notas_limpias, 'Aplicación NC ARCA #' || v_nc_res.numero::text || ' (CAE ' || v_nc_aut.cae || ')')
  );
  GET DIAGNOSTICS v_filas = ROW_COUNT;
  IF v_filas <> 1 THEN
    RAISE EXCEPTION 'FISCAL_PROD_NC_DEVOLUCION_NO_CONFIRMADA';
  END IF;

  -- Limpiar de inmediato el marcador transaccional tras cruzar el trigger de devoluciones_venta
  PERFORM set_config('app.fiscal_prod_nc_apply_authorized', 'false', true);

  -- Insertar detalles_devolucion cuando la NC cubre el total de la venta
  IF v_es_nc_total THEN
    FOR v_det_venta IN
      SELECT d.id, d.producto_id, d.cantidad, d.precio_unitario, d.subtotal
      FROM public.detalles_venta d
      WHERE d.venta_id = v_venta.id
        AND NOT coalesce(d.es_devolucion_envase, false)
      ORDER BY d.id
    LOOP
      INSERT INTO public.detalles_devolucion (
        devolucion_id, detalle_venta_id, producto_id, cantidad, precio_unitario, subtotal, reingresa_stock
      ) VALUES (
        v_devolucion_id,
        v_det_venta.id,
        v_det_venta.producto_id,
        v_det_venta.cantidad,
        v_det_venta.precio_unitario,
        v_det_venta.subtotal,
        coalesce(p_reingresa_stock, false)
      );
      v_detalles_json := v_detalles_json || jsonb_build_array(
        jsonb_build_object(
          'detalle_id', v_det_venta.id,
          'producto_id', v_det_venta.producto_id,
          'cantidad', v_det_venta.cantidad,
          'importe', v_det_venta.subtotal,
          'reingresa_stock', coalesce(p_reingresa_stock, false)
        )
      );
    END LOOP;
  END IF;

  -- Registrar egreso en movimientos_caja cuando la venta original fue en efectivo
  IF v_pago_integro_efectivo THEN
    v_movimiento_caja_id := p_solicitud_id;
    INSERT INTO public.movimientos_caja (
      id, kiosco_id, sesion_caja_id, usuario_id, tipo, motivo, monto, descripcion
    ) VALUES (
      v_movimiento_caja_id,
      v_nc_op.kiosco_id,
      v_caja.id,
      v_actor.id,
      'EGRESO',
      'DEVOLUCION_VENTA',
      v_importe_nc,
      'NC ARCA #' || lpad(v_nc_res.punto_venta::text, 5, '0') || '-' || lpad(v_nc_res.numero::text, 8, '0')
    );
    GET DIAGNOSTICS v_filas = ROW_COUNT;
    IF v_filas <> 1 THEN
      RAISE EXCEPTION 'FISCAL_PROD_NC_CAJA_NO_CONFIRMADA';
    END IF;
  END IF;

  v_resultado := jsonb_build_object(
    'version', 1,
    'estado', 'APLICACION_NC_REGISTRADA',
    'solicitud_id', p_solicitud_id,
    'operacion_origen_id', v_nc_op.operacion_origen_id,
    'devolucion_id', v_devolucion_id,
    'movimiento_caja_id', v_movimiento_caja_id,
    'kiosco_id', v_nc_op.kiosco_id,
    'venta_id', v_venta.id,
    'sesion_caja_id', v_caja.id,
    'importe', to_char(v_importe_nc, 'FM9999999990.00'),
    'metodo_reintegro', v_metodo_reintegro,
    'egreso_caja_registrado', v_pago_integro_efectivo,
    'reingresa_stock', coalesce(p_reingresa_stock, false),
    'detalles', v_detalles_json,
    'stock', v_stocks,
    'idempotente', false
  );

  INSERT INTO public.fiscal_nc_aplicaciones_produccion (
    solicitud_id, devolucion_id, kiosco_id, venta_id, sesion_caja_id, importe, resultado
  ) VALUES (
    p_solicitud_id, v_devolucion_id, v_nc_op.kiosco_id, v_venta.id, v_caja.id, v_importe_nc, v_resultado
  );

  FOR v_original IN SELECT value FROM jsonb_array_elements(v_reposiciones) LOOP
    INSERT INTO public.fiscal_nc_reposiciones_produccion (
      solicitud_id, movimiento_original_id, movimiento_nuevo_id, cantidad, costo_unitario
    ) VALUES (
      p_solicitud_id,
      (v_original->>'movimiento_original_id')::uuid,
      (v_original->>'movimiento_nuevo_id')::uuid,
      (v_original->>'cantidad')::numeric,
      (v_original->>'costo_unitario')::numeric
    );
  END LOOP;

  INSERT INTO public.auditoria_operaciones (
    kiosco_id, usuario_id, actor_auth_id, actor_rol, accion, entidad, entidad_id, motivo, detalles
  ) VALUES (
    v_nc_op.kiosco_id,
    v_actor.id,
    p_actor_auth_id,
    v_actor.rol,
    'APLICAR_NC_FISCAL_PRODUCCION',
    'fiscal_nc_aplicaciones_produccion',
    p_solicitud_id,
    'Aplicación comercial de Nota de Crédito ARCA en Producción',
    jsonb_build_object(
      'venta_id', v_venta.id,
      'devolucion_id', v_devolucion_id,
      'sesion_caja_id', v_caja.id,
      'importe', to_char(v_importe_nc, 'FM9999999990.00'),
      'reingresa_stock', coalesce(p_reingresa_stock, false),
      'egreso_caja_registrado', v_pago_integro_efectivo
    )
  );

  RETURN v_resultado;
END;
$$;

-- 5. Gestion SuperAdmin y lectura Dueno de piloto_operaciones_capacidades
--    (preservando REVOKE ALL directo de tabla y columnas para anon, authenticated y service_role)

CREATE OR REPLACE FUNCTION public.leer_capacidades_piloto_dueno()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor public.usuarios%ROWTYPE;
  v_cap public.piloto_operaciones_capacidades%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR NOT coalesce(auth.role() = 'authenticated', false) THEN
    RAISE EXCEPTION 'Autenticación requerida' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_actor
  FROM public.usuarios
  WHERE auth_user_id = auth.uid()
    AND activo = true
  LIMIT 1;

  IF NOT FOUND OR v_actor.es_superadmin OR v_actor.kiosco_id IS NULL OR v_actor.rol <> 'DUEÑO' THEN
    RAISE EXCEPTION 'Solo el Dueño activo puede consultar las capacidades operativas del comercio' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_cap
  FROM public.piloto_operaciones_capacidades
  WHERE kiosco_id = v_actor.kiosco_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'kiosco_id', v_actor.kiosco_id,
      'envases', false,
      'devoluciones_efectivo', false,
      'updated_at', NULL
    );
  END IF;

  RETURN jsonb_build_object(
    'kiosco_id', v_cap.kiosco_id,
    'envases', coalesce(v_cap.envases, false),
    'devoluciones_efectivo', coalesce(v_cap.devoluciones_efectivo, false),
    'updated_at', v_cap.actualizado_en
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.listar_capacidades_piloto_admin()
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
          'rubro', k.rubro,
          'estado_comercial', public.estado_comercial_efectivo(k.id),
          'envases', coalesce(c.envases, false),
          'devoluciones_efectivo', coalesce(c.devoluciones_efectivo, false),
          'envases_visual_activo', CASE
            WHEN k.capacidades_operativas ? 'envases'
              AND jsonb_typeof(k.capacidades_operativas->'envases') = 'boolean'
              THEN (k.capacidades_operativas->>'envases')::boolean
            ELSE (coalesce(k.rubro, 'KIOSCO') = 'KIOSCO')
          END,
          'updated_at', c.actualizado_en
        )
        ORDER BY lower(k.nombre), k.id
      )
      FROM public.kioscos k
      LEFT JOIN public.piloto_operaciones_capacidades c ON c.kiosco_id = k.id
    ),
    '[]'::jsonb
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.gestionar_capacidad_piloto_admin(
  p_kiosco_id uuid,
  p_envases boolean,
  p_devoluciones_efectivo boolean,
  p_motivo text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor public.usuarios%ROWTYPE;
  v_kiosco public.kioscos%ROWTYPE;
  v_prev public.piloto_operaciones_capacidades%ROWTYPE;
  v_prev_found boolean := false;
  v_row public.piloto_operaciones_capacidades%ROWTYPE;
  v_motivo text;
  v_op_id uuid;
  v_anterior jsonb;
  v_nuevo jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT coalesce(auth.role() = 'authenticated', false) THEN
    RAISE EXCEPTION 'Autenticación requerida' USING ERRCODE = '42501';
  END IF;

  v_actor := public.comercial_actor(true);

  IF p_kiosco_id IS NULL OR p_envases IS NULL OR p_devoluciones_efectivo IS NULL THEN
    RAISE EXCEPTION 'CAPACIDAD_PILOTO_PARAMETROS_INVALIDOS' USING ERRCODE = '22023';
  END IF;

  v_motivo := btrim(coalesce(p_motivo, ''));
  IF length(v_motivo) < 5 OR length(v_motivo) > 500 THEN
    RAISE EXCEPTION 'CAPACIDAD_PILOTO_MOTIVO_REQUERIDO' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_kiosco
  FROM public.kioscos
  WHERE id = p_kiosco_id
  FOR SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'CAPACIDAD_PILOTO_COMERCIO_NO_ENCONTRADO' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('piloto_cap_admin:' || p_kiosco_id::text));

  SELECT * INTO v_prev
  FROM public.piloto_operaciones_capacidades
  WHERE kiosco_id = p_kiosco_id
  FOR UPDATE;
  v_prev_found := FOUND;

  v_anterior := CASE WHEN v_prev_found THEN jsonb_build_object(
    'envases', v_prev.envases,
    'devoluciones_efectivo', v_prev.devoluciones_efectivo,
    'updated_at', v_prev.actualizado_en
  ) ELSE jsonb_build_object(
    'envases', false,
    'devoluciones_efectivo', false,
    'updated_at', NULL
  ) END;

  INSERT INTO public.piloto_operaciones_capacidades (
    kiosco_id, envases, devoluciones_efectivo, actualizado_en
  ) VALUES (
    p_kiosco_id, p_envases, p_devoluciones_efectivo, now()
  )
  ON CONFLICT (kiosco_id) DO UPDATE SET
    envases = EXCLUDED.envases,
    devoluciones_efectivo = EXCLUDED.devoluciones_efectivo,
    actualizado_en = now()
  RETURNING * INTO v_row;

  v_nuevo := jsonb_build_object(
    'kiosco_id', v_row.kiosco_id,
    'nombre_kiosco', v_kiosco.nombre,
    'envases', v_row.envases,
    'devoluciones_efectivo', v_row.devoluciones_efectivo,
    'motivo', v_motivo,
    'updated_at', v_row.actualizado_en
  );

  v_op_id := gen_random_uuid();
  INSERT INTO public.operaciones_comerciales (
    id, actor_usuario_id, kiosco_id, tipo, solicitud, resultado
  ) VALUES (
    v_op_id,
    v_actor.id,
    p_kiosco_id,
    'ACTUALIZACION_MODULOS_PRODUCCION',
    jsonb_build_object(
      'kiosco_id', p_kiosco_id,
      'envases', p_envases,
      'devoluciones_efectivo', p_devoluciones_efectivo,
      'motivo', v_motivo
    ),
    v_nuevo
  );

  INSERT INTO public.auditoria_comercial_admin (
    operacion_id, actor_usuario_id, kiosco_id, tipo, estado_anterior, estado_nuevo, datos
  ) VALUES (
    v_op_id,
    v_actor.id,
    p_kiosco_id,
    'ACTUALIZACION_MODULOS_PRODUCCION',
    v_anterior,
    v_nuevo,
    v_nuevo
  );

  RETURN v_nuevo;
END;
$$;

-- 6. Verificacion fail-closed de privilegios de tablas y funciones (SAFE_RPC)
DO $$
DECLARE
  r text;
  fn text;
  worker_sigs text[] := ARRAY[
    'public.cargar_contexto_emision_produccion(uuid,uuid)',
    'public.preparar_y_reservar_factura_produccion(uuid,uuid,uuid,integer,integer,integer,jsonb,text,text)',
    'public.aplicar_comercial_nc_produccion(uuid,uuid,uuid,boolean,text,text)'
  ];
  auth_sigs text[] := ARRAY[
    'public.consultar_estado_fiscal_venta_produccion(uuid)',
    'public.leer_capacidades_piloto_dueno()',
    'public.listar_capacidades_piloto_admin()',
    'public.gestionar_capacidad_piloto_admin(uuid,boolean,boolean,text)'
  ];
BEGIN
  FOREACH fn IN ARRAY worker_sigs LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO postgres', fn);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role', fn);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fn);
  END LOOP;

  FOREACH fn IN ARRAY auth_sigs LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO postgres', fn);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role', fn);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', fn);
  END LOOP;

  -- Confirmar que piloto_operaciones_capacidades sigue 100% revocada para roles API
  REVOKE ALL ON public.piloto_operaciones_capacidades FROM PUBLIC, anon, authenticated, service_role;
  REVOKE SELECT (kiosco_id, envases, devoluciones_efectivo, actualizado_en),
    INSERT (kiosco_id, envases, devoluciones_efectivo, actualizado_en),
    UPDATE (kiosco_id, envases, devoluciones_efectivo, actualizado_en),
    REFERENCES (kiosco_id, envases, devoluciones_efectivo, actualizado_en)
    ON public.piloto_operaciones_capacidades FROM PUBLIC, anon, authenticated, service_role;

  FOREACH r IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF has_table_privilege(r, 'public.piloto_operaciones_capacidades', 'SELECT,INSERT,UPDATE,DELETE')
      OR has_any_column_privilege(r, 'public.piloto_operaciones_capacidades', 'SELECT,INSERT,UPDATE')
    THEN
      RAISE EXCEPTION 'FISCAL_PROD_006_CAPACIDADES_TABLA_EXPUESTA:%', r;
    END IF;
    IF has_table_privilege(r, 'public.fiscal_nc_reposiciones_produccion', 'SELECT,INSERT,UPDATE,DELETE') THEN
      RAISE EXCEPTION 'FISCAL_PROD_006_REPOSICIONES_NC_EXPUESTA:%', r;
    END IF;
  END LOOP;
END;
$$;

NOTIFY pgrst, 'reload schema';
COMMIT;
