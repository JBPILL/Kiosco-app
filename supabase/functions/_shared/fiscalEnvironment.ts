/** Perfil central de entorno fiscal ARCA (HOMOLOGACION vs PRODUCCION).
 * Fail-closed por defecto: pines estrictos anti-cruce de proyecto Supabase,
 * endpoints WSAA/WSFEv1, prefijo de secretos y CA emisora del certificado. */

export type FiscalEnvironment = 'HOMOLOGACION' | 'PRODUCCION'
export type FiscalSupabaseProjectRef = 'acoyfwwmhaeruciyedri' | 'lllkjnqpltnwvxzphncr'
export type FiscalSecretPrefix = 'ARCA_HOMO_' | 'ARCA_PROD_'
export type FiscalSecretReaderFn = (name: string) => string | undefined

export interface FiscalEnvironmentProfile {
  readonly entorno: FiscalEnvironment
  readonly supabaseRef: FiscalSupabaseProjectRef
  readonly supabaseUrl: `https://${FiscalSupabaseProjectRef}.supabase.co`
  readonly wsaaUrl: string
  readonly wsfev1Url: string
  readonly wsaaExpectedSourceDn: string
  readonly allowedOrigin: string
  readonly secretPrefix: FiscalSecretPrefix
  readonly backendFlagName: `${FiscalSecretPrefix}BACKEND_ENABLED`
  readonly fixedIssuerCn: string | null
  readonly qrValidityFiscal: boolean
}

export interface FiscalProductionCaExpectation {
  readonly expectedIssuerCn: string
  readonly expectedIssuerDn?: string
  readonly expectedCaFingerprintSha256?: string
}

export const FISCAL_ENVIRONMENTS: Readonly<Record<FiscalEnvironment, FiscalEnvironmentProfile>> = Object.freeze({
  HOMOLOGACION: Object.freeze({
    entorno: 'HOMOLOGACION',
    supabaseRef: 'acoyfwwmhaeruciyedri',
    supabaseUrl: 'https://acoyfwwmhaeruciyedri.supabase.co',
    wsaaUrl: 'https://wsaahomo.afip.gov.ar/ws/services/LoginCms',
    wsfev1Url: 'https://wswhomo.afip.gov.ar/wsfev1/service.asmx',
    wsaaExpectedSourceDn: 'CN=wsaahomo,O=AFIP,C=AR,SERIALNUMBER=CUIT 33693450239',
    allowedOrigin: 'https://kiosco-app-staging.vercel.app',
    secretPrefix: 'ARCA_HOMO_',
    backendFlagName: 'ARCA_HOMO_BACKEND_ENABLED',
    fixedIssuerCn: 'Computadores Test',
    qrValidityFiscal: false,
  }),
  PRODUCCION: Object.freeze({
    entorno: 'PRODUCCION',
    supabaseRef: 'lllkjnqpltnwvxzphncr',
    supabaseUrl: 'https://lllkjnqpltnwvxzphncr.supabase.co',
    wsaaUrl: 'https://wsaa.afip.gov.ar/ws/services/LoginCms',
    wsfev1Url: 'https://servicios1.afip.gov.ar/wsfev1/service.asmx',
    wsaaExpectedSourceDn: 'CN=wsaa,O=AFIP,C=AR,SERIALNUMBER=CUIT 33693450239',
    allowedOrigin: 'https://kiosco-app-five.vercel.app',
    secretPrefix: 'ARCA_PROD_',
    backendFlagName: 'ARCA_PROD_BACKEND_ENABLED',
    fixedIssuerCn: null,
    qrValidityFiscal: true,
  }),
})

const FORBIDDEN_PROD_ISSUER_PATTERN = /\b(test|homo|homologaci[oó]n|testing|staging|sandbox)\b/i

export function isFiscalEnvironment(value: unknown): value is FiscalEnvironment {
  return value === 'HOMOLOGACION' || value === 'PRODUCCION'
}

export function getFiscalEnvironmentProfile(environment: FiscalEnvironment): FiscalEnvironmentProfile {
  if (!isFiscalEnvironment(environment)) {
    throw new Error('FISCAL_ENTORNO_NO_SOPORTADO')
  }
  return FISCAL_ENVIRONMENTS[environment]
}

export function readFiscalFlag(
  environment: FiscalEnvironment,
  readSecret: FiscalSecretReaderFn,
  suffix: string,
): boolean {
  const profile = getFiscalEnvironmentProfile(environment)
  if (!/^[A-Z0-9_]{1,80}$/.test(suffix)) return false
  return readSecret(`${profile.secretPrefix}${suffix}`) === 'true'
}

