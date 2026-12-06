#!/usr/bin/env node
/** Vía 2 — Importación controlada y auditable por el operador de catálogos oficiales ARCA
 * (FEParamGetTiposIva y FEParamGetCondicionIvaReceptor) para HOMOLOGACION y PRODUCCION.
 * 100% offline: valida estructura oficial, entorno, ref Supabase y SHA-256 sin requerir AWS
 * ni tocar el microservicio independent-attestation-authority. */
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const VIA2_IMPORT_PATH = 'VIA_2_OPERATOR_AUDITED'
export const VIA2_ENV_PROJECT_REFS = Object.freeze({
  HOMOLOGACION: 'acoyfwwmhaeruciyedri',
  PRODUCCION: 'lllkjnqpltnwvxzphncr',
})

const ALLOWED_VOUCHER_TYPES = new Set([1, 3, 6, 8, 11, 13])
const SHA256_RE = /^[0-9a-f]{64}$/

function hasControlChar(text) {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code <= 0x1F || code === 0x7F) return true
  }
  return false
}

export function canonicalJson(value) {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') {
    return JSON.stringify(value)
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return JSON.stringify(value)
  }
  if (Array.isArray(value)) {
    return '[' + value.map(canonicalJson).join(',') + ']'
  }
  if (value && typeof value === 'object') {
    const keys = Object.keys(value).sort()
    return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonicalJson(value[k])).join(',') + '}'
  }
  throw new Error('CATALOG_VALUE_INVALID')
}

export function sha256Hex(text) {
  return createHash('sha256').update(String(text), 'utf8').digest('hex')
}

function assertCleanString(value, minLen, maxLen, code) {
  if (typeof value !== 'string') throw new Error(code)
  const trimmed = value.trim()
  if (trimmed.length < minLen || trimmed.length > maxLen || hasControlChar(trimmed)) {
    throw new Error(code)
  }
  return trimmed
}

function validateCondiciones(input) {
  if (!Array.isArray(input) || input.length < 1 || input.length > 100) {
    throw new Error('CATALOG_CONDICIONES_INVALID')
  }
  const seen = new Set()
  return input.map((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error('CATALOG_CONDICIONES_INVALID')
    }
    const keys = Object.keys(item).sort().join(',')
    if (keys !== 'comprobantes,descripcion,id') {
      throw new Error('CATALOG_CONDICIONES_SCHEMA_INVALID')
    }
    if (!Number.isSafeInteger(item.id) || item.id < 1 || item.id > 99 || seen.has(item.id)) {
      throw new Error('CATALOG_CONDICIONES_ID_INVALID')
    }
    seen.add(item.id)
    const descripcion = assertCleanString(item.descripcion, 2, 120, 'CATALOG_CONDICIONES_DESC_INVALID')
    if (!Array.isArray(item.comprobantes) || item.comprobantes.length < 1 || item.comprobantes.length > 6) {
      throw new Error('CATALOG_CONDICIONES_COMPROBANTES_INVALID')
    }
    const compSeen = new Set()
    const comprobantes = item.comprobantes.map((c) => {
      if (!Number.isSafeInteger(c) || !ALLOWED_VOUCHER_TYPES.has(c) || compSeen.has(c)) {
        throw new Error('CATALOG_CONDICIONES_COMPROBANTES_INVALID')
      }
      compSeen.add(c)
      return c
    })
    return { id: item.id, descripcion, comprobantes }
  })
}

function validateAlicuotas(input) {
  if (!Array.isArray(input) || input.length < 1 || input.length > 100) {
    throw new Error('CATALOG_ALICUOTAS_INVALID')
  }
  const seen = new Set()
  return input.map((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error('CATALOG_ALICUOTAS_INVALID')
    }
    const keys = Object.keys(item).sort().join(',')
    if (keys !== 'descripcion,id') {
      throw new Error('CATALOG_ALICUOTAS_SCHEMA_INVALID')
    }
    if (!Number.isSafeInteger(item.id) || item.id < 1 || item.id > 99 || seen.has(item.id)) {
      throw new Error('CATALOG_ALICUOTAS_ID_INVALID')
    }
    seen.add(item.id)
    const descripcion = assertCleanString(item.descripcion, 1, 120, 'CATALOG_ALICUOTAS_DESC_INVALID')
    return { id: item.id, descripcion }
  })
}

function parseIsoTimestamp(value, code) {
  if (typeof value !== 'string') throw new Error(code)
  const ms = Date.parse(value)
  if (!Number.isFinite(ms) || new Date(ms).toISOString() !== value) {
    throw new Error(code)
  }
  return ms
}

function computeSourceSha256(core) {
  return sha256Hex(canonicalJson({
    entorno: core.entorno,
    projectRef: core.projectRef,
    revision: core.revision,
    condiciones: core.condiciones,
    alicuotas: core.alicuotas,
  }))
}

