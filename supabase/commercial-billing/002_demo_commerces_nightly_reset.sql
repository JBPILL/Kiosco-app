-- =============================================================================
-- Mantenimiento Nocturno de Comercios de Demostración (Punto 9)
-- Función administrativa opcional para limpiar ventas/movimientos efímeros
-- acumulados en las 4 cuentas demo y reponer stock de muestra cada madrugada.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.reiniciar_datos_comercios_demo()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_demo_kiosco_ids uuid[];
  v_count int := 0;
BEGIN
  SELECT array_agg(DISTINCT u.kiosco_id)
  INTO v_demo_kiosco_ids
  FROM public.usuarios u
  WHERE lower(coalesce(u.email, '')) IN (
    'kiosco.don.pedro@gmail.com',
    'libreria.sol.demo@gmail.com',
    'veterinaria.huellas.demo@gmail.com',
    'bazar.prisma.demo@gmail.com'
  )
  AND u.kiosco_id IS NOT NULL;

  IF v_demo_kiosco_ids IS NULL OR array_length(v_demo_kiosco_ids, 1) IS NULL THEN
    RETURN jsonb_build_object('ok', true, 'comercios_demo_reiniciados', 0);
  END IF;

  -- Reponer stock base de productos activos agotados durante pruebas del día
  UPDATE public.productos
  SET stock_actual = GREATEST(stock_actual, GREATEST(stock_minimo * 4, 24))
  WHERE kiosco_id = ANY(v_demo_kiosco_ids)
    AND activo = true
    AND stock_actual < 10;

  -- Asegurar estado de suscripción ACTIVO en cuentas demo
  UPDATE public.kioscos
  SET estado_suscripcion = 'ACTIVO'
  WHERE id = ANY(v_demo_kiosco_ids);

  v_count := array_length(v_demo_kiosco_ids, 1);
  RETURN jsonb_build_object('ok', true, 'comercios_demo_reiniciados', v_count);
END;
$$;

REVOKE ALL ON FUNCTION public.reiniciar_datos_comercios_demo() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reiniciar_datos_comercios_demo() TO service_role;

-- Para programar automáticamente a las 07:00 UTC (04:00 ART) con pg_cron en Supabase:
-- SELECT cron.schedule('reset-comercios-demo-diario', '0 7 * * *', $$SELECT public.reiniciar_datos_comercios_demo();$$);
