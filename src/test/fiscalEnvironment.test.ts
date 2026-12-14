// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import {
  FISCAL_ENVIRONMENTS,
  assertFiscalEndpointUrlMatchesEnvironment,
  assertFiscalEnvironmentIsolation,
  assertFiscalIssuerCaMatchesEnvironment,
  assertFiscalSecretNameMatchesEnvironment,
  assertFiscalSupabaseUrlMatchesEnvironment,
  readFiscalFlag,
  readProductionCaExpectation,
} from '../../supabase/functions/_shared/fiscalEnvironment'
import { createFiscalTicketCache } from '../../supabase/functions/_shared/fiscalTicketCache'
import { createSharedFiscalTicketLoader } from '../../supabase/functions/_shared/fiscalSharedTickets'
import { encryptFiscalTicket } from '../../supabase/functions/_shared/fiscalTicketCipher'
import { createFiscalProductionHttpHandler } from '../../supabase/functions/_shared/fiscalProductionHttp'
import type { FiscalWorkerBinding } from '../../supabase/functions/_shared/fiscalWorkerAuthorization'
import type { GuardedWsaaTicketLoader } from '../../supabase/functions/_shared/fiscalWsaa'

describe('fiscalEnvironment: pines estrictos HOMOLOGACION vs PRODUCCION', () => {
  it('mantiene ambos perfiles separados y flags cerrados por defecto', () => {
    expect(FISCAL_ENVIRONMENTS.HOMOLOGACION.supabaseRef).toBe('acoyfwwmhaeruciyedri')
    expect(FISCAL_ENVIRONMENTS.HOMOLOGACION.wsaaUrl).toBe('https://wsaahomo.afip.gov.ar/ws/services/LoginCms')
    expect(FISCAL_ENVIRONMENTS.HOMOLOGACION.wsfev1Url).toBe('https://wswhomo.afip.gov.ar/wsfev1/service.asmx')
    expect(FISCAL_ENVIRONMENTS.HOMOLOGACION.secretPrefix).toBe('ARCA_HOMO_')
    expect(FISCAL_ENVIRONMENTS.HOMOLOGACION.wsaaExpectedSourceDn).toBe('CN=wsaahomo,O=AFIP,C=AR,SERIALNUMBER=CUIT 33693450239')
    expect(FISCAL_ENVIRONMENTS.HOMOLOGACION.fixedIssuerCn).toBe('Computadores Test')

    expect(FISCAL_ENVIRONMENTS.PRODUCCION.supabaseRef).toBe('lllkjnqpltnwvxzphncr')
    expect(FISCAL_ENVIRONMENTS.PRODUCCION.wsaaUrl).toBe('https://wsaa.afip.gov.ar/ws/services/LoginCms')
    expect(FISCAL_ENVIRONMENTS.PRODUCCION.wsfev1Url).toBe('https://servicios1.afip.gov.ar/wsfev1/service.asmx')
    expect(FISCAL_ENVIRONMENTS.PRODUCCION.secretPrefix).toBe('ARCA_PROD_')
    expect(FISCAL_ENVIRONMENTS.PRODUCCION.wsaaExpectedSourceDn).toBe('CN=wsaa,O=AFIP,C=AR,SERIALNUMBER=CUIT 33693450239')
    expect(FISCAL_ENVIRONMENTS.PRODUCCION.fixedIssuerCn).toBeNull()

    const empty = () => undefined
    expect(readFiscalFlag('HOMOLOGACION', empty, 'BACKEND_ENABLED')).toBe(false)
    expect(readFiscalFlag('PRODUCCION', empty, 'BACKEND_ENABLED')).toBe(false)
    expect(readFiscalFlag('PRODUCCION', () => 'TRUE', 'BACKEND_ENABLED')).toBe(false)
  })

  it('rechaza cualquier mezcla cruzada de URL Supabase, endpoints, secretos o CA', () => {
    expect(() =>
      assertFiscalSupabaseUrlMatchesEnvironment('PRODUCCION', 'https://acoyfwwmhaeruciyedri.supabase.co'),
    ).toThrow('FISCAL_ENTORNO_CRUCE_PROYECTO:PRODUCCION')

    expect(() =>
      assertFiscalSupabaseUrlMatchesEnvironment('HOMOLOGACION', 'https://lllkjnqpltnwvxzphncr.supabase.co'),
    ).toThrow('FISCAL_ENTORNO_CRUCE_PROYECTO:HOMOLOGACION')

    expect(() =>
      assertFiscalEndpointUrlMatchesEnvironment('PRODUCCION', 'WSAA', 'https://wsaahomo.afip.gov.ar/ws/services/LoginCms'),
    ).toThrow('FISCAL_ENTORNO_CRUCE_ENDPOINT:PRODUCCION:WSAA')

    expect(() =>
      assertFiscalEndpointUrlMatchesEnvironment('PRODUCCION', 'WSFEV1', 'https://wswhomo.afip.gov.ar/wsfev1/service.asmx'),
    ).toThrow('FISCAL_ENTORNO_CRUCE_ENDPOINT:PRODUCCION:WSFEV1')

    expect(() =>
      assertFiscalEndpointUrlMatchesEnvironment('HOMOLOGACION', 'WSAA', 'https://wsaa.afip.gov.ar/ws/services/LoginCms'),
    ).toThrow('FISCAL_ENTORNO_CRUCE_ENDPOINT:HOMOLOGACION:WSAA')

    expect(() =>
      assertFiscalEndpointUrlMatchesEnvironment('HOMOLOGACION', 'WSFEV1', 'https://servicios1.afip.gov.ar/wsfev1/service.asmx'),
    ).toThrow('FISCAL_ENTORNO_CRUCE_ENDPOINT:HOMOLOGACION:WSFEV1')

    expect(() =>
      assertFiscalSecretNameMatchesEnvironment('PRODUCCION', 'ARCA_HOMO_CREDENTIAL_ABC_CERT_PEM'),
    ).toThrow('FISCAL_ENTORNO_SECRETO_CRUZADO:PRODUCCION')

    expect(() =>
      assertFiscalSecretNameMatchesEnvironment('HOMOLOGACION', 'ARCA_PROD_CREDENTIAL_ABC_CERT_PEM'),
    ).toThrow('FISCAL_ENTORNO_SECRETO_CRUZADO:HOMOLOGACION')

    // CA de Homologación jamás aceptada en Producción
    expect(() =>
      assertFiscalIssuerCaMatchesEnvironment('PRODUCCION', 'Computadores Test', {
        caExpectation: { expectedIssuerCn: 'Computadores' },
      }),
    ).toThrow('FISCAL_PRODUCCION_CA_HOMOLOGACION_RECHAZADA')

    expect(() =>
      readProductionCaExpectation((k) => (k === 'ARCA_PROD_EXPECTED_CA_ISSUER_CN' ? 'Computadores Test' : undefined)),
    ).toThrow('FISCAL_PRODUCCION_CA_HOMOLOGACION_RECHAZADA')

    expect(() =>
      assertFiscalIssuerCaMatchesEnvironment('PRODUCCION', 'AFIP Computadores'),
    ).toThrow('FISCAL_PRODUCCION_CA_NO_CONFIGURADA')

    expect(() =>
      assertFiscalIssuerCaMatchesEnvironment('PRODUCCION', 'AFIP Computadores', {
        caExpectation: { expectedIssuerCn: 'AFIP Computadores' },
      }),
    ).not.toThrow()

    // Aislamiento completo rechaza flag del entorno opuesto
    expect(() =>
      assertFiscalEnvironmentIsolation('PRODUCCION', (k) => {
        if (k === 'SUPABASE_URL') return 'https://lllkjnqpltnwvxzphncr.supabase.co'
        if (k === 'ARCA_HOMO_BACKEND_ENABLED') return 'true'
        return undefined
      }),
    ).toThrow('FISCAL_ENTORNO_FLAG_OPUESTO_ACTIVO:PRODUCCION')
  })

  it('rechaza sobre TA cifrado si se cruzan projectRef y entorno', async () => {
    const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
    const ticket = Object.freeze(Object.defineProperties(
      { expiresAt: Date.now() + 600000 },
      { token: { value: 'SYNTHETIC_T', enumerable: false }, sign: { value: 'SYNTHETIC_S', enumerable: false } },
    )) as { token: string; sign: string; expiresAt: number }
    await expect(
      encryptFiscalTicket(
        ticket,
        { projectRef: 'acoyfwwmhaeruciyedri', entorno: 'PRODUCCION', servicio: 'wsfe', certificadoSha256: 'a'.repeat(64) },
        key,
        randomUUID(),
      ),
    ).rejects.toThrow('FISCAL_TICKET_CIFRADO_INVALIDO')
  })
})

