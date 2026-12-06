export type Via2CatalogEnvironment = 'HOMOLOGACION' | 'PRODUCCION'

export interface Via2CatalogCondicion {
  readonly id: number
  readonly descripcion: string
  readonly comprobantes: readonly number[]
}

export interface Via2CatalogAlicuota {
  readonly id: number
  readonly descripcion: string
}

export interface Via2CatalogInput {
  entorno: Via2CatalogEnvironment
  projectRef: string
  revision: number
  operadorIdentidad: string
  consultadoEn: string
  venceEn: string
  condiciones: Via2CatalogCondicion[]
  alicuotas: Via2CatalogAlicuota[]
}

export interface Via2CatalogPackage extends Via2CatalogInput {
  readonly version: 1
  readonly importPath: 'VIA_2_OPERATOR_AUDITED'
  readonly fuenteSha256: string
  readonly packageSha256: string
  readonly habilitadoPorDefecto: false
  readonly requiereAwsAtestacion: false
}

export declare const VIA2_IMPORT_PATH: 'VIA_2_OPERATOR_AUDITED'
export declare const VIA2_ENV_PROJECT_REFS: Readonly<Record<Via2CatalogEnvironment, string>>
export declare function canonicalJson(value: unknown): string
export declare function sha256Hex(text: string): string
export declare function buildOperatorCatalogPackage(input: Via2CatalogInput): Readonly<Via2CatalogPackage>
export declare function verifyOperatorCatalogPackage(
  pkg: unknown,
  expectedEnvironment: Via2CatalogEnvironment,
  nowMs?: number,
): Readonly<Via2CatalogPackage>
export declare function generateOperatorCatalogImportSql(
  pkg: unknown,
  expectedEnvironment: Via2CatalogEnvironment,
  options?: { nowMs?: number },
): string
