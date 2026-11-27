// @vitest-environment node
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { PGlite } from '@electric-sql/pglite'
import { expect, it } from 'vitest'
const { planProductionInstall, planProductionUpgrade, verifyProductionFullSqlChain } = await import(pathToFileURL(path.resolve('scripts/plan-commercial-production-install.mjs')).href) as {
  planProductionInstall: (input: Record<string, unknown>) => string
  planProductionUpgrade: (input: Record<string, unknown>) => string
  verifyProductionFullSqlChain: () => { order: number; block: string; path: string; sha256: string }[]
}
const input = { projectRef: 'lllkjnqpltnwvxzphncr', adminEmail: 'admin@example.test', monthlyPrice: 30000, coverageMonths: 1, trialPrice: 0, trialDays: 30 }
it('rejects the wrong destination and unapproved commercial coverage before output', () => {
  expect(() => planProductionInstall({ ...input, projectRef: 'acoyfwwmhaeruciyedri' })).toThrow(/Production/)
  expect(() => planProductionInstall({ ...input, monthlyPrice: 0 })).toThrow(/authorized/)
  expect(() => planProductionInstall({ ...input, coverageMonths: 12 })).toThrow(/authorized/)
  expect(() => planProductionInstall({ ...input, trialDays: 365 })).toThrow(/authorized/)
  expect(() => planProductionUpgrade({ projectRef: 'acoyfwwmhaeruciyedri', adminEmail: 'admin@example.test' })).toThrow(/Production/)
  expect(() => planProductionUpgrade({ projectRef: 'lllkjnqpltnwvxzphncr', adminEmail: '' })).toThrow(/identity/)
})
it('requires the existing administrator identity and escapes SQL literals', () => {
  expect(() => planProductionInstall({ ...input, adminEmail: '' })).toThrow(/identity/)
  const sql = planProductionInstall({ ...input, adminEmail: "admin'quoted@example.test" })
  expect(sql).toContain("'admin''quoted@example.test'")
  const upgradeSql = planProductionUpgrade({ projectRef: 'lllkjnqpltnwvxzphncr', adminEmail: "admin'quoted@example.test" })
  expect(upgradeSql).toContain("'admin''quoted@example.test'")
})
it('verifies SHA-256 of all 56 SQL files and appends pilot-operations/envases/returns in canonical order when enabled', () => {
  const chain = verifyProductionFullSqlChain()
  expect(chain).toHaveLength(56)
  for (const item of chain) {
    const actual = createHash('sha256').update(readFileSync(item.path)).digest('hex')
    expect(actual, `SHA-256 mismatch for ${item.path}`).toBe(item.sha256)
  }
  const sql = planProductionInstall({ ...input, includePilotOperations: true })
  const idx = (m: string) => sql.indexOf(m)
  expect(idx('supabase/bootstrap/pilot-operations/001_capabilities.sql')).toBeGreaterThan(-1)
  expect(idx('supabase_fase_devolucion_preparacion_privada.sql'))
    .toBeLessThan(idx('supabase/bootstrap/returns/001_atomic_cash_return.sql'))
  expect(idx('supabase/bootstrap/returns/002_owner_envases_return.sql'))
    .toBeLessThan(idx('supabase/bootstrap/envases/003_pending_totals.sql'))
  expect(idx('supabase/bootstrap/envases/003_pending_totals.sql'))
    .toBeLessThan(idx('supabase/bootstrap/returns/003_whole_unit_quantities.sql'))
})

