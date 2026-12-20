// @vitest-environment node
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { verifyFiscalProductionManifest } from '../../supabase/fiscal-production/verify-manifest.mjs'

describe('Paquete SQL Fiscal Productivo (supabase/fiscal-production/)', () => {
  it('verifica el manifiesto SHA-256 de los 6 scripts aditivos (001..006) y preserva intacta la cadena de 56 scripts', () => {
    const { manifest, files } = verifyFiscalProductionManifest()
    expect(manifest.environment).toBe('PRODUCCION')
    expect(manifest.projectRef).toBe('lllkjnqpltnwvxzphncr')
    expect(manifest.custodyModel).toBe('DELEGATED_SAAS_CERTIFICATE_WSFE')
    expect(files).toHaveLength(6)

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
    ]) {
      expect(profileRpcsSql).toContain(token)
    }

    // 005: RPCs de ciclo completo de emisión, conciliación, NC y consultas UI
    const emissionRpcsSql = files[4].sql
    for (const token of [
      'cargar_contexto_emision_produccion',
      'preparar_y_reservar_factura_produccion',
      'registrar_intencion_envio_factura_produccion',
      'registrar_conciliacion_factura_produccion',
      'preparar_y_reservar_nc_produccion',
      'registrar_intencion_envio_nc_produccion',
      'registrar_conciliacion_nc_produccion',
      'consultar_estado_fiscal_venta_produccion',
      'listar_historial_fiscal_comercio_produccion',
      'FISCAL_ENVASES_REQUIERE_CRITERIO_CONFIRMADO',
      'FISCAL_PROD_REQUIERE_CONCILIACION_PREVIA',
    ]) {
      expect(emissionRpcsSql).toContain(token)
    }

    // 006: Convivencia con devoluciones (Brechas A/B/C) + capacidades piloto
    const returnsAndCapSql = files[5].sql
    for (const token of [
      'FISCAL_VENTA_CON_DEVOLUCION_COMERCIAL',
      'FISCAL_PROD_DEVOLUCION_REQUIERE_NOTA_CREDITO',
      'aplicar_comercial_nc_produccion',
      'leer_capacidades_piloto_dueno',
      'listar_capacidades_piloto_admin',
      'gestionar_capacidad_piloto_admin',
      'app.fiscal_prod_nc_apply_authorized',
    ]) {
      expect(returnsAndCapSql).toContain(token)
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