describe('Modelo multi-tenant: certificado SaaS único delegado (wsfe) y TA compartido', () => {
  it('permite que N comercios compartan 1 certificado SaaS delegado y reutilicen el TA cifrado sin colisiones WSAA', async () => {
    const now = Date.now()
    const sharedCredentialId = randomUUID()
    const sharedCertSha = 'e'.repeat(64)
    const keyId = randomUUID()
    const aesKey = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])

    const makeBinding = (cuit: string, pv: number): FiscalWorkerBinding => ({
      version: 1,
      entorno: 'PRODUCCION',
      servicio: 'wsfe',
      operacion_id: randomUUID(),
      kiosco_id: randomUUID(),
      usuario_id: randomUUID(),
      cuit_emisor: cuit,
      punto_venta: pv,
      credencial_id: sharedCredentialId,
      certificado_sha256: sharedCertSha,
      revision: 1,
    })

    const commerceA = makeBinding('20111111112', 3)
    const commerceB = makeBinding('20222222223', 4)
    const commerceC = makeBinding('30333333334', 5)

    // Simula tabla fiscal_ta_produccion compartida por certificado_sha256
    let storedCipher: unknown = null
    let revision = 0
    let activeAttempt: string | null = null
    const rpcCalls: string[] = []
    const db = {
      async rpc(name: string, args: Record<string, unknown>) {
        rpcCalls.push(name)
        if (name === 'solicitar_ta_produccion') {
          if (storedCipher) {
            return { data: { estado: 'DISPONIBLE', nuevo_intento: false, revision, cifrado: storedCipher }, error: null }
          }
          revision += 1
          activeAttempt = String(args.p_intento_id)
          return { data: { estado: 'RENOVAR', nuevo_intento: true, intento_id: activeAttempt, revision }, error: null }
        }
        if (name === 'iniciar_envio_ta_produccion') {
          return { data: { estado: 'ENVIO_INCIERTO', nuevo_envio: true, intento_id: activeAttempt, revision }, error: null }
        }
        if (name === 'confirmar_ta_produccion') {
          storedCipher = args.p_cifrado
          return { data: { estado: 'DISPONIBLE', intento_id: activeAttempt, revision, cifrado_sha256: 'f'.repeat(64) }, error: null }
        }
        throw new Error('Unexpected RPC ' + name)
      },
    }

    const wsaaMock = vi.fn<GuardedWsaaTicketLoader>(async (binding, _signal, beforeSend) => {
      await beforeSend()
      return Object.freeze(Object.defineProperties(
        {
          entorno: 'PRODUCCION' as const,
          servicio: 'wsfe' as const,
          cuitEmisor: binding.cuit_emisor,
          credencialId: binding.credencial_id,
          certificadoSha256: binding.certificado_sha256,
          expiresAt: now + 3_600_000,
        },
        {
          token: { value: 'SYNTHETIC_SHARED_SAAS_TOKEN', enumerable: false },
          sign: { value: 'SYNTHETIC_SHARED_SAAS_SIGN', enumerable: false },
        },
      )) as Awaited<ReturnType<GuardedWsaaTicketLoader>>
    })

    const keys = { active: async () => ({ id: keyId, key: aesKey }), read: async () => aesKey }
    const sharedLoader = createSharedFiscalTicketLoader(db, keys, wsaaMock, {
      environment: 'PRODUCCION',
      delegatedCertificateMode: true,
    })

    // 1) Caché en memoria compartida entre 3 comercios concurrentes -> 1 sola llamada WSAA
    const cache = createFiscalTicketCache({
      now: () => now,
      environment: 'PRODUCCION',
      scopeMode: 'DELEGATED_CERTIFICATE',
    })
    const [taA, taB, taC] = await Promise.all([
      cache.get(commerceA, sharedLoader),
      cache.get(commerceB, sharedLoader),
      cache.get(commerceC, sharedLoader),
    ])
    expect(wsaaMock).toHaveBeenCalledTimes(1)
    expect(taA).toBe(taB)
    expect(taB).toBe(taC)
    expect(taC.token).toBe('SYNTHETIC_SHARED_SAAS_TOKEN')

    // 2) Un segundo worker frío (caché en memoria vacía) para Comercio C reutiliza el sobre cifrado de DB sin llamar WSAA
    const coldCache = createFiscalTicketCache({
      now: () => now,
      environment: 'PRODUCCION',
      scopeMode: 'DELEGATED_CERTIFICATE',
    })
    const taFromDb = await coldCache.get(commerceC, sharedLoader)
    expect(wsaaMock).toHaveBeenCalledTimes(1)
    expect(taFromDb.token).toBe('SYNTHETIC_SHARED_SAAS_TOKEN')
    expect(rpcCalls).toEqual([
      'solicitar_ta_produccion',
      'iniciar_envio_ta_produccion',
      'confirmar_ta_produccion',
      'solicitar_ta_produccion',
    ])
  })
})