it('executes planProductionUpgrade cleanly over an existing 50-table commercial database preserving subscriptions', async () => {
  const db = new PGlite()
  try {
    await db.exec(`
      CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
      CREATE SCHEMA auth;
      CREATE TABLE auth.users(id uuid PRIMARY KEY, email text, email_confirmed_at timestamptz, raw_app_meta_data jsonb);
      CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
      CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.role',true),'') $$;
    `)
    for (const rel of [
      '001_domain.sql',
      '002_identity_helpers.sql',
      ...readdirSync('supabase/bootstrap/steps').sort().map(n => `steps/${n}`),
      '900_final_security.sql',
    ]) {
      await db.exec(readFileSync(`supabase/bootstrap/${rel}`, 'utf8'))
    }
    await db.exec(`
      INSERT INTO auth.users(id, email, email_confirmed_at) VALUES
        ('dd000000-0000-4000-8000-000000000001', 'admin@example.test', now()),
        ('dd000000-0000-4000-8000-000000000002', 'owner@example.test', now());
      INSERT INTO public.kioscos(id, nombre, estado_suscripcion) VALUES
        ('dd000000-0000-4000-8000-000000000010', 'Comercio Productivo', 'ACTIVO');
      INSERT INTO public.usuarios(id, auth_user_id, kiosco_id, nombre, email, rol, activo, es_superadmin) VALUES
        ('dd000000-0000-4000-8000-000000000021', 'dd000000-0000-4000-8000-000000000001', NULL, 'Admin Prod', 'admin@example.test', 'VISOR', true, true),
        ('dd000000-0000-4000-8000-000000000022', 'dd000000-0000-4000-8000-000000000002', 'dd000000-0000-4000-8000-000000000010', 'Dueño Prod', 'owner@example.test', 'DUEÑO', true, false);
    `)

    // Step 1: Initial commercial install (produces the 50-table Production state without pilot-operations)
    await db.exec(planProductionInstall(input))
    const beforeSub = (await db.query<{ id: string; fecha_vencimiento: string }>(
      "SELECT id, fecha_vencimiento::text FROM public.suscripciones WHERE kiosco_id='dd000000-0000-4000-8000-000000000010'",
    )).rows
    expect(beforeSub).toHaveLength(1)

    // Step 2: Incremental Production upgrade enabling updated commercial RPCs + default-closed pilot-operations/envases/returns
    const upgradeSql = planProductionUpgrade({
      projectRef: 'lllkjnqpltnwvxzphncr',
      adminEmail: 'admin@example.test',
      includePilotOperations: true,
    })
    await db.exec(upgradeSql)

    // Re-running incremental upgrade a second time must also be 100% idempotent
    await db.exec(upgradeSql)

    const afterSub = (await db.query<{ id: string; fecha_vencimiento: string }>(
      "SELECT id, fecha_vencimiento::text FROM public.suscripciones WHERE kiosco_id='dd000000-0000-4000-8000-000000000010'",
    )).rows
    expect(afterSub).toEqual(beforeSub)

    const checks = (await db.query<{
      cfg_rpc: boolean
      emp_rpc: boolean
      aud_rpc: boolean
      tkt_rpc: boolean
      env_rpc: boolean
      dev_rpc: boolean
      upgrade_audits: number
      caps_closed: boolean
    }>(`
      SELECT
        to_regprocedure('public.actualizar_configuracion_kiosco_dueno(uuid,jsonb)') IS NOT NULL AS cfg_rpc,
        to_regprocedure('public.cambiar_estado_empleado_comercio(uuid,uuid,boolean)') IS NOT NULL AS emp_rpc,
        to_regprocedure('public.consultar_auditoria_comercial(integer)') IS NOT NULL AS aud_rpc,
        to_regprocedure('public.gestionar_ticket_soporte_admin(uuid,uuid,text,text,boolean)') IS NOT NULL AS tkt_rpc,
        to_regprocedure('public.operar_envases_atomico(jsonb)') IS NOT NULL AS env_rpc,
        to_regprocedure('public.confirmar_devolucion_efectivo_piloto(jsonb)') IS NOT NULL AS dev_rpc,
        (SELECT count(*)::int FROM public.auditoria_comercial_admin WHERE tipo='ACTUALIZACION_MODULOS_PRODUCCION') AS upgrade_audits,
        NOT EXISTS (SELECT 1 FROM public.piloto_operaciones_capacidades WHERE envases OR devoluciones_efectivo) AS caps_closed
    `)).rows[0]

    expect(checks).toEqual({
      cfg_rpc: true,
      emp_rpc: true,
      aud_rpc: true,
      tkt_rpc: true,
      env_rpc: true,
      dev_rpc: true,
      upgrade_audits: 2,
      caps_closed: true,
    })
  } finally {
    await db.close()
  }
}, 120_000)
