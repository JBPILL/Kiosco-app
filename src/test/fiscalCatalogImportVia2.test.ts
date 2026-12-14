// @vitest-environment node
import { describe, expect, it } from 'vitest'
import {
  buildOperatorCatalogPackage,
  generateOperatorCatalogImportSql,
  verifyOperatorCatalogPackage,
} from '../../scripts/fiscal/import-catalog-operator.mjs'
import type { Via2CatalogEnvironment, Via2CatalogInput } from '../../scripts/fiscal/import-catalog-operator.mjs'

const NOW_MS = Date.parse('2026-12-05T21:00:00.000Z')

function sampleInput(entorno: Via2CatalogEnvironment = 'PRODUCCION'): Via2CatalogInput {
  return {
    entorno,
    projectRef: entorno === 'PRODUCCION' ? 'lllkjnqpltnwvxzphncr' : 'acoyfwwmhaeruciyedri',
    revision: 1,
    operadorIdentidad: 'operador-fiscal@kioskopos.local',
    consultadoEn: '2026-12-05T20:00:00.000Z',
    venceEn: '2027-01-05T20:00:00.000Z',
    condiciones: [
      { id: 1, descripcion: 'IVA Responsable Inscripto', comprobantes: [1, 3, 11, 13] },
      { id: 5, descripcion: 'Consumidor Final', comprobantes: [6, 8, 11, 13] },
    ],
    alicuotas: [
      { id: 3, descripcion: '0%' },
      { id: 5, descripcion: '21%' },
    ],
  }
}

describe('Vía 2 — Importación controlada por operador de catálogos ARCA (sin AWS)', () => {
  it.each<Via2CatalogEnvironment>(['HOMOLOGACION', 'PRODUCCION'])(
    'construye, verifica SHA-256 y genera SQL idempotente cerrado por defecto para %s',
    (env) => {
      const pkg = buildOperatorCatalogPackage(sampleInput(env))
      expect(pkg.importPath).toBe('VIA_2_OPERATOR_AUDITED')
      expect(pkg.habilitadoPorDefecto).toBe(false)
      expect(pkg.requiereAwsAtestacion).toBe(false)
      expect(pkg.fuenteSha256).toMatch(/^[0-9a-f]{64}$/)
      expect(pkg.packageSha256).toMatch(/^[0-9a-f]{64}$/)

      const verified = verifyOperatorCatalogPackage(pkg, env, NOW_MS)
      expect(verified.fuenteSha256).toBe(pkg.fuenteSha256)

      const sql = generateOperatorCatalogImportSql(pkg, env, { nowMs: NOW_MS })
      expect(sql).toContain('BEGIN;')
      expect(sql).toContain('COMMIT;')
      expect(sql).toContain(pkg.fuenteSha256)
      if (env === 'PRODUCCION') {
        expect(sql).toContain('public.importar_parametros_fiscales_produccion')
      } else {
        expect(sql).toContain('public.fiscal_parametros_homologacion')
        expect(sql).toContain('false')
      }
    },
  )

  it('rechaza paquetes alterados (tamper SHA-256), vacíos, vencidos o de entorno cruzado', () => {
    const prodPkg = buildOperatorCatalogPackage(sampleInput('PRODUCCION'))

    // Alteración de datos sin recalcular SHA-256
    const tampered = {
      ...prodPkg,
      condiciones: [{ id: 5, descripcion: 'Alterado', comprobantes: [11] }],
    }
    expect(() => verifyOperatorCatalogPackage(tampered, 'PRODUCCION', NOW_MS)).toThrow('CATALOG_SHA256_MISMATCH')

    // Alteración de operador sin recalcular packageSha256
    expect(() =>
      verifyOperatorCatalogPackage({ ...prodPkg, operadorIdentidad: 'otro@local' }, 'PRODUCCION', NOW_MS),
    ).toThrow('CATALOG_SHA256_MISMATCH')

    // Cruce de entorno (paquete PRODUCCION verificado como HOMOLOGACION)
    expect(() => verifyOperatorCatalogPackage(prodPkg, 'HOMOLOGACION', NOW_MS)).toThrow('CATALOG_ENVIRONMENT_CROSS_MISMATCH')

    // Cruce de projectRef al construir
    expect(() =>
      buildOperatorCatalogPackage({ ...sampleInput('PRODUCCION'), projectRef: 'acoyfwwmhaeruciyedri' }),
    ).toThrow('CATALOG_PROJECT_REF_MISMATCH')

    // Catálogo vencido
    expect(() =>
      verifyOperatorCatalogPackage(prodPkg, 'PRODUCCION', Date.parse('2027-02-01T00:00:00.000Z')),
    ).toThrow('CATALOG_EXPIRED')

    // Catálogo vacío o IDs duplicados
    expect(() =>
      buildOperatorCatalogPackage({ ...sampleInput('PRODUCCION'), condiciones: [] }),
    ).toThrow('CATALOG_CONDICIONES_INVALID')
    expect(() =>
      buildOperatorCatalogPackage({ ...sampleInput('PRODUCCION'), alicuotas: [] }),
    ).toThrow('CATALOG_ALICUOTAS_INVALID')
    expect(() =>
      buildOperatorCatalogPackage({
        ...sampleInput('PRODUCCION'),
        alicuotas: [
          { id: 5, descripcion: '21%' },
          { id: 5, descripcion: 'Duplicada' },
        ],
      }),
    ).toThrow('CATALOG_ALICUOTAS_ID_INVALID')
  })
})
