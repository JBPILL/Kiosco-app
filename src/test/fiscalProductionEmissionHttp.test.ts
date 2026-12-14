// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { createFiscalProductionHttpHandler } from '../../supabase/functions/_shared/fiscalProductionHttp'
import { createFiscalHttpHandler } from '../../supabase/functions/_shared/fiscalHttp'
import { encryptFiscalTicket } from '../../supabase/functions/_shared/fiscalTicketCipher'
import type { FiscalAuthClient } from '../../supabase/functions/_shared/fiscalWorkerAuthorization'
import { assertNotHistoricalIntent042 } from '../../scripts/fiscal/plan-pr02-staging.mjs'

const PROD_ORIGIN = 'https://kiosco-app-five.vercel.app'
const PROD_URL = 'https://lllkjnqpltnwvxzphncr.supabase.co'
const STAGING_ORIGIN = 'https://kiosco-app-staging.vercel.app'
const STAGING_URL = 'https://acoyfwwmhaeruciyedri.supabase.co'
const WSFE_PROD_URL = 'https://servicios1.afip.gov.ar/wsfev1/service.asmx'

const ACTOR_ID = 'a1111111-1111-4111-8111-111111111111'
const KIOSCO_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const VENTA_ID = 'f1111111-1111-4111-8111-111111111111'
const CRED_ID = '77777777-7777-4777-8777-777777777777'
const CERT_SHA = 'a'.repeat(64)
const KEY_ID = '88888888-8888-4888-8888-888888888888'
const CUIT_EMISOR = '20123456786'

function soapWrap(action: string, inner: string): Response {
  const xml = `<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><${action}Response xmlns="http://ar.gov.afip.dif.FEV1/"><${action}Result>${inner}</${action}Result></${action}Response></s:Body></s:Envelope>`
  return new Response(xml, {
    status: 200,
    headers: { 'Content-Type': 'text/xml; charset=utf-8' },
  })
}

async function createEncryptedProdTa() {
  const rawBytes = new Uint8Array(32).fill(7)
  const keyBase64 = Buffer.from(rawBytes).toString('base64')
  const cryptoKey = await crypto.subtle.importKey('raw', rawBytes, { name: 'AES-GCM' }, false, [
    'encrypt',
    'decrypt',
  ])
  const expiresAt = Date.now() + 3600_000
  const cipher = await encryptFiscalTicket(
    { token: 'PROD_TOKEN_SYNTHETIC', sign: 'PROD_SIGN_SYNTHETIC', expiresAt },
    {
      projectRef: 'lllkjnqpltnwvxzphncr',
      entorno: 'PRODUCCION',
      servicio: 'wsfe',
      certificadoSha256: CERT_SHA,
    },
    cryptoKey,
    KEY_ID,
  )
  return { keyBase64, cipher }
}

function makeProdRequest(body: unknown): Request {
  return new Request(`${PROD_URL}/functions/v1/arca-produccion`, {
    method: 'POST',
    headers: {
      origin: PROD_ORIGIN,
      authorization: 'Bearer SYNTHETIC_JWT',
      'content-type': 'application/json',
    },
    body: JSON.stringify(body),
  })
}