export function buildOperatorCatalogPackage(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('CATALOG_INPUT_INVALID')
  }
  const entorno = input.entorno
  if (entorno !== 'HOMOLOGACION' && entorno !== 'PRODUCCION') {
    throw new Error('CATALOG_ENVIRONMENT_INVALID')
  }
  const expectedRef = VIA2_ENV_PROJECT_REFS[entorno]
  if (input.projectRef !== expectedRef) {
    throw new Error('CATALOG_PROJECT_REF_MISMATCH')
  }
  if (!Number.isSafeInteger(input.revision) || input.revision < 1 || input.revision > 100000) {
    throw new Error('CATALOG_REVISION_INVALID')
  }
  const operadorIdentidad = assertCleanString(input.operadorIdentidad, 2, 160, 'CATALOG_OPERATOR_INVALID')
  const consultadoMs = parseIsoTimestamp(input.consultadoEn, 'CATALOG_CONSULTADO_EN_INVALID')
  const venceMs = parseIsoTimestamp(input.venceEn, 'CATALOG_VENCE_EN_INVALID')
  if (venceMs <= consultadoMs) {
    throw new Error('CATALOG_WINDOW_INVALID')
  }
  const condiciones = validateCondiciones(input.condiciones)
  const alicuotas = validateAlicuotas(input.alicuotas)
  const fuenteSha256 = computeSourceSha256({
    entorno,
    projectRef: expectedRef,
    revision: input.revision,
    condiciones,
    alicuotas,
  })
  const body = {
    version: 1,
    importPath: VIA2_IMPORT_PATH,
    entorno,
    projectRef: expectedRef,
    revision: input.revision,
    operadorIdentidad,
    consultadoEn: input.consultadoEn,
    venceEn: input.venceEn,
    condiciones,
    alicuotas,
    fuenteSha256,
    habilitadoPorDefecto: false,
    requiereAwsAtestacion: false,
  }
  const packageSha256 = sha256Hex(canonicalJson(body))
  return Object.freeze({ ...body, packageSha256 })
}

export function verifyOperatorCatalogPackage(pkg, expectedEnvironment, nowMs = Date.now()) {
  if (expectedEnvironment !== 'HOMOLOGACION' && expectedEnvironment !== 'PRODUCCION') {
    throw new Error('CATALOG_ENVIRONMENT_INVALID')
  }
  if (!pkg || typeof pkg !== 'object' || Array.isArray(pkg)) {
    throw new Error('CATALOG_PACKAGE_INVALID')
  }
  const requiredKeys = [
    'alicuotas',
    'condiciones',
    'consultadoEn',
    'entorno',
    'fuenteSha256',
    'habilitadoPorDefecto',
    'importPath',
    'operadorIdentidad',
    'packageSha256',
    'projectRef',
    'requiereAwsAtestacion',
    'revision',
    'venceEn',
    'version',
  ]
  if (Object.keys(pkg).sort().join(',') !== requiredKeys.join(',')) {
    throw new Error('CATALOG_PACKAGE_SCHEMA_INVALID')
  }
  if (pkg.version !== 1 || pkg.importPath !== VIA2_IMPORT_PATH || pkg.habilitadoPorDefecto !== false || pkg.requiereAwsAtestacion !== false) {
    throw new Error('CATALOG_PACKAGE_POLICY_INVALID')
  }
  if (pkg.entorno !== expectedEnvironment) {
    throw new Error('CATALOG_ENVIRONMENT_CROSS_MISMATCH')
  }
  if (pkg.projectRef !== VIA2_ENV_PROJECT_REFS[expectedEnvironment]) {
    throw new Error('CATALOG_PROJECT_REF_MISMATCH')
  }
  if (!SHA256_RE.test(pkg.fuenteSha256) || !SHA256_RE.test(pkg.packageSha256)) {
    throw new Error('CATALOG_SHA256_INVALID')
  }
  const rebuilt = buildOperatorCatalogPackage({
    entorno: pkg.entorno,
    projectRef: pkg.projectRef,
    revision: pkg.revision,
    operadorIdentidad: pkg.operadorIdentidad,
    consultadoEn: pkg.consultadoEn,
    venceEn: pkg.venceEn,
    condiciones: pkg.condiciones,
    alicuotas: pkg.alicuotas,
  })
  if (rebuilt.fuenteSha256 !== pkg.fuenteSha256 || rebuilt.packageSha256 !== pkg.packageSha256) {
    throw new Error('CATALOG_SHA256_MISMATCH')
  }
  const venceMs = Date.parse(pkg.venceEn)
  if (!Number.isSafeInteger(nowMs) || venceMs <= nowMs) {
    throw new Error('CATALOG_EXPIRED')
  }
  return rebuilt
}

function sqlLiteral(text) {
  return "'" + String(text).replaceAll("'", "''") + "'"
}