describe('arca-produccion HTTP entrypoint fail-closed', () => {
  const prodOrigin = 'https://kiosco-app-five.vercel.app'
  const makeReq = (body: object, origin = prodOrigin, auth = 'Bearer SYNTHETIC_JWT') =>
    new Request('https://lllkjnqpltnwvxzphncr.supabase.co/functions/v1/arca-produccion', {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json', authorization: auth },
      body: JSON.stringify(body),
    })

  it('permanece cerrado por defecto y rechaza origen Staging o cruce de entorno', async () => {
    const createAdmin = vi.fn()
    const handlerClosed = createFiscalProductionHttpHandler({
      readSecret: (k) => (k === 'SUPABASE_URL' ? 'https://lllkjnqpltnwvxzphncr.supabase.co' : undefined),
      createAdmin,
      fetcher: fetch,
    })

    // Origen Staging rechazado con 403
    const badOrigin = await handlerClosed(makeReq({ accion: 'ESTADO_ENTORNO_FISCAL' }, 'https://kiosco-app-staging.vercel.app'))
    expect(badOrigin.status).toBe(403)

    // Flag ARCA_PROD_BACKEND_ENABLED ausente -> 503
    const closed = await handlerClosed(makeReq({ accion: 'ESTADO_ENTORNO_FISCAL' }))
    expect(closed.status).toBe(503)
    expect(await closed.json()).toMatchObject({ codigo: 'PRODUCCION_FISCAL_NO_HABILITADA', emision_habilitada: false })
    expect(createAdmin).not.toHaveBeenCalled()

    // URL Staging en handler de Producción -> 503 aislamiento inválido
    const handlerCross = createFiscalProductionHttpHandler({
      readSecret: (k) => {
        if (k === 'SUPABASE_URL') return 'https://acoyfwwmhaeruciyedri.supabase.co'
        if (k === 'ARCA_PROD_BACKEND_ENABLED') return 'true'
        return undefined
      },
      createAdmin,
      fetcher: fetch,
    })
    const cross = await handlerCross(makeReq({ accion: 'ESTADO_ENTORNO_FISCAL' }))
    expect(cross.status).toBe(503)
    expect(await cross.json()).toMatchObject({ codigo: 'PRODUCCION_FISCAL_AISLAMIENTO_INVALIDO' })
    expect(createAdmin).not.toHaveBeenCalled()
  })

  it('devuelve estado seguro cuando ARCA_PROD_BACKEND_ENABLED=true con JWT verificado', async () => {
    const userId = randomUUID()
    const handler = createFiscalProductionHttpHandler({
      readSecret: (k) => {
        if (k === 'SUPABASE_URL') return 'https://lllkjnqpltnwvxzphncr.supabase.co'
        if (k === 'ARCA_PROD_BACKEND_ENABLED') return 'true'
        return undefined
      },
      createAdmin: () => ({
        auth: { getUser: async () => ({ data: { user: { id: userId } }, error: null }) },
        rpc: async () => ({ data: null, error: null }),
      }),
      fetcher: fetch,
    })

    const res = await handler(makeReq({ accion: 'ESTADO_ENTORNO_FISCAL' }))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      entorno: 'PRODUCCION',
      project_ref: 'lllkjnqpltnwvxzphncr',
      modelo_custodia: 'CERTIFICADO_SAAS_DELEGADO_WSFE',
      backend_habilitado: true,
      emision_habilitada: false,
      conciliacion_habilitada: false,
      notas_credito_habilitadas: false,
      ca_oficial_configurada: false,
    })
  })
})
