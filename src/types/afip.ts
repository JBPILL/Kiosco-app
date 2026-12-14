// Tipos y modelos para Facturación Electrónica ARCA (Producción Multi-Tenant)

export type CondicionIva = 'MONOTRIBUTO' | 'RESPONSABLE_INSCRIPTO' | 'EXENTO'
export type CondicionIvaAFIP = CondicionIva

export type EntornoAFIP = 'HOMOLOGACION' | 'PRODUCCION'

export type TipoComprobanteAFIP =
  | 11 // Factura C (Monotributo / Exento)
  | 13 // Nota de Crédito C
  | 6  // Factura B (Responsable Inscripto a Consumidor Final)
  | 8  // Nota de Crédito B
  | 1  // Factura A (Responsable Inscripto a Responsable Inscripto)
  | 3  // Nota de Crédito A

export type TipoDocumentoCliente =
  | 99 // Consumidor Final (Doc 0)
  | 96 // DNI
  | 80 // CUIT
  | 86 // CUIL
  | 94 // Pasaporte

export type TipoDocumentoAFIP = TipoDocumentoCliente

export interface FichaFiscalProduccionDueno {
  existe: boolean
  kiosco_id: string
  entorno: 'PRODUCCION'
  cuit_emisor: string | null
  punto_venta: number | null
  razon_social: string | null
  domicilio_comercial: string | null
  condicion_iva: CondicionIva | null
  ingresos_brutos: string | null
  inicio_actividades: string | null
  habilitado: boolean
  certificado_delegado_vinculado: boolean
  creado_en?: string | null
  actualizado_en?: string | null
  updated_at?: string | null
}

export interface FichaFiscalProduccionAdmin extends FichaFiscalProduccionDueno {
  nombre_kiosco: string
  direccion_kiosco?: string | null
  estado_comercial?: string | null
  credencial_id: string | null
  certificado_sha256: string | null
  revision: number
}

export interface GuardarFichaFiscalDuenoPayload {
  cuit_emisor?: string
  punto_venta?: number
  razon_social: string
  domicilio_comercial: string
  condicion_iva?: CondicionIva
  ingresos_brutos?: string | null
  inicio_actividades?: string | null
}

export interface GestionarFichaFiscalAdminPayload {
  cuit_emisor: string
  punto_venta: number
  razon_social: string
  domicilio_comercial: string
  condicion_iva: CondicionIva
  ingresos_brutos?: string | null
  inicio_actividades?: string | null
  credencial_id?: string | null
  certificado_sha256?: string | null
  revision: number
  habilitado: boolean
}

export interface ConfiguracionAFIP {
  existe?: boolean
  habilitado: boolean
  cuit: string
  razon_social: string
  domicilio_comercial: string
  condicion_iva: CondicionIva
  punto_venta: number
  iibb?: string | null
  inicio_actividades?: string | null
  entorno: EntornoAFIP
  certificado_delegado_vinculado: boolean
  updated_at?: string | null
}

export interface ComprobanteAFIPResult {
  cae: string
  vto_cae: string
  tipo_comprobante: TipoComprobanteAFIP
  letra: 'C' | 'B' | 'A'
  punto_venta: number
  nro_comprobante: number
  cuit_emisor: string
  razon_social: string
  condicion_iva: string
  iibb?: string | null
  inicio_actividades?: string | null
  tipo_doc_cliente: TipoDocumentoCliente
  nro_doc_cliente: string
  nombre_cliente?: string | null
  total: number
  fecha_emision: string
  qr_url: string
  es_homologacion: boolean
}
