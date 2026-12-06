// @vitest-environment node
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_CONSUMIDOR_FINAL_THRESHOLD_CENTAVOS,
  resolveConsumidorFinalThresholdCentavos,
  validateConsumidorFinalIdentification,
} from '../../supabase/functions/_shared/fiscalConsumerThreshold'
import { prepareFiscalData } from '../../supabase/functions/_shared/fiscalPreparation'
import type { FiscalPreparationContext, FiscalPreparationInput } from '../../supabase/functions/_shared/fiscalPreparationContract'
import { wsfeSample } from './fixtures/fiscalWsfe'

const baseContext: FiscalPreparationContext = {
  version: 1,
  venta_id: crypto.randomUUID(),
  total: '9999999.99',
  cuit_emisor: wsfeSample.cuitEmisor,
  punto_venta: 4,
  incluye_recepcion_envases: false,
  revision_parametros: 1,
  condiciones: [{ id: 5, descripcion: 'Consumidor Final', comprobantes: [6, 11] }],
  alicuotas: [],
}

function makeInput(overrides: Partial<FiscalPreparationInput['datos']> = {}): FiscalPreparationInput {
  const { total: _t, ...importes } = wsfeSample.importes
  return {
    condicionEmisor: 'MONOTRIBUTO',
    datos: {
      tipoComprobante: 11,
      concepto: 1,
      tipoDocumento: 99,
      numeroDocumento: '0',
      condicionIvaReceptor: 5,
      fecha: '20261206',
      servicioDesde: null,
      servicioHasta: null,
      vencimientoPago: null,
      moneda: 'PES',
      cotizacion: '1',
      iva: [],
      tributos: [],
      importes,
      ...overrides,
    },
  }
}

describe('Regla parametrizable de umbral Consumidor Final (ARCA)', () => {
  it('usa por defecto $10.000.000 ARS (1_000_000_000n centavos) cuando no se configura env var', () => {
    expect(resolveConsumidorFinalThresholdCentavos(undefined)).toBe(DEFAULT_CONSUMIDOR_FINAL_THRESHOLD_CENTAVOS)
    expect(resolveConsumidorFinalThresholdCentavos('')).toBe(1_000_000_000n)
    expect(resolveConsumidorFinalThresholdCentavos('500000')).toBe(50_000_000n)
    expect(resolveConsumidorFinalThresholdCentavos('500000.50')).toBe(50_000_050n)
  })

  it.each(['0', '-1', '-10000000', 'abc', '10000,00', '100.123', ' 1000 ', 'NaN', 'Infinity'])(
    'rechaza fail-closed configuración inválida de umbral (%s)',
    (bad) => {
      expect(() => resolveConsumidorFinalThresholdCentavos(bad)).toThrow(
        'FISCAL_UMBRAL_CONSUMIDOR_FINAL_INVALIDO',
      )
      expect(() =>
        validateConsumidorFinalIdentification({
          condicionIvaReceptor: 5,
          tipoDocumento: 99,
          numeroDocumento: '0',
          importeTotalCentavos: '100.00',
          rawThresholdArs: bad,
        }),
      ).toThrow('FISCAL_UMBRAL_CONSUMIDOR_FINAL_INVALIDO')
    },
  )

  it('permite DocTipo=99 y DocNro=0 para Consumidor Final debajo del umbral ($9.999.999,99)', () => {
    const res = validateConsumidorFinalIdentification({
      condicionIvaReceptor: 5,
      tipoDocumento: 99,
      numeroDocumento: '0',
      importeTotalCentavos: '9999999.99',
    })
    expect(res.requiresIdentification).toBe(false)
  })

  it.each(['10000000.00', '10000000', '15250000.75'])(
    'rechaza DocTipo=99 / DocNro=0 cuando el total es igual o superior al umbral (%s)',
    (monto) => {
      expect(() =>
        validateConsumidorFinalIdentification({
          condicionIvaReceptor: 5,
          tipoDocumento: 99,
          numeroDocumento: '0',
          importeTotalCentavos: monto,
        }),
      ).toThrow('FISCAL_CONSUMIDOR_FINAL_REQUIERE_IDENTIFICACION')
    },
  )

  it('acepta DNI válido (96, 7–8 dígitos) y CUIT mod-11 válido (80) tanto debajo como arriba del umbral', () => {
    expect(
      validateConsumidorFinalIdentification({
        condicionIvaReceptor: 5,
        tipoDocumento: 96,
        numeroDocumento: '30123456',
        importeTotalCentavos: '12000000.00',
      }).requiresIdentification,
    ).toBe(true)

    expect(
      validateConsumidorFinalIdentification({
        condicionIvaReceptor: 5,
        tipoDocumento: 80,
        numeroDocumento: '20123456786',
        importeTotalCentavos: '500.00',
      }).requiresIdentification,
    ).toBe(false)

    // Rechaza DNI con cero inicial o longitud inválida y CUIT con mod-11 inválido
    expect(() =>
      validateConsumidorFinalIdentification({
        condicionIvaReceptor: 5,
        tipoDocumento: 96,
        numeroDocumento: '01234567',
        importeTotalCentavos: '12000000.00',
      }),
    ).toThrow('FISCAL_DNI_RECEPTOR_INVALIDO')

    expect(() =>
      validateConsumidorFinalIdentification({
        condicionIvaReceptor: 5,
        tipoDocumento: 80,
        numeroDocumento: '20123456789',
        importeTotalCentavos: '12000000.00',
      }),
    ).toThrow('FISCAL_CUIT_RECEPTOR_INVALIDO')
  })

  it('integra la regla en prepareFiscalData sin romper montos menores y bloqueando montos >= umbral con 99/0', async () => {
    const ok = await prepareFiscalData(
      baseContext,
      makeInput({
        importes: { neto: '9999999.99', iva: '0.00', noGravado: '0.00', exento: '0.00', tributos: '0.00' },
      }),
    )
    expect(ok.datos.tipoDocumento).toBe(99)

    await expect(
      prepareFiscalData(
        { ...baseContext, total: '10000000.00' },
        makeInput({
          importes: { neto: '10000000.00', iva: '0.00', noGravado: '0.00', exento: '0.00', tributos: '0.00' },
        }),
      ),
    ).rejects.toThrow('FISCAL_CONSUMIDOR_FINAL_REQUIERE_IDENTIFICACION')

    const identified = await prepareFiscalData(
      { ...baseContext, total: '10000000.00' },
      makeInput({
        tipoDocumento: 96,
        numeroDocumento: '32456789',
        importes: { neto: '10000000.00', iva: '0.00', noGravado: '0.00', exento: '0.00', tributos: '0.00' },
      }),
    )
    expect(identified.datos.tipoDocumento).toBe(96)
  })
})
