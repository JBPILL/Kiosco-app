#!/usr/bin/env node
/** Offline plan only: reviewed F6 Production baseline, no Auth creation or payments. */
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadAndVerifyFullSqlChain, sha256Hex, stripOuterTransaction } from './sql-chain-manifest.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const digest = sha256Hex

export function verifyProductionFullSqlChain() {
  return loadAndVerifyFullSqlChain(root).fullChain
}

export function planProductionInstall(input) {
  if (!input || input.projectRef !== 'lllkjnqpltnwvxzphncr') throw new Error('Only the reviewed F6 Production ref is supported.')
  if (input.monthlyPrice !== 30000 || input.coverageMonths !== 1 || input.trialPrice !== 0 || input.trialDays !== 30)
    throw new Error('Commercial coverage differs from the authorized monthly/trial offer.')
  if (typeof input.adminEmail !== 'string' || input.adminEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.adminEmail))
    throw new Error('Existing confirmed SuperAdmin identity required.')
  const { manifest, postCommercialChain } = loadAndVerifyFullSqlChain(root)
  const module = readFileSync(path.join(root, 'supabase_fase_comercial_suscripciones.sql'))
  if (digest(module) !== manifest.optionalModules.commercial.incrementalSha256) throw new Error('Commercial module checksum mismatch.')
  const optionalPilotBodies = input.includePilotOperations === true
    ? postCommercialChain.map(entry => `-- Canonical source (${entry.order}/56): ${entry.path}\n${stripOuterTransaction(entry.bytes.toString('utf8'))}`)
    : []
  const email = `'${input.adminEmail.trim().toLowerCase().replaceAll("'", "''")}'`
  return `-- OFFLINE PLAN. Explicit CLI target: lllkjnqpltnwvxzphncr. No baseline reinstall.
BEGIN;
SET LOCAL lock_timeout='10s';
LOCK TABLE public.kioscos,public.usuarios IN ACCESS EXCLUSIVE MODE;
DO $preflight$
BEGIN
  IF current_user<>'postgres' THEN RAISE EXCEPTION 'postgres operator required'; END IF;
  IF (SELECT count(*) FROM pg_tables WHERE schemaname='public')<>43
    OR to_regclass('public.suscripciones') IS NOT NULL
    OR to_regclass('public.operaciones_comerciales') IS NOT NULL
    OR to_regprocedure('public.guardar_producto_transaccional(uuid,uuid,jsonb)') IS NULL
    OR (SELECT count(*) FROM public.kioscos)<>1
    OR (SELECT count(*) FROM public.usuarios WHERE es_superadmin AND activo AND kiosco_id IS NULL)<>1
    OR (SELECT count(*) FROM public.usuarios p JOIN auth.users a ON a.id=p.auth_user_id
      WHERE p.es_superadmin AND p.activo AND p.kiosco_id IS NULL AND lower(a.email)=${email} AND a.email_confirmed_at IS NOT NULL)<>1
  THEN RAISE EXCEPTION 'Reviewed Production prerequisites differ; no installation applied'; END IF;
END $preflight$;
${stripOuterTransaction(module.toString('utf8'))}
${optionalPilotBodies.join('\n')}
DO $coverage$
DECLARE aid uuid; actor uuid; kid uuid; paid uuid:=gen_random_uuid(); trial uuid:=gen_random_uuid();
  sid uuid:=gen_random_uuid(); op uuid:=gen_random_uuid(); ack jsonb;
  coverage date:=(public.comercial_hoy()+interval '1 month')::date;
BEGIN
  SELECT p.id,p.auth_user_id INTO STRICT actor,aid FROM public.usuarios p JOIN auth.users a ON a.id=p.auth_user_id
    WHERE p.es_superadmin AND p.activo AND p.kiosco_id IS NULL AND lower(a.email)=${email};
  SELECT id INTO STRICT kid FROM public.kioscos;
  PERFORM set_config('request.jwt.claim.sub',aid::text,true);
  ack:=public.actualizar_plan(gen_random_uuid(),paid,'Plan mensual',30000,3,true,'Cobertura mensual; regularización manual');
  ack:=public.actualizar_plan(gen_random_uuid(),trial,'Prueba inicial gratuita',0,3,true,'Primer período de prueba de 30 días para nuevos clientes; luego seleccionar Plan mensual y registrar renovación autorizada');
  INSERT INTO public.suscripciones(id,kiosco_id,plan_id,fecha_inicio,fecha_vencimiento,estado)
    SELECT sid,id,paid,public.comercial_hoy(),coverage,
      CASE WHEN estado_suscripcion='SUSPENDIDO' THEN 'SUSPENDIDA' ELSE 'ACTIVA' END FROM public.kioscos WHERE id=kid;
  ack:=jsonb_build_object('success',true,'suscripcion_id',sid,'fecha_vencimiento',coverage,'precio_mensual',30000,'pago_acreditado',false);
  INSERT INTO public.operaciones_comerciales(id,actor_usuario_id,kiosco_id,tipo,solicitud,resultado)
    VALUES(op,actor,kid,'INICIALIZACION_COMERCIAL',jsonb_build_object('meses',1,'precio_mensual',30000,'trial_dias',30,'trial_precio',0),ack);
  INSERT INTO public.auditoria_comercial_admin(operacion_id,actor_usuario_id,kiosco_id,tipo,estado_nuevo)
    VALUES(op,actor,kid,'INICIALIZACION_COMERCIAL',ack);
END $coverage$;
NOTIFY pgrst,'reload schema';
COMMIT;
`
}

