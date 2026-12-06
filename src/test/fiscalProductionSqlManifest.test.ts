// @vitest-environment node
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { verifyFiscalProductionManifest } from '../../supabase/fiscal-production/verify-manifest.mjs'

describe('Paquete SQL Fiscal Productivo (supabase/fiscal-production/)', () => {
  it('verifica el manifiesto SHA-256 de los 4 scripts aditivos (001..004) y preserva intacta la cadena de 56 scripts', () => {
    const { manifest, files } = verifyFiscalProductionManifest()
    expect(manifest.environment).toBe('PRODUCCION')
    expect(manifest.projectRef).toBe('lllkjnqpltnwvxzphncr')
    expect(manifest.custodyModel).toBe('DELEGATED_SAAS_CERTIFICATE_WSFE')
    expect(files).toHaveLength(4)

    const schemaSql = files[0].sql
    for (const col of [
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
      'habilitado',
    ]) {
      expect(schemaSql).toContain(col)
    }
    expect(schemaSql).toContain("CHECK (entorno = 'PRODUCCION')")
    expect(schemaSql).toContain('ENABLE ROW LEVEL SECURITY')
    expect(schemaSql).toContain('FORCE ROW LEVEL SECURITY')

    // 004: RPCs de gestión de ficha fiscal multi-tenant con RBAC SAFE_RPC
    const profileRpcsSql = files[3].sql
    for (const token of [
      'fiscal_validar_cuit_mod11',
      'leer_ficha_fiscal_produccion_dueno',
      'guardar_ficha_fiscal_produccion_dueno',
      'listar_fichas_fiscales_produccion_admin',
      'gestionar_ficha_fiscal_produccion_admin',
      'SET search_path = public, pg_temp',
      'FISCAL_PROD_HABILITACION_SIN_CERTIFICADO',
      'FISCAL_PROD_CAMPO_BLOQUEADO_HABILITADO',
      'GESTION_FICHA_FISCAL_PRODUCCION',
      'GRANT EXECUTE ON FUNCTION %s TO authenticated',
    ]) {
      expect(profileRpcsSql).toContain(token)
    }

    // Cadena canónica comercial de 56 scripts intacta
    const chainOut = execFileSync(
      process.execPath,
      ['scripts/plan-commercial-production-install.mjs', '--upgrade-existing', '--verify-chain'],
      { encoding: 'utf8' },
    )
    expect(chainOut).toContain('Production SQL chain verified (56 files).')

    // supabase/config.toml registra arca-produccion con verify_jwt = true
    const configToml = readFileSync('supabase/config.toml', 'utf8')
    expect(configToml).toMatch(/\[functions\.arca-produccion\]\s+verify_jwt = true/)
  })
})
