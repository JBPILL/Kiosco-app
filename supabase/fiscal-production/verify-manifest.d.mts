export interface FiscalProductionManifestFile {
  order: number
  path: string
  sha256: string
}

export interface FiscalProductionManifest {
  version: number
  environment: 'PRODUCCION'
  projectRef: 'lllkjnqpltnwvxzphncr'
  custodyModel: string
  additiveToCanonical56: boolean
  files: FiscalProductionManifestFile[]
}

export interface VerifiedFiscalProductionFile extends FiscalProductionManifestFile {
  fullPath: string
  sql: string
}

export declare function sha256File(filePath: string): string
export declare function verifyFiscalProductionManifest(): {
  manifest: FiscalProductionManifest
  files: VerifiedFiscalProductionFile[]
}