export function planProductionUpgrade(input) {
  if (!input || input.projectRef !== 'lllkjnqpltnwvxzphncr') throw new Error('Only the reviewed F6 Production ref is supported.')
  if (typeof input.adminEmail !== 'string' || input.adminEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.adminEmail))
    throw new Error('Existing confirmed SuperAdmin identity required.')
  const { manifest, fullChain, postCommercialChain } = loadAndVerifyFullSqlChain(root)
  const module = readFileSync(path.join(root, 'supabase_fase_comercial_suscripciones.sql'))
  const commercialSha = digest(module)
  if (commercialSha !== manifest.optionalModules.commercial.incrementalSha256) throw new Error('Commercial module checksum mismatch.')
  const commercialBodies = fullChain.slice(43, 46).map(
    entry => `-- Canonical source (${entry.order}/56): ${entry.path}\n${stripOuterTransaction(entry.bytes.toString('utf8'))}`
  )
  const includePilot = input.includePilotOperations === true
  const optionalPilotBodies = includePilot
    ? postCommercialChain.map(entry => `-- Canonical source (${entry.order}/56): ${entry.path}\n${stripOuterTransaction(entry.bytes.toString('utf8'))}`)
    : []
  const email = `'${input.adminEmail.trim().toLowerCase().replaceAll("'", "''")}'`
  return `-- OFFLINE INCREMENTAL UPGRADE PLAN. Explicit CLI target: lllkjnqpltnwvxzphncr. Preserves existing commercial coverage.
BEGIN;
SET LOCAL lock_timeout='15s';
LOCK TABLE public.kioscos,public.usuarios IN ACCESS EXCLUSIVE MODE;
DO $preflight_upgrade$
BEGIN
  IF current_user<>'postgres' THEN RAISE EXCEPTION 'postgres operator required'; END IF;
  IF to_regclass('public.suscripciones') IS NULL
    OR to_regclass('public.operaciones_comerciales') IS NULL
    OR to_regclass('public.auditoria_comercial_admin') IS NULL
    OR to_regprocedure('public.guardar_producto_transaccional(uuid,uuid,jsonb)') IS NULL
  THEN RAISE EXCEPTION 'Existing commercial Production schema required; use initial install plan for 43-table baseline'; END IF;
  IF (SELECT count(*) FROM public.usuarios p JOIN auth.users a ON a.id=p.auth_user_id
    WHERE p.es_superadmin AND p.activo AND p.kiosco_id IS NULL AND lower(a.email)=${email} AND a.email_confirmed_at IS NOT NULL)<>1
  THEN RAISE EXCEPTION 'Confirmed SuperAdmin identity mismatch; no upgrade applied'; END IF;
  IF EXISTS (
    SELECT 1 FROM public.kioscos k
    WHERE k.estado_suscripcion='ACTIVO'
      AND NOT EXISTS (SELECT 1 FROM public.suscripciones s WHERE s.kiosco_id=k.id AND s.estado<>'CANCELADA')
  ) THEN RAISE EXCEPTION 'Active commerce without subscription detected; reconcile coverage before upgrade'; END IF;
END $preflight_upgrade$;
${commercialBodies.join('\n')}
${optionalPilotBodies.join('\n')}
DO $audit_upgrade$
DECLARE actor uuid; op uuid:=gen_random_uuid(); ack jsonb;
BEGIN
  SELECT p.id INTO STRICT actor FROM public.usuarios p JOIN auth.users a ON a.id=p.auth_user_id
    WHERE p.es_superadmin AND p.activo AND p.kiosco_id IS NULL AND lower(a.email)=${email};
  ack:=jsonb_build_object(
    'success',true,
    'commercial_sha256','${commercialSha}',
    'include_pilot_operations',${includePilot ? 'true' : 'false'},
    'pilot_capabilities_default_closed',true
  );
  INSERT INTO public.operaciones_comerciales(id,actor_usuario_id,kiosco_id,tipo,solicitud,resultado)
    VALUES(op,actor,NULL,'ACTUALIZACION_MODULOS_PRODUCCION',jsonb_build_object('include_pilot_operations',${includePilot ? 'true' : 'false'}),ack);
  INSERT INTO public.auditoria_comercial_admin(operacion_id,actor_usuario_id,kiosco_id,tipo,estado_nuevo,datos)
    VALUES(op,actor,NULL,'ACTUALIZACION_MODULOS_PRODUCCION',ack,ack);
END $audit_upgrade$;
NOTIFY pgrst,'reload schema';
COMMIT;
`
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.includes('--verify-chain')) {
      const chain = verifyProductionFullSqlChain()
      process.stdout.write(`Production SQL chain verified (${chain.length} files).\n`)
    } else if (process.argv[2] === '--upgrade-existing') {
      const [, , , inputPath, outputPath] = process.argv
      if (!inputPath || !outputPath) throw new Error('Usage: node scripts/plan-commercial-production-install.mjs --upgrade-existing INPUT.json OUTPUT.sql (offline only)')
      const sql = planProductionUpgrade(JSON.parse(readFileSync(inputPath, 'utf8')))
      writeFileSync(outputPath, sql, { flag: 'wx' })
      process.stdout.write(`Offline Production incremental upgrade plan generated; sha256=${digest(sql)}. No connection or SQL execution.\n`)
    } else {
      const [inputPath, outputPath] = process.argv.slice(2)
      if (!inputPath || !outputPath) throw new Error('Usage: node scripts/plan-commercial-production-install.mjs [--upgrade-existing] INPUT.json OUTPUT.sql (offline only) | --verify-chain')
      const sql = planProductionInstall(JSON.parse(readFileSync(inputPath, 'utf8')))
      writeFileSync(outputPath, sql, { flag: 'wx' })
      process.stdout.write(`Offline Production plan generated; sha256=${digest(sql)}. No connection or SQL execution.\n`)
    }
  } catch (error) { process.stderr.write(`${error instanceof Error ? error.message : 'Plan generation failed'}\n`); process.exitCode = 1 }
}