export function assertFiscalSecretNameMatchesEnvironment(
  environment: FiscalEnvironment,
  secretName: string,
): void {
  const profile = getFiscalEnvironmentProfile(environment)
  const oppositePrefix: FiscalSecretPrefix = environment === 'PRODUCCION' ? 'ARCA_HOMO_' : 'ARCA_PROD_'
  if (typeof secretName !== 'string' || !secretName.startsWith(profile.secretPrefix) || secretName.startsWith(oppositePrefix)) {
    throw new Error(`FISCAL_ENTORNO_SECRETO_CRUZADO:${environment}`)
  }
}

export function assertFiscalSupabaseUrlMatchesEnvironment(
  environment: FiscalEnvironment,
  rawUrl: unknown,
): string {
  const profile = getFiscalEnvironmentProfile(environment)
  if (typeof rawUrl !== 'string' || !rawUrl.length || rawUrl !== rawUrl.trim()) {
    throw new Error(`FISCAL_ENTORNO_SUPABASE_URL_INVALIDA:${environment}`)
  }
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    throw new Error(`FISCAL_ENTORNO_SUPABASE_URL_INVALIDA:${environment}`)
  }
  const oppositeRef: FiscalSupabaseProjectRef = environment === 'PRODUCCION'
    ? 'acoyfwwmhaeruciyedri'
    : 'lllkjnqpltnwvxzphncr'
  if (parsed.hostname.includes(oppositeRef)) {
    throw new Error(`FISCAL_ENTORNO_CRUCE_PROYECTO:${environment}`)
  }
  if (
    rawUrl !== profile.supabaseUrl
    || parsed.origin !== profile.supabaseUrl
    || parsed.pathname !== '/'
    || parsed.search
    || parsed.hash
    || parsed.username
    || parsed.password
  ) {
    throw new Error(`FISCAL_ENTORNO_SUPABASE_URL_INVALIDA:${environment}`)
  }
  return profile.supabaseUrl
}

export function assertFiscalEndpointUrlMatchesEnvironment(
  environment: FiscalEnvironment,
  service: 'WSAA' | 'WSFEV1',
  rawUrl: string,
): string {
  const profile = getFiscalEnvironmentProfile(environment)
  const expected = service === 'WSAA' ? profile.wsaaUrl : profile.wsfev1Url
  if (typeof rawUrl !== 'string' || !rawUrl.length) {
    throw new Error(`FISCAL_ENTORNO_ENDPOINT_INVALIDO:${environment}:${service}`)
  }
  const lower = rawUrl.toLowerCase()
  if (environment === 'PRODUCCION' && (lower.includes('wsaahomo') || lower.includes('wswhomo'))) {
    throw new Error(`FISCAL_ENTORNO_CRUCE_ENDPOINT:${environment}:${service}`)
  }
  if (environment === 'HOMOLOGACION' && (lower.includes('wsaa.afip.gov.ar') || lower.includes('servicios1.afip.gov.ar'))) {
    throw new Error(`FISCAL_ENTORNO_CRUCE_ENDPOINT:${environment}:${service}`)
  }
  if (rawUrl !== expected) {
    throw new Error(`FISCAL_ENTORNO_ENDPOINT_INVALIDO:${environment}:${service}`)
  }
  return expected
}

export function readProductionCaExpectation(
  readSecret: FiscalSecretReaderFn,
): FiscalProductionCaExpectation {
  const rawCn = readSecret('ARCA_PROD_EXPECTED_CA_ISSUER_CN')?.trim() ?? ''
  if (!rawCn || rawCn.length > 128) {
    throw new Error('FISCAL_PRODUCCION_CA_NO_CONFIGURADA')
  }
  if (rawCn === 'Computadores Test' || FORBIDDEN_PROD_ISSUER_PATTERN.test(rawCn)) {
    throw new Error('FISCAL_PRODUCCION_CA_HOMOLOGACION_RECHAZADA')
  }
  const rawDn = readSecret('ARCA_PROD_EXPECTED_CA_ISSUER_DN')?.trim()
  if (rawDn !== undefined && rawDn.length > 0) {
    if (rawDn.length > 512 || rawDn.includes('Computadores Test') || FORBIDDEN_PROD_ISSUER_PATTERN.test(rawDn)) {
      throw new Error('FISCAL_PRODUCCION_CA_HOMOLOGACION_RECHAZADA')
    }
  }
  const rawFingerprint = readSecret('ARCA_PROD_EXPECTED_CA_FINGERPRINT_SHA256')?.trim().toLowerCase()
  if (rawFingerprint !== undefined && rawFingerprint.length > 0 && !/^[0-9a-f]{64}$/.test(rawFingerprint)) {
    throw new Error('FISCAL_PRODUCCION_CA_FINGERPRINT_INVALIDO')
  }
  return Object.freeze({
    expectedIssuerCn: rawCn,
    ...(rawDn ? { expectedIssuerDn: rawDn } : {}),
    ...(rawFingerprint ? { expectedCaFingerprintSha256: rawFingerprint } : {}),
  })
}