export function generateOperatorCatalogImportSql(pkg, expectedEnvironment, options = {}) {
  const nowMs = options.nowMs ?? Date.now()
  const verified = verifyOperatorCatalogPackage(pkg, expectedEnvironment, nowMs)
  const condJson = sqlLiteral(JSON.stringify(verified.condiciones))
  const alicJson = sqlLiteral(JSON.stringify(verified.alicuotas))

  if (verified.entorno === 'PRODUCCION') {
    return [
      '-- ============================================================================',
      `-- VIA 2 OPERATOR CATALOG IMPORT (${verified.entorno} / ${verified.projectRef})`,
      `-- operator=${verified.operadorIdentidad} revision=${verified.revision}`,
      `-- fuente_sha256=${verified.fuenteSha256}`,
      `-- package_sha256=${verified.packageSha256}`,
      '-- Insert-only / idempotente con habilitado=false por defecto.',
      '-- ============================================================================',
      'BEGIN;',
      "SET LOCAL lock_timeout = '10s';",
      `SELECT public.importar_parametros_fiscales_produccion(`,
      `  ${verified.revision},`,
      `  ${condJson}::jsonb,`,
      `  ${alicJson}::jsonb,`,
      `  ${sqlLiteral(verified.fuenteSha256)},`,
      `  ${sqlLiteral(verified.operadorIdentidad)},`,
      `  ${sqlLiteral(verified.consultadoEn)}::timestamptz,`,
      `  ${sqlLiteral(verified.venceEn)}::timestamptz`,
      `);`,
      'COMMIT;',
      '',
    ].join('\n')
  }

  return [
    '-- ============================================================================',
    `-- VIA 2 OPERATOR CATALOG IMPORT (${verified.entorno} / ${verified.projectRef})`,
    `-- operator=${verified.operadorIdentidad} revision=${verified.revision}`,
    `-- fuente_sha256=${verified.fuenteSha256}`,
    `-- package_sha256=${verified.packageSha256}`,
    '-- Insert-only / idempotente en public.fiscal_parametros_homologacion (habilitado=false).',
    '-- ============================================================================',
    'BEGIN;',
    "SET LOCAL lock_timeout = '10s';",
    'DO $$',
    'DECLARE',
    '  v_existing public.fiscal_parametros_homologacion%ROWTYPE;',
    'BEGIN',
    `  SELECT * INTO v_existing FROM public.fiscal_parametros_homologacion WHERE revision = ${verified.revision};`,
    '  IF FOUND THEN',
    `    IF v_existing.fuente_sha256 <> ${sqlLiteral(verified.fuenteSha256)}`,
    `      OR v_existing.condiciones <> ${condJson}::jsonb`,
    `      OR v_existing.alicuotas <> ${alicJson}::jsonb THEN`,
    "      RAISE EXCEPTION 'FISCAL_PARAMETROS_HOMO_CONFLICTO_REVISION';",
    '    END IF;',
    '  ELSE',
    '    INSERT INTO public.fiscal_parametros_homologacion (',
    '      revision, condiciones, alicuotas, fuente_sha256, consultado_en, vence_en, habilitado',
    '    ) VALUES (',
    `      ${verified.revision},`,
    `      ${condJson}::jsonb,`,
    `      ${alicJson}::jsonb,`,
    `      ${sqlLiteral(verified.fuenteSha256)},`,
    `      ${sqlLiteral(verified.consultadoEn)}::timestamptz,`,
    `      ${sqlLiteral(verified.venceEn)}::timestamptz,`,
    '      false',
    '    );',
    '  END IF;',
    'END;',
    '$$;',
    'COMMIT;',
    '',
  ].join('\n')
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2)
    const getArg = (flag) => {
      const idx = args.indexOf(flag)
      return idx >= 0 ? args[idx + 1] : undefined
    }
    const env = getArg('--env')
    const verifyPath = getArg('--verify')
    const planPath = getArg('--plan-sql')
    const outPath = getArg('--out')
    if (verifyPath) {
      const pkg = JSON.parse(readFileSync(verifyPath, 'utf8'))
      const verified = verifyOperatorCatalogPackage(pkg, env)
      process.stdout.write(`VIA2_CATALOG_VERIFIED env=${verified.entorno} revision=${verified.revision} fuente_sha256=${verified.fuenteSha256}\n`)
    } else if (planPath && outPath) {
      const pkg = JSON.parse(readFileSync(planPath, 'utf8'))
      const sql = generateOperatorCatalogImportSql(pkg, env)
      writeFileSync(outPath, sql, { encoding: 'utf8', flag: 'wx' })
      process.stdout.write(`VIA2_CATALOG_SQL_GENERATED env=${env} sql_sha256=${sha256Hex(sql)}\n`)
    } else {
      throw new Error('Usage: node scripts/fiscal/import-catalog-operator.mjs --verify FILE --env HOMOLOGACION|PRODUCCION | --plan-sql FILE --env HOMOLOGACION|PRODUCCION --out OUT.sql')
    }
  } catch (err) {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`)
    process.exitCode = 1
  }
}