describe('arca-produccion HTTP: emisión, timeout -> ENVIO_INCIERTO -> conciliación y NC', () => {
  it('mantiene todos los gates cerrados por defecto sin crear admin ni invocar red ARCA', async () => {
    const secrets: Record<string, string | undefined> = {
      SUPABASE_URL: PROD_URL,
      ARCA_PROD_BACKEND_ENABLED: 'true',
      // EMISSION_ENABLED, RECONCILIATION_ENABLED y CREDIT_ENABLED apagados
    }
    const fetcher = vi.fn<typeof fetch>()
    const createAdmin = vi.fn()
    const handler = createFiscalProductionHttpHandler({
      readSecret: (n) => secrets[n],
      createAdmin,
      fetcher,
    })

    const r1 = await handler(
      makeProdRequest({
        accion: 'PREPARAR_EMITIR_FACTURA',
        venta_id: VENTA_ID,
        operacion_id: crypto.randomUUID(),
        intento_id: crypto.randomUUID(),
        conciliacion_id: crypto.randomUUID(),
        entrada: {},
      }),
    )
    expect(r1.status).toBe(503)
    expect((await r1.json()).codigo).toBe('EMISION_PRODUCCION_NO_HABILITADA')

    const r2 = await handler(
      makeProdRequest({
        accion: 'CONCILIAR_FACTURA',
        operacion_id: crypto.randomUUID(),
        conciliacion_id: crypto.randomUUID(),
      }),
    )
    expect(r2.status).toBe(503)
    expect((await r2.json()).codigo).toBe('CONCILIACION_PRODUCCION_NO_HABILITADA')

    const r3 = await handler(
      makeProdRequest({
        accion: 'EMITIR_NC',
        venta_id: VENTA_ID,
        operacion_origen_id: crypto.randomUUID(),
        solicitud_id: crypto.randomUUID(),
        intento_id: crypto.randomUUID(),
        conciliacion_id: crypto.randomUUID(),
        entrada: { fecha: '20261206' },
      }),
    )
    expect(r3.status).toBe(503)
    expect((await r3.json()).codigo).toBe('NOTAS_CREDITO_PRODUCCION_NO_HABILITADAS')
    expect(createAdmin).not.toHaveBeenCalled()
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('ejecuta emisión Factura C, recupera timeout en ENVIO_INCIERTO vía FECompConsultar sin doble envío y emite NC C con CbteAsoc', async () => {
    const { keyBase64, cipher } = await createEncryptedProdTa()
    const keySecretName = `ARCA_PROD_TA_KEY_${KEY_ID.replace(/-/g, '').toUpperCase()}`
    const secrets: Record<string, string | undefined> = {
      SUPABASE_URL: PROD_URL,
      ARCA_PROD_BACKEND_ENABLED: 'true',
      ARCA_PROD_EMISSION_ENABLED: 'true',
      ARCA_PROD_RECONCILIATION_ENABLED: 'true',
      ARCA_PROD_CREDIT_ENABLED: 'true',
      ARCA_PROD_EXPECTED_CA_ISSUER_CN: 'Autoridad Certificante ARCA Produccion',
      ARCA_PROD_TA_ACTIVE_KEY_ID: KEY_ID,
      [keySecretName]: keyBase64,
    }

    // Estado simulado en memoria de las tablas fiscal_*_produccion
    let storedInvoice: Record<string, unknown> | null = null
    let storedNc: Record<string, unknown> | null = null
    const soapActionsCalled: string[] = []
    const sentXmlBodies: string[] = []
    let simulateFecaeTimeout = true

    const fetcher = vi.fn<typeof fetch>(async (input) => {
      const req = new Request(input)
      expect(req.url).toBe(WSFE_PROD_URL)
      const action = req.headers.get('SOAPAction') ?? ''
      soapActionsCalled.push(action)
      const reqXml = await req.text()
      sentXmlBodies.push(reqXml)

      if (action.includes('FECompUltimoAutorizado')) {
        const isNc = reqXml.includes('<CbteTipo>13</CbteTipo>')
        return soapWrap(
          'FECompUltimoAutorizado',
          `<PtoVta>4</PtoVta><CbteTipo>${isNc ? 13 : 11}</CbteTipo><CbteNro>0</CbteNro>`,
        )
      }

      if (action.includes('FECAESolicitar')) {
        if (simulateFecaeTimeout) {
          throw new Error('NETWORK_TIMEOUT_AFTER_INTENT')
        }
        // Emisión exitosa de NC 13
        return soapWrap(
          'FECAESolicitar',
          `<FeCabResp><Cuit>${CUIT_EMISOR}</Cuit><PtoVta>4</PtoVta><CbteTipo>13</CbteTipo><FchProceso>20261206190000</FchProceso><CantReg>1</CantReg><Resultado>A</Resultado><Reproceso>N</Reproceso></FeCabResp><FeDetResp><FECAEDetResponse><Concepto>1</Concepto><DocTipo>99</DocTipo><DocNro>0</DocNro><CbteDesde>1</CbteDesde><CbteHasta>1</CbteHasta><CbteFch>20261206</CbteFch><Resultado>A</Resultado><CAE>75999988887777</CAE><CAEFchVto>20261216</CAEFchVto></FECAEDetResponse></FeDetResp>`,
        )
      }

      if (action.includes('FECompConsultar')) {
        if (simulateFecaeTimeout) {
          // Primer intento durante timeout también falla -> queda ENVIO_INCIERTO
          throw new Error('CONSULT_TEMPORARY_UNAVAILABLE')
        }
        const isNc = reqXml.includes('<CbteTipo>13</CbteTipo>')
        const cae = isNc ? '75999988887777' : '75111122223333'
        return soapWrap(
          'FECompConsultar',
          `<ResultGet><Concepto>1</Concepto><DocTipo>99</DocTipo><DocNro>0</DocNro><CbteDesde>1</CbteDesde><CbteHasta>1</CbteHasta><CbteFch>20261206</CbteFch><ImpTotal>2500.00</ImpTotal><ImpTotConc>0.00</ImpTotConc><ImpNeto>2500.00</ImpNeto><ImpOpEx>0.00</ImpOpEx><ImpTrib>0.00</ImpTrib><ImpIVA>0.00</ImpIVA><FchServDesde></FchServDesde><FchServHasta></FchServHasta><FchVtoPago></FchVtoPago><MonId>PES</MonId><MonCotiz>1</MonCotiz><CanMisMonExt>N</CanMisMonExt><CondicionIVAReceptorId>5</CondicionIVAReceptorId><Resultado>A</Resultado><CodAutorizacion>${cae}</CodAutorizacion><EmisionTipo>CAE</EmisionTipo><FchVto>20261216</FchVto><FchProceso>20261206190000</FchProceso><PtoVta>4</PtoVta><CbteTipo>${isNc ? 13 : 11}</CbteTipo></ResultGet>`,
        )
      }

      throw new Error(`Unexpected SOAP action: ${action}`)
    })

    const rpc = vi.fn<FiscalAuthClient['rpc']>(async (name, args) => {
      if (name === 'solicitar_ta_produccion') {
        return { data: { estado: 'DISPONIBLE', nuevo_intento: false, revision: 1, cifrado: cipher }, error: null }
      }
      if (name === 'cargar_contexto_emision_produccion') {
        return {
          data: {
            entorno: 'PRODUCCION',
            actor_usuario_id: 'd1111111-1111-4111-8111-111111111111',
            actor_rol: 'DUEÑO',
            venta: {
              id: VENTA_ID,
              kiosco_id: KIOSCO_ID,
              estado: 'COMPLETADA',
              total: '2500.00',
              tiene_lineas: true,
              incluye_recepcion_envases: false,
              tiene_cae_heredado: false,
            },
            emisor: {
              existe: true,
              habilitado: true,
              cuit_emisor: CUIT_EMISOR,
              punto_venta: 4,
              razon_social: 'Alpha SA',
              domicilio_comercial: 'Av 100',
              condicion_iva: 'MONOTRIBUTO',
              credencial_id: CRED_ID,
              certificado_sha256: CERT_SHA,
              revision: 1,
            },
            parametros: {
              vigente: true,
              revision: 1,
              condiciones: [{ id: 5, descripcion: 'Consumidor Final', comprobantes: [6, 11] }],
              alicuotas: [{ id: 5, descripcion: '21%' }],
              tipos_nc: [3, 8, 13],
            },
            operacion_activa: storedInvoice
              ? { operacion_id: storedInvoice.operacion_id, estado_reserva: storedInvoice.estado_reserva }
              : null,
          },
          error: null,
        }
      }
      if (name === 'preparar_y_reservar_factura_produccion') {
        storedInvoice = {
          operacion_id: args.p_operacion_id,
          kiosco_id: KIOSCO_ID,
          venta_id: VENTA_ID,
          estado_operacion: 'PREPARADA',
          estado_reserva: 'RESERVADA',
          numero: args.p_numero,
          tipo_comprobante: args.p_tipo_comprobante,
          punto_venta: 4,
          cuit_emisor: CUIT_EMISOR,
          solicitud_sha256: args.p_solicitud_sha256,
          cuerpo_canonico: args.p_cuerpo_canonico,
          cuerpo: JSON.parse(String(args.p_cuerpo_canonico)),
          presentacion_emisor: { razon_social: 'Alpha SA' },
          binding: {
            entorno: 'PRODUCCION',
            servicio: 'wsfe',
            operacion_id: args.p_operacion_id,
            kiosco_id: KIOSCO_ID,
            usuario_id: 'd1111111-1111-4111-8111-111111111111',
            cuit_emisor: CUIT_EMISOR,
            punto_venta: 4,
            credencial_id: CRED_ID,
            certificado_sha256: CERT_SHA,
            revision: 1,
            habilitado: true,
          },
          autorizacion: null,
        }
        return { data: { estado: 'RESERVADA', numero: 1 }, error: null }
      }
      if (name === 'registrar_intencion_envio_factura_produccion') {
        storedInvoice!.estado_reserva = 'ENVIO_INCIERTO'
        storedInvoice!.intento_id = args.p_intento_id
        return { data: { estado: 'ENVIO_INCIERTO', nuevo_envio: true }, error: null }
      }
      if (name === 'cargar_operacion_factura_produccion') {
        return { data: storedInvoice, error: null }
      }
      if (name === 'registrar_conciliacion_factura_produccion') {
        if (args.p_estado === 'AUTORIZADA') {
          storedInvoice!.estado_reserva = 'AUTORIZADA'
          storedInvoice!.autorizacion = { cae: args.p_cae, vencimiento: args.p_vencimiento }
        }
        return { data: { estado: args.p_estado }, error: null }
      }
      if (name === 'preparar_y_reservar_nc_produccion') {
        storedNc = {
          solicitud_id: args.p_solicitud_id,
          operacion_origen_id: args.p_operacion_origen_id,
          kiosco_id: KIOSCO_ID,
          venta_id: VENTA_ID,
          estado_operacion: 'RESERVADA',
          estado_reserva: 'RESERVADA',
          numero: args.p_numero,
          tipo_comprobante: 13,
          punto_venta: 4,
          cuit_emisor: CUIT_EMISOR,
          cuerpo_sha256: args.p_cuerpo_sha256,
          cuerpo_canonico: args.p_cuerpo_canonico,
          cuerpo: JSON.parse(String(args.p_cuerpo_canonico)),
          binding: storedInvoice!.binding,
          autorizacion: null,
        }
        return { data: { estado: 'RESERVADA', numero: 1 }, error: null }
      }
      if (name === 'registrar_intencion_envio_nc_produccion') {
        storedNc!.estado_reserva = 'ENVIO_INCIERTO'
        storedNc!.intento_id = args.p_intento_id
        return { data: { estado: 'ENVIO_INCIERTO', nuevo_envio: true }, error: null }
      }
      if (name === 'cargar_operacion_nc_produccion') {
        return { data: storedNc, error: null }
      }
      if (name === 'registrar_conciliacion_nc_produccion') {
        if (args.p_estado === 'AUTORIZADA') {
          storedNc!.estado_reserva = 'AUTORIZADA'
          storedNc!.autorizacion = { cae: args.p_cae, vencimiento: args.p_vencimiento }
        }
        return { data: { estado: args.p_estado }, error: null }
      }
      return { data: {}, error: null }
    })

    const handler = createFiscalProductionHttpHandler({
      readSecret: (n) => secrets[n],
      createAdmin: () => ({
        auth: { getUser: async () => ({ data: { user: { id: ACTOR_ID } }, error: null }) },
        rpc,
      }),
      fetcher,
    })

    const opId = crypto.randomUUID()
    // 1. Primer intento: FECAESolicitar sufre timeout DESPUÉS de registrar ENVIO_INCIERTO
    const resTimeout = await handler(
      makeProdRequest({
        accion: 'PREPARAR_EMITIR_FACTURA',
        venta_id: VENTA_ID,
        operacion_id: opId,
        intento_id: crypto.randomUUID(),
        conciliacion_id: crypto.randomUUID(),
        entrada: {
          tipoComprobante: 11,
          concepto: 1,
          tipoDocumento: 99,
          numeroDocumento: '0',
          condicionIvaReceptor: 5,
          fecha: '20261206',
          importes: { neto: '2500.00', iva: '0.00', noGravado: '0.00', exento: '0.00', tributos: '0.00' },
          iva: [],
          tributos: [],
        },
      }),
    )
    expect(resTimeout.status).toBe(200)
    const bodyTimeout = await resTimeout.json()
    expect(bodyTimeout.resultado).toMatchObject({
      operacion_id: opId,
      estado: 'ENVIO_INCIERTO',
      requiere_conciliacion: true,
      puede_reenviar: false,
    })

    // 2. Conciliación posterior: llama SOLO FECompConsultar (cero nuevo FECAESolicitar) y recupera CAE
    simulateFecaeTimeout = false
    const fecaeCountBeforeReconcile = soapActionsCalled.filter((a) => a.includes('FECAESolicitar')).length
    const resReconcile = await handler(
      makeProdRequest({
        accion: 'CONCILIAR_FACTURA',
        operacion_id: opId,
        conciliacion_id: crypto.randomUUID(),
      }),
    )
    expect(resReconcile.status).toBe(200)
    const bodyReconcile = await resReconcile.json()
    expect(bodyReconcile.resultado).toMatchObject({
      operacion_id: opId,
      estado: 'AUTORIZADA',
      cae: '75111122223333',
      cae_vencimiento: '20261216',
    })
    expect(bodyReconcile.resultado.qr_url).toMatch(/^https:\/\/www\.arca\.gob\.ar\/fe\/qr\/\?p=/)
    expect(soapActionsCalled.filter((a) => a.includes('FECAESolicitar')).length).toBe(fecaeCountBeforeReconcile)

    // 3. Emitir Nota de Crédito C (11 -> 13) con CbteAsoc inmutable
    const ncId = crypto.randomUUID()
    const resNc = await handler(
      makeProdRequest({
        accion: 'EMITIR_NC',
        venta_id: VENTA_ID,
        operacion_origen_id: opId,
        solicitud_id: ncId,
        intento_id: crypto.randomUUID(),
        conciliacion_id: crypto.randomUUID(),
        entrada: { fecha: '20261206', motivo: 'Devolución total' },
      }),
    )
    expect(resNc.status).toBe(200)
    const bodyNc = await resNc.json()
    expect(bodyNc.resultado).toMatchObject({
      solicitud_id: ncId,
      operacion_origen_id: opId,
      tipo_comprobante: 13,
      estado: 'AUTORIZADA',
      cae: '75999988887777',
    })
    // Confirmar CbteAsoc en el XML enviado a FECAESolicitar
    const ncXml = sentXmlBodies.find((x) => x.includes('<CbtesAsoc>'))
    expect(ncXml).toBeDefined()
    expect(ncXml).toContain('<CbteAsoc><Tipo>11</Tipo><PtoVta>4</PtoVta><Nro>1</Nro>')
  })

  it('bloquea Brecha A (422 FISCAL_VENTA_CON_DEVOLUCION_COMERCIAL sin llamar a ARCA) y ejecuta Brecha C (APLICAR_NC sin llamadas WSAA/WSFEv1)', async () => {
    const secrets: Record<string, string | undefined> = {
      SUPABASE_URL: PROD_URL,
      ARCA_PROD_BACKEND_ENABLED: 'true',
      ARCA_PROD_EMISSION_ENABLED: 'true',
      ARCA_PROD_RECONCILIATION_ENABLED: 'true',
      ARCA_PROD_CREDIT_ENABLED: 'false',
    }
    const fetcher = vi.fn<typeof fetch>()
    const rpc = vi.fn(async (fn: string, args?: Record<string, unknown>) => {
      if (fn === 'cargar_contexto_emision_produccion') {
        return {
          data: {
            entorno: 'PRODUCCION',
            actor_usuario_id: 'u-dueno',
            actor_rol: 'DUEÑO',
            venta: {
              id: VENTA_ID,
              kiosco_id: KIOSCO_ID,
              estado: 'COMPLETADA',
              total: '1500.00',
              tiene_lineas: true,
              incluye_recepcion_envases: false,
              tiene_devolucion_comercial: true,
              tiene_cae_heredado: false,
            },
            emisor: {
              existe: true,
              habilitado: true,
              cuit_emisor: CUIT_EMISOR,
              punto_venta: 4,
              condicion_iva: 'MONOTRIBUTO',
              credencial_id: CRED_ID,
              certificado_sha256: CERT_SHA,
              revision: 1,
            },
            parametros: { vigente: true, revision: 1, condiciones: [], alicuotas: [] },
            operacion_activa: null,
          },
          error: null,
        }
      }
      if (fn === 'aplicar_comercial_nc_produccion') {
        return {
          data: {
            version: 1,
            estado: 'APLICACION_NC_REGISTRADA',
            solicitud_id: args?.p_solicitud_id,
            devolucion_id: args?.p_solicitud_id,
            sesion_caja_id: args?.p_sesion_caja_id,
            importe: '1500.00',
            reingresa_stock: args?.p_reingresa_stock,
            egreso_caja_registrado: true,
            idempotente: false,
          },
          error: null,
        }
      }
      throw new Error(`Unexpected RPC: ${fn}`)
    })
    const admin: FiscalAuthClient = {
      auth: {
        getUser: vi.fn().mockResolvedValue({ data: { user: { id: ACTOR_ID } }, error: null }),
      },
      rpc,
    } as unknown as FiscalAuthClient

    const handler = createFiscalProductionHttpHandler({
      readSecret: (n) => secrets[n],
      createAdmin: () => admin,
      fetcher,
    })

    // 1. Brecha A: venta con devolución comercial previa -> 422 antes de tocar WSAA/WSFEv1
    const rBrechaA = await handler(
      makeProdRequest({
        accion: 'PREPARAR_EMITIR_FACTURA',
        venta_id: VENTA_ID,
        operacion_id: crypto.randomUUID(),
        intento_id: crypto.randomUUID(),
        conciliacion_id: crypto.randomUUID(),
        entrada: {
          tipoComprobante: 11,
          concepto: 1,
          tipoDocumento: 99,
          numeroDocumento: '0',
          condicionIvaReceptor: 5,
          fecha: '20261214',
          importes: { neto: '1500.00', iva: '0.00', noGravado: '0.00', exento: '0.00', tributos: '0.00' },
          iva: [],
        },
      }),
    )
    expect(rBrechaA.status).toBe(422)
    expect((await rBrechaA.json()).codigo).toBe('FISCAL_VENTA_CON_DEVOLUCION_COMERCIAL')
    expect(fetcher).not.toHaveBeenCalled()

    // 2. APLICAR_NC con ARCA_PROD_CREDIT_ENABLED=false -> 503 fail-closed
    const ncSolId = crypto.randomUUID()
    const cajaId = crypto.randomUUID()
    const rClosedNc = await handler(
      makeProdRequest({
        accion: 'APLICAR_NC',
        solicitud_id: ncSolId,
        sesion_caja_id: cajaId,
        reingresa_stock: true,
        motivo: 'FALLA_ROTURA',
      }),
    )
    expect(rClosedNc.status).toBe(503)
    expect((await rClosedNc.json()).codigo).toBe('NOTAS_CREDITO_PRODUCCION_NO_HABILITADAS')

    // 3. APLICAR_NC con ARCA_PROD_CREDIT_ENABLED=true -> 200 APLICACION_NC_REGISTRADA y 0 llamadas a ARCA
    secrets.ARCA_PROD_CREDIT_ENABLED = 'true'
    const rApplyNc = await handler(
      makeProdRequest({
        accion: 'APLICAR_NC',
        solicitud_id: ncSolId,
        sesion_caja_id: cajaId,
        reingresa_stock: true,
        motivo: 'FALLA_ROTURA',
        notas: 'Devolución total con NC',
      }),
    )
    expect(rApplyNc.status).toBe(200)
    const bodyApply = await rApplyNc.json()
    expect(bodyApply.resultado).toMatchObject({
      estado: 'APLICACION_NC_REGISTRADA',
      solicitud_id: ncSolId,
      sesion_caja_id: cajaId,
      reingresa_stock: true,
      egreso_caja_registrado: true,
    })
    expect(fetcher).not.toHaveBeenCalled()
  })
})

describe('arca-homologacion HTTP: EMITIR_FACTURA cerrado por defecto y protección estricta de 042', () => {
  it('mantiene EMITIR_FACTURA y CONCILIAR_FACTURA cerrados (503) por defecto y bloquea reemisión de 042', async () => {
    const protectedOp042 = '00000042-0000-4000-8000-000000000042'
    const secrets: Record<string, string | undefined> = {
      SUPABASE_URL: STAGING_URL,
      ARCA_HOMO_BACKEND_ENABLED: 'true',
      ARCA_HOMO_PROTECTED_042_OPERATION_ID: protectedOp042,
    }
    const fetcher = vi.fn<typeof fetch>()
    const createAdmin = vi.fn()
    const handler = createFiscalHttpHandler({
      readSecret: (n) => secrets[n],
      createAdmin,
      fetcher,
    })

    const makeStagingReq = (body: unknown) =>
      new Request(`${STAGING_URL}/functions/v1/arca-homologacion`, {
        method: 'POST',
        headers: {
          origin: STAGING_ORIGIN,
          authorization: 'Bearer SYNTHETIC_JWT',
          'content-type': 'application/json',
        },
        body: JSON.stringify(body),
      })

    // 1. Flag cerrado -> 503 sin tocar admin ni red
    const rClosed = await handler(
      makeStagingReq({
        accion: 'EMITIR_FACTURA',
        operacion_id: crypto.randomUUID(),
        intento_id: crypto.randomUUID(),
        observacion_id: crypto.randomUUID(),
      }),
    )
    expect(rClosed.status).toBe(503)
    expect((await rClosed.json()).codigo).toBe('EMISION_HOMOLOGACION_NO_HABILITADA')

    // 2. Operación histórica 042 protegida -> 409 aun si los flags se abrieran
    secrets.ARCA_HOMO_EMISSION_ENABLED = 'true'
    secrets.ARCA_HOMO_RECONCILIATION_ENABLED = 'true'
    const r042 = await handler(
      makeStagingReq({
        accion: 'EMITIR_FACTURA',
        operacion_id: protectedOp042,
        intento_id: crypto.randomUUID(),
        observacion_id: crypto.randomUUID(),
      }),
    )
    expect(r042.status).toBe(409)
    expect((await r042.json()).codigo).toBe('HISTORICAL_INTENT_042_REEMISSION_FORBIDDEN')
    expect(createAdmin).not.toHaveBeenCalled()
    expect(fetcher).not.toHaveBeenCalled()

    // 3. Verificar que assertNotHistoricalIntent042 permanece intacto
    expect(() => assertNotHistoricalIntent042({ id: '042', accion: 'FECAESolicitar' })).toThrow(
      'HISTORICAL_INTENT_042_REEMISSION_FORBIDDEN',
    )
  })
})
