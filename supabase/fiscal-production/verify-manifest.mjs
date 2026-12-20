#!/usr/bin/env node
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const dir = path.dirname(fileURLToPath(import.meta.url))
const manifestPath = path.join(dir, 'manifest.json')

export function sha256File(filePath) {
  const normalized = readFileSync(filePath, 'utf8').replace(/\r\n/g, '\n')
  return createHash('sha256').update(normalized, 'utf8').digest('hex')
}

export function verifyFiscalProductionManifest() {
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  if (manifest.environment !== 'PRODUCCION' || manifest.projectRef !== 'lllkjnqpltnwvxzphncr') {
    throw new Error('FISCAL_PRODUCTION_MANIFEST_IDENTITY_INVALID')
  }
  if (!Array.isArray(manifest.files) || manifest.files.length === 0) {
    throw new Error('FISCAL_PRODUCTION_MANIFEST_EMPTY')
  }
  const verified = []
  for (let i = 0; i < manifest.files.length; i++) {
    const entry = manifest.files[i]
    if (entry.order !== i + 1) {
      throw new Error(`FISCAL_PRODUCTION_MANIFEST_ORDER_INVALID:${entry.path}`)
    }
    const full = path.join(dir, entry.path)
    const actual = sha256File(full)
    if (actual !== entry.sha256) {
      throw new Error(`FISCAL_PRODUCTION_MANIFEST_SHA256_MISMATCH:${entry.path}`)
    }
    const sql = readFileSync(full, 'utf8')
    if (sql.includes('HOMOLOGACION') && !sql.includes('aislado de pilot-fiscal (HOMOLOGACION)')) {
      throw new Error(`FISCAL_PRODUCTION_SQL_CROSS_ENV:${entry.path}`)
    }
    verified.push({ ...entry, fullPath: full, sql })
  }
  return { manifest, files: verified }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { files } = verifyFiscalProductionManifest()
    process.stdout.write(`Fiscal Production SQL manifest PASS (${files.length} ordered SQL files).\n`)
  } catch (err) {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`)
    process.exitCode = 1
  }
}