export function assertFiscalIssuerCaMatchesEnvironment(
  environment: FiscalEnvironment,
  issuerCn: string,
  options?: {
    issuerDnNormalized?: string
    caExpectation?: FiscalProductionCaExpectation
  },
): void {
  const normalizedCn = typeof issuerCn === 'string' ? issuerCn.trim() : ''
  if (!normalizedCn) {
    throw new Error(`FISCAL_CA_ISSUER_INVALIDO:${environment}`)
  }
  if (environment === 'HOMOLOGACION') {
    if (normalizedCn !== FISCAL_ENVIRONMENTS.HOMOLOGACION.fixedIssuerCn) {
      throw new Error('FISCAL_HOMOLOGACION_CA_INVALIDA')
    }
    return
  }
  // PRODUCCION: rechazar siempre 'Computadores Test' y cualquier emisor de prueba/homologación.
  if (normalizedCn === 'Computadores Test' || FORBIDDEN_PROD_ISSUER_PATTERN.test(normalizedCn)) {
    throw new Error('FISCAL_PRODUCCION_CA_HOMOLOGACION_RECHAZADA')
  }
  const expectation = options?.caExpectation
  if (!expectation || !expectation.expectedIssuerCn.trim()) {
    throw new Error('FISCAL_PRODUCCION_CA_NO_CONFIGURADA')
  }
  if (
    expectation.expectedIssuerCn === 'Computadores Test'
    || FORBIDDEN_PROD_ISSUER_PATTERN.test(expectation.expectedIssuerCn)
  ) {
    throw new Error('FISCAL_PRODUCCION_CA_HOMOLOGACION_RECHAZADA')
  }
  if (normalizedCn !== expectation.expectedIssuerCn.trim()) {
    throw new Error('FISCAL_PRODUCCION_CA_NO_COINCIDE')
  }
  if (
    expectation.expectedIssuerDn
    && options?.issuerDnNormalized
    && options.issuerDnNormalized !== expectation.expectedIssuerDn
  ) {
    throw new Error('FISCAL_PRODUCCION_CA_DN_NO_COINCIDE')
  }
}

export function assertFiscalProjectRefMatchesEnvironment(
  environment: FiscalEnvironment,
  projectRef: unknown,
): FiscalSupabaseProjectRef {
  const profile = getFiscalEnvironmentProfile(environment)
  if (projectRef !== profile.supabaseRef) {
    throw new Error(`FISCAL_ENTORNO_CRUCE_PROYECTO:${environment}`)
  }
  return profile.supabaseRef
}

/** Verifica aislamiento completo del runtime para el entorno objetivo.
 * Rechaza cualquier cruce de SUPABASE_URL, ARCA_RUNTIME_ENV, endpoints o secretos opuestos. */
export function assertFiscalEnvironmentIsolation(
  environment: FiscalEnvironment,
  readSecret: FiscalSecretReaderFn,
): FiscalEnvironmentProfile {
  const profile = getFiscalEnvironmentProfile(environment)
  assertFiscalSupabaseUrlMatchesEnvironment(environment, readSecret('SUPABASE_URL'))
  const declaredEnv = readSecret('ARCA_RUNTIME_ENV')?.trim()
  if (declaredEnv && declaredEnv !== environment) {
    throw new Error(`FISCAL_ENTORNO_DECLARADO_CRUZADO:${environment}`)
  }

  const wsaaOverride = readSecret(`${profile.secretPrefix}WSAA_URL`)?.trim()
  if (wsaaOverride) {
    assertFiscalEndpointUrlMatchesEnvironment(environment, 'WSAA', wsaaOverride)
  }
  const wsfeOverride = readSecret(`${profile.secretPrefix}WSFEV1_URL`)?.trim()
  if (wsfeOverride) {
    assertFiscalEndpointUrlMatchesEnvironment(environment, 'WSFEV1', wsfeOverride)
  }

  // Anti-cruce de flags de backend del entorno opuesto habilitados accidentalmente.
  const oppositePrefix: FiscalSecretPrefix = environment === 'PRODUCCION' ? 'ARCA_HOMO_' : 'ARCA_PROD_'
  if (readSecret(`${oppositePrefix}BACKEND_ENABLED`) === 'true') {
    throw new Error(`FISCAL_ENTORNO_FLAG_OPUESTO_ACTIVO:${environment}`)
  }

  // En Producción, si existe configuración de CA en secretos, validar ya que no sea CA de Homologación.
  if (environment === 'PRODUCCION') {
    const rawCaCn = readSecret('ARCA_PROD_EXPECTED_CA_ISSUER_CN')?.trim()
    if (rawCaCn) {
      readProductionCaExpectation(readSecret)
    }
  }

  return profile
}
