import Dexie from 'dexie'
import { clearCachedProductos } from './utils'
import type {
  Categoria,
  Kiosco,
  LoteProducto,
  MovimientoCaja,
  Producto,
  RubroComercio,
  SesionCaja,
  Suscripcion,
  Usuario,
} from '../types/database'

export type DemoProfileId = 'kiosco' | 'libreria' | 'veterinaria' | 'bazar'

const PROFILE_PREFIX: Record<DemoProfileId, string> = {
  kiosco: 'd3000001',
  libreria: 'd3000002',
  veterinaria: 'd3000003',
  bazar: 'd3000004',
}

const DEMO_UUID_REGEX = /^d300000[1-4]-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

function demoUuid(profileId: DemoProfileId, entityGroup: number, seq: number): string {
  const p = PROFILE_PREFIX[profileId]
  const g = String(entityGroup).padStart(4, '0').slice(-4)
  const s = String(seq).padStart(12, '0').slice(-12)
  return `${p}-${g}-4000-8000-${s}`
}

function randomUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID().toLowerCase()
  }
  const hex = () => Math.floor(Math.random() * 16).toString(16)
  const seg = (n: number) => Array.from({ length: n }, hex).join('')
  return `${seg(8)}-${seg(4)}-4${seg(3)}-8${seg(3)}-${seg(12)}`
}

interface EphemeralDataset {
  profileId: DemoProfileId
  kiosco: Kiosco
  usuario: Usuario
  suscripcion: Suscripcion
  tables: Record<string, Record<string, any>[]>
  supervisorPin: string
}

let activeDataset: EphemeralDataset | null = null
let unloadListenersAttached = false

function isoDaysFromNow(days: number): string {
  const d = new Date()
  d.setDate(d.getDate() + days)
  return d.toISOString().slice(0, 10)
}

function isoHoursAgo(hours: number): string {
  return new Date(Date.now() - hours * 3600 * 1000).toISOString()
}

export function isDemoSandboxKioscoId(kioscoId?: string | null): boolean {
  return Boolean(kioscoId && DEMO_UUID_REGEX.test(kioscoId))
}

export function isEphemeralDemoActive(): boolean {
  return activeDataset !== null
}

export function getActiveDemoProfileId(): DemoProfileId | null {
  return activeDataset?.profileId ?? null
}

export function getActiveDemoContext(): {
  profileId: DemoProfileId
  kiosco: Kiosco
  usuario: Usuario
  suscripcion: Suscripcion
} | null {
  if (!activeDataset) return null
  return {
    profileId: activeDataset.profileId,
    kiosco: { ...activeDataset.kiosco },
    usuario: { ...activeDataset.usuario },
    suscripcion: { ...activeDataset.suscripcion },
  }
}

/**
 * Borra cualquier rastro temporal en localStorage e IndexedDB (Dexie) de los
 * identificadores efímeros `d3000001..d3000004` al salir o cerrar la pestaña/ventana.
 */
export function purgeDemoLocalArtifacts(): void {
  if (typeof window === 'undefined') return
  try {
    clearCachedProductos()
    const keysToRemove: string[] = []
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i)
      if (k && (/d300000[1-4]-/i.test(k) || k === 'kiosko_cache_productos' || k === 'kiosko_cache_categorias')) {
        keysToRemove.push(k)
      }
    }
    for (const k of keysToRemove) {
      localStorage.removeItem(k)
    }
  } catch {
    // Ignorar si storage está bloqueado
  }

  try {
    if (typeof indexedDB !== 'undefined') {
      const dbCobros = new Dexie('KioskoPOSCobrosManuales')
      dbCobros.version(2).stores({
        cobros: 'id,&[kioscoId+usuarioId+ticketClave],[kioscoId+usuarioId],estado,[kioscoId+usuarioId+visibilidad]',
      })
      void dbCobros
        .table('cobros')
        .filter((row: any) => typeof row?.kioscoId === 'string' && DEMO_UUID_REGEX.test(row.kioscoId))
        .delete()
        .catch(() => undefined)
        .finally(() => dbCobros.close())
    }
  } catch {
    // Ignorar en entornos sin IndexedDB
  }
}

function ensureUnloadCleanupRegistered(): void {
  if (unloadListenersAttached || typeof window === 'undefined') return
  unloadListenersAttached = true
  const cleanup = () => {
    activeDataset = null
    purgeDemoLocalArtifacts()
  }
  window.addEventListener('pagehide', cleanup)
  window.addEventListener('beforeunload', cleanup)
}

function buildSeedDataset(profileId: DemoProfileId): EphemeralDataset {
  const nowIso = new Date().toISOString()
  const aperturaIso = isoHoursAgo(3)
  const venta1Iso = isoHoursAgo(2)
  const venta2Iso = isoHoursAgo(1)

  const kioscoId = demoUuid(profileId, 0, 1)
  const usuarioId = demoUuid(profileId, 0, 2)
  const authUserId = demoUuid(profileId, 0, 3)
  const sesionId = demoUuid(profileId, 0, 4)
  const suscripcionId = demoUuid(profileId, 0, 5)
  const planId = demoUuid(profileId, 0, 6)

  const catId = (n: number) => demoUuid(profileId, 1, n)
  const provId = (n: number) => demoUuid(profileId, 2, n)
  const cliId = (n: number) => demoUuid(profileId, 3, n)
  const prodId = (n: number) => demoUuid(profileId, 4, n)
  const promoId = (n: number) => demoUuid(profileId, 5, n)
  const loteId = (n: number) => demoUuid(profileId, 6, n)
  const envId = (n: number) => demoUuid(profileId, 7, n)

  const metaByProfile: Record<
    DemoProfileId,
    {
      nombre: string
      direccion: string
      rubro: RubroComercio
      montoInicial: number
      capacidades: NonNullable<Kiosco['capacidades_operativas']>
      categorias: { id: string; nombre: string; color: string }[]
      proveedores: { id: string; nombre: string; contacto: string; telefono: string; dias_visita: string; saldo_pendiente: number }[]
      clientes: { id: string; nombre: string; telefono: string; limite_credito: number; saldo_deudor: number }[]
      productos: Omit<Producto, 'kiosco_id' | 'fecha_creacion' | 'fecha_actualizacion' | 'activo'>[]
      promociones: Record<string, any>[]
      lotes?: Omit<LoteProducto, 'kiosco_id' | 'activo'>[]
      tiposEnvase?: Record<string, any>[]
    }
  > = {
    kiosco: {
      nombre: 'Kiosco Don Pedro',
      direccion: 'Av. Corrientes 2450 · Perfil de Prueba',
      rubro: 'KIOSCO',
      montoInicial: 25000,
      capacidades: { envases: true, balanza: false, vencimientos: true, serviciosRapidos: false },
      categorias: [
        { id: catId(1), nombre: 'Bebidas y Gaseosas', color: '#2563eb' },
        { id: catId(2), nombre: 'Golosinas y Alfajores', color: '#d97706' },
        { id: catId(3), nombre: 'Almacén Rápido', color: '#059669' },
        { id: catId(4), nombre: 'Snacks y Galletitas', color: '#dc2626' },
      ],
      proveedores: [
        { id: provId(1), nombre: 'Distribuidora Bebidas Sur', contacto: 'Martín', telefono: '1144556677', dias_visita: 'Martes y Viernes', saldo_pendiente: 48000 },
        { id: provId(2), nombre: 'Mayorista Golosinas Centro', contacto: 'Lucía', telefono: '1133221100', dias_visita: 'Lunes y Jueves', saldo_pendiente: 0 },
      ],
      clientes: [
        { id: cliId(1), nombre: 'Carlos (Taller Mecánico)', telefono: '1155667788', limite_credito: 50000, saldo_deudor: 8500 },
        { id: cliId(2), nombre: 'Laura (Oficina 3°B)', telefono: '1166778899', limite_credito: 30000, saldo_deudor: 0 },
      ],
      productos: [
        { id: prodId(1), categoria_id: catId(1), proveedor_id: provId(1), codigo_barras: '7790895000997', descripcion: 'Coca-Cola Original Retornable 2.25L', precio_costo: 1900, precio_venta: 2800, stock_actual: 36, stock_minimo: 10, es_favorito: true, es_retornable: true, precio_envase: 2000, nombre_envase: 'Coca-Cola Retornable 2L / 2.25L' },
        { id: prodId(2), categoria_id: catId(1), proveedor_id: provId(1), codigo_barras: '7792798000111', descripcion: 'Cerveza Quilmes Clásica Retornable 1L', precio_costo: 1650, precio_venta: 2500, stock_actual: 48, stock_minimo: 12, es_favorito: true, es_retornable: true, precio_envase: 1000, nombre_envase: 'Cerveza Retornable 1L (Quilmes / Brahma / Santa Fe)' },
        { id: prodId(3), categoria_id: catId(1), proveedor_id: provId(1), codigo_barras: '7790315000422', descripcion: 'Agua Villavicencio Sin Gas 500ml', precio_costo: 650, precio_venta: 1200, stock_actual: 30, stock_minimo: 8, es_favorito: true },
        { id: prodId(4), categoria_id: catId(2), proveedor_id: provId(2), codigo_barras: '7790040112201', descripcion: 'Alfajor Jorgito Chocolate 55g', precio_costo: 550, precio_venta: 1000, stock_actual: 45, stock_minimo: 10, es_favorito: true },
        { id: prodId(5), categoria_id: catId(2), proveedor_id: provId(2), codigo_barras: '7790580123400', descripcion: 'Alfajor Águila Clásico Triple', precio_costo: 950, precio_venta: 1600, stock_actual: 28, stock_minimo: 6, es_favorito: true },
        { id: prodId(6), categoria_id: catId(2), proveedor_id: provId(2), codigo_barras: '7790010554433', descripcion: 'Chicle Beldent Menta 20g', precio_costo: 450, precio_venta: 900, stock_actual: 50, stock_minimo: 10, es_favorito: true },
        { id: prodId(7), categoria_id: catId(3), proveedor_id: provId(2), codigo_barras: '7793704000122', descripcion: 'Yerba Mate Playadito Suave 500g', precio_costo: 1850, precio_venta: 2700, stock_actual: 22, stock_minimo: 5, es_favorito: true },
        { id: prodId(8), categoria_id: catId(4), proveedor_id: provId(2), codigo_barras: '7790310981234', descripcion: 'Papas Fritas Lay’s Clásicas 85g', precio_costo: 1350, precio_venta: 2200, stock_actual: 18, stock_minimo: 5, es_favorito: true },
        { id: prodId(9), categoria_id: catId(4), proveedor_id: provId(2), codigo_barras: '7790040998877', descripcion: 'Galletitas Oreo Regular 118g', precio_costo: 1050, precio_venta: 1750, stock_actual: 4, stock_minimo: 6, es_favorito: false },
      ],
      promociones: [
        {
          id: promoId(1),
          kiosco_id: kioscoId,
          nombre: '2x1 Alfajor Jorgito Chocolate',
          tipo: 'NXM',
          producto_id: prodId(4),
          categoria_id: null,
          cantidad_minima: 2,
          cantidad_paga: 1,
          activo: true,
        },
      ],
      tiposEnvase: [
        { id: envId(1), kiosco_id: kioscoId, nombre: 'Coca-Cola Retornable 2L / 2.25L', precio: 2000, stock_vacios: 18, saldo_pendiente: 2, activo: true },
        { id: envId(2), kiosco_id: kioscoId, nombre: 'Cerveza Retornable 1L (Quilmes / Brahma / Santa Fe)', precio: 1000, stock_vacios: 24, saldo_pendiente: 0, activo: true },
      ],
    },
    libreria: {
      nombre: 'Librería Papelera Sol',
      direccion: 'Av. Rivadavia 5120 · Perfil de Prueba',
      rubro: 'FOTOCOPIADORA_LIBRERIA',
      montoInicial: 20000,
      capacidades: { envases: false, balanza: false, vencimientos: false, serviciosRapidos: true },
      categorias: [
        { id: catId(1), nombre: 'Escritura y Oficina', color: '#2563eb' },
        { id: catId(2), nombre: 'Cuadernos y Resmas', color: '#059669' },
        { id: catId(3), nombre: 'Escolar y Artística', color: '#9333ea' },
      ],
      proveedores: [
        { id: provId(1), nombre: 'Papelera Mayorista Río', contacto: 'Sofía', telefono: '1149887766', dias_visita: 'Miércoles', saldo_pendiente: 65000 },
        { id: provId(2), nombre: 'Distribuidora Escolar Norte', contacto: 'Diego', telefono: '1155443322', dias_visita: 'Lunes', saldo_pendiente: 0 },
      ],
      clientes: [
        { id: cliId(1), nombre: 'Estudio Contable Gómez', telefono: '1144112233', limite_credito: 80000, saldo_deudor: 14500 },
        { id: cliId(2), nombre: 'Colegio San Martín', telefono: '1133445566', limite_credito: 120000, saldo_deudor: 0 },
      ],
      productos: [
        { id: prodId(1), categoria_id: catId(2), proveedor_id: provId(1), codigo_barras: '7791234000101', descripcion: 'Resma Papel Autor A4 75g (500 hojas)', precio_costo: 5800, precio_venta: 8500, stock_actual: 40, stock_minimo: 10, es_favorito: true },
        { id: prodId(2), categoria_id: catId(2), proveedor_id: provId(2), codigo_barras: '7791234000102', descripcion: 'Cuaderno Tapa Dura Éxito N°3 Rayado 48h', precio_costo: 3100, precio_venta: 4900, stock_actual: 25, stock_minimo: 6, es_favorito: true },
        { id: prodId(3), categoria_id: catId(1), proveedor_id: provId(2), codigo_barras: '7791234000103', descripcion: 'Bolígrafo BIC Cristal Trazo Medio Azul', precio_costo: 380, precio_venta: 750, stock_actual: 120, stock_minimo: 20, es_favorito: true },
        { id: prodId(4), categoria_id: catId(1), proveedor_id: provId(2), codigo_barras: '7791234000104', descripcion: 'Resaltador Pastel Faber-Castell', precio_costo: 850, precio_venta: 1500, stock_actual: 35, stock_minimo: 8, es_favorito: true },
        { id: prodId(5), categoria_id: catId(3), proveedor_id: provId(1), codigo_barras: '7791234000105', descripcion: 'Cartulina Lisa Color Escolar', precio_costo: 250, precio_venta: 600, stock_actual: 80, stock_minimo: 15, es_favorito: true },
        { id: prodId(6), categoria_id: catId(1), proveedor_id: provId(1), codigo_barras: '7791234000106', descripcion: 'Carpeta Escolar N°3 3 Anillos', precio_costo: 2400, precio_venta: 3900, stock_actual: 18, stock_minimo: 5, es_favorito: true },
        { id: prodId(7), categoria_id: catId(3), proveedor_id: provId(2), codigo_barras: '7791234000107', descripcion: 'Caja Lápices de Colores x12 Largo', precio_costo: 1950, precio_venta: 3200, stock_actual: 4, stock_minimo: 6, es_favorito: true },
      ],
      promociones: [
        {
          id: promoId(1),
          kiosco_id: kioscoId,
          nombre: 'Pack 3 Cartulinas x $1.500',
          tipo: 'VOLUMEN',
          producto_id: prodId(5),
          categoria_id: null,
          cantidad_minima: 3,
          precio_unitario_promo: 500,
          activo: true,
        },
      ],
    },
    veterinaria: {
      nombre: 'Veterinaria Pet Shop Huellas',
      direccion: 'Av. Cabildo 1840 · Perfil de Prueba',
      rubro: 'PETSHOP_VETERINARIA',
      montoInicial: 30000,
      capacidades: { envases: false, balanza: true, vencimientos: true, serviciosRapidos: false },
      categorias: [
        { id: catId(1), nombre: 'Balanceado Suelto (por Kg)', color: '#d97706' },
        { id: catId(2), nombre: 'Bolsas Cerradas', color: '#2563eb' },
        { id: catId(3), nombre: 'Farmacia y Antipulgas', color: '#059669' },
        { id: catId(4), nombre: 'Higiene y Accesorios', color: '#9333ea' },
      ],
      proveedores: [
        { id: provId(1), nombre: 'Distribuidora Nutrición Animal', contacto: 'Ramiro', telefono: '1166554433', dias_visita: 'Martes y Viernes', saldo_pendiente: 92000 },
        { id: provId(2), nombre: 'Laboratorio VetSur', contacto: 'Paula', telefono: '1177889900', dias_visita: 'Jueves', saldo_pendiente: 0 },
      ],
      clientes: [
        { id: cliId(1), nombre: 'Mariana (Perro Golden "Toby")', telefono: '1155001122', limite_credito: 60000, saldo_deudor: 12000 },
        { id: cliId(2), nombre: 'Refugio Patitas Felices', telefono: '1166112233', limite_credito: 150000, saldo_deudor: 0 },
      ],
      productos: [
        { id: prodId(1), categoria_id: catId(1), proveedor_id: provId(1), codigo_barras: null, plu_balanza: '1001', descripcion: 'Royal Canin Adulto Mediano Suelto (x Kg)', precio_costo: 4200, precio_venta: 6400, stock_actual: 45, stock_minimo: 10, es_favorito: true, es_pesable: true, unidad_medida: 'KG' },
        { id: prodId(2), categoria_id: catId(1), proveedor_id: provId(1), codigo_barras: null, plu_balanza: '1002', descripcion: 'Excellent Gato Adulto Pollo Suelto (x Kg)', precio_costo: 3900, precio_venta: 5900, stock_actual: 32, stock_minimo: 8, es_favorito: true, es_pesable: true, unidad_medida: 'KG' },
        { id: prodId(3), categoria_id: catId(3), proveedor_id: provId(2), codigo_barras: '7798001122331', descripcion: 'Pipeta Antipulgas Perro 10 a 20 Kg', precio_costo: 5100, precio_venta: 8200, stock_actual: 20, stock_minimo: 5, es_favorito: true, requiere_vencimiento: true, dias_alerta_vencimiento: 30 },
        { id: prodId(4), categoria_id: catId(3), proveedor_id: provId(2), codigo_barras: '7798001122332', descripcion: 'Comprimido Antidesparasitario Total', precio_costo: 2800, precio_venta: 4600, stock_actual: 15, stock_minimo: 5, es_favorito: true, requiere_vencimiento: true, dias_alerta_vencimiento: 30 },
        { id: prodId(5), categoria_id: catId(4), proveedor_id: provId(1), codigo_barras: '7798001122333', descripcion: 'Piedritas Sanitarias Aglomerantes 4 Kg', precio_costo: 2600, precio_venta: 4300, stock_actual: 28, stock_minimo: 6, es_favorito: true },
        { id: prodId(6), categoria_id: catId(2), proveedor_id: provId(1), codigo_barras: '7798001122334', descripcion: 'Bolsa Pedigree Adulto Carne y Vegetales 15 Kg', precio_costo: 24500, precio_venta: 34900, stock_actual: 8, stock_minimo: 3, es_favorito: true },
        { id: prodId(7), categoria_id: catId(4), proveedor_id: provId(2), codigo_barras: '7798001122335', descripcion: 'Shampoo Pulguicida y Brillo 250ml', precio_costo: 2100, precio_venta: 3600, stock_actual: 3, stock_minimo: 5, es_favorito: false },
      ],
      promociones: [],
      lotes: [
        { id: loteId(1), producto_id: prodId(3), numero_lote: 'VET-2026-A', fecha_vencimiento: isoDaysFromNow(6), cantidad_inicial: 10, cantidad_actual: 6, fecha_ingreso: isoHoursAgo(72) },
        { id: loteId(2), producto_id: prodId(4), numero_lote: 'VET-2026-B', fecha_vencimiento: isoDaysFromNow(22), cantidad_inicial: 15, cantidad_actual: 15, fecha_ingreso: isoHoursAgo(48) },
      ],
    },
    bazar: {
      nombre: 'Bazar Hogar Prisma',
      direccion: 'Av. Santa Fe 3290 · Perfil de Prueba',
      rubro: 'BAZAR',
      montoInicial: 35000,
      capacidades: { envases: false, balanza: false, vencimientos: false, serviciosRapidos: false },
      categorias: [
        { id: catId(1), nombre: 'Termos y Mates', color: '#059669' },
        { id: catId(2), nombre: 'Cocina y Vajilla', color: '#2563eb' },
        { id: catId(3), nombre: 'Organización Hogar', color: '#d97706' },
      ],
      proveedores: [
        { id: provId(1), nombre: 'Importadora Bazar Argentino', contacto: 'Hernán', telefono: '1144009988', dias_visita: 'Martes', saldo_pendiente: 115000 },
        { id: provId(2), nombre: 'Plásticos y Hogar Sur', contacto: 'Valeria', telefono: '1133998877', dias_visita: 'Viernes', saldo_pendiente: 0 },
      ],
      clientes: [
        { id: cliId(1), nombre: 'Gastronomía Café del Parque', telefono: '1155889900', limite_credito: 200000, saldo_deudor: 32000 },
        { id: cliId(2), nombre: 'Claudia (Vecina)', telefono: '1144776655', limite_credito: 50000, saldo_deudor: 0 },
      ],
      productos: [
        { id: prodId(1), categoria_id: catId(1), proveedor_id: provId(1), codigo_barras: '7799001000201', descripcion: 'Termo Acero Inoxidable Doble Capa 1 Litro', precio_costo: 16500, precio_venta: 26900, stock_actual: 16, stock_minimo: 4, es_favorito: true },
        { id: prodId(2), categoria_id: catId(1), proveedor_id: provId(1), codigo_barras: '7799001000202', descripcion: 'Mate Imperial Calabaza Virola Acero', precio_costo: 11000, precio_venta: 18500, stock_actual: 14, stock_minimo: 4, es_favorito: true },
        { id: prodId(3), categoria_id: catId(1), proveedor_id: provId(1), codigo_barras: '7799001000203', descripcion: 'Bombilla Pico de Loro Acero Inoxidable', precio_costo: 2500, precio_venta: 4800, stock_actual: 30, stock_minimo: 8, es_favorito: true },
        { id: prodId(4), categoria_id: catId(2), proveedor_id: provId(1), codigo_barras: '7799001000204', descripcion: 'Sartén Antiadherente Teflón 24 cm', precio_costo: 12800, precio_venta: 21500, stock_actual: 10, stock_minimo: 3, es_favorito: true },
        { id: prodId(5), categoria_id: catId(2), proveedor_id: provId(2), codigo_barras: '7799001000205', descripcion: 'Set Vasos Vidrio Templado x6 Unidades', precio_costo: 5400, precio_venta: 9200, stock_actual: 22, stock_minimo: 5, es_favorito: true },
        { id: prodId(6), categoria_id: catId(3), proveedor_id: provId(2), codigo_barras: '7799001000206', descripcion: 'Set Herméticos Cocina Aptos Freezer x3', precio_costo: 3800, precio_venta: 6500, stock_actual: 25, stock_minimo: 6, es_favorito: true },
        { id: prodId(7), categoria_id: catId(3), proveedor_id: provId(2), codigo_barras: '7799001000207', descripcion: 'Canasto Organizador Calado Multiuso', precio_costo: 2200, precio_venta: 3900, stock_actual: 3, stock_minimo: 6, es_favorito: false },
      ],
      promociones: [
        {
          id: promoId(1),
          kiosco_id: kioscoId,
          nombre: '10% OFF Línea Termos y Mates',
          tipo: 'PORCENTAJE',
          producto_id: null,
          categoria_id: catId(1),
          cantidad_minima: 1,
          descuento_porcentaje: 10,
          activo: true,
        },
      ],
    },
  }

  const cfg = metaByProfile[profileId]

  const kiosco: Kiosco = {
    id: kioscoId,
    nombre: cfg.nombre,
    direccion: cfg.direccion,
    telefono: null,
    estado_suscripcion: 'ACTIVO',
    fecha_creacion: nowIso,
    rubro: cfg.rubro,
    capacidades_operativas: cfg.capacidades,
    afip_habilitado: false,
    arqueo_ciego_obligatorio: false,
  }

  const usuario: Usuario = {
    id: usuarioId,
    auth_user_id: authUserId,
    kiosco_id: kioscoId,
    nombre: 'Mostrador de Prueba',
    email: null,
    rol: 'DUEÑO',
    activo: true,
    fecha_creacion: nowIso,
    es_superadmin: false,
  }

  const suscripcion: Suscripcion = {
    id: suscripcionId,
    kiosco_id: kioscoId,
    plan_id: planId,
    fecha_inicio: isoDaysFromNow(-5),
    fecha_vencimiento: isoDaysFromNow(25),
    estado: 'ACTIVA',
    plan: {
      id: planId,
      nombre: 'Demostración Interactiva Efímera',
      precio_mensual: 0,
      descripcion: 'Los datos se eliminan automáticamente al cerrar la pestaña.',
    } as any,
  }

  const categorias: Categoria[] = cfg.categorias.map((c, i) => ({
    id: c.id,
    kiosco_id: kioscoId,
    nombre: c.nombre,
    color: c.color,
    orden: i + 1,
  }))

  const productos: Producto[] = cfg.productos.map((p) => ({
    ...p,
    kiosco_id: kioscoId,
    activo: true,
    fecha_creacion: nowIso,
    fecha_actualizacion: nowIso,
  }))

  const productoCostos = productos.map((p) => ({
    producto_id: p.id,
    kiosco_id: kioscoId,
    precio_costo: p.precio_costo,
  }))

  const proveedores = cfg.proveedores.map((pr) => ({
    ...pr,
    kiosco_id: kioscoId,
    cuit: null,
    email: null,
    cbu_alias: null,
    notas: null,
    activo: true,
    fecha_creacion: nowIso,
  }))

  const clientes = cfg.clientes.map((cl) => ({
    ...cl,
    kiosco_id: kioscoId,
    dni_cuit: null,
    email: null,
    direccion: null,
    notas: 'Cliente de muestra',
    activo: true,
    fecha_creacion: nowIso,
  }))

  const p0 = productos[0]
  const p1 = productos[1] || productos[0]
  const venta1Total = p0.precio_venta * 2
  const venta2Total = p1.precio_venta
  const venta1Id = demoUuid(profileId, 8, 1)
  const venta2Id = demoUuid(profileId, 8, 2)

  const sesionActiva: SesionCaja = {
    id: sesionId,
    kiosco_id: kioscoId,
    usuario_id: usuarioId,
    fecha_apertura: aperturaIso,
    fecha_cierre: null,
    monto_inicial: cfg.montoInicial,
    monto_final_esperado: cfg.montoInicial + venta1Total + 5000,
    monto_final_declarado: null,
    diferencia: null,
    total_ventas_efectivo: venta1Total,
    total_ventas_digital: venta2Total,
    estado: 'ABIERTA',
  } as any

  const ventas = [
    {
      id: venta1Id,
      kiosco_id: kioscoId,
      usuario_id: usuarioId,
      sesion_caja_id: sesionId,
      fecha_hora: venta1Iso,
      total: venta1Total,
      estado: 'COMPLETADA',
      notas: 'Venta de muestra en efectivo',
      sincronizado: true,
      afip_cae: null,
      afip_tipo_comprobante: null,
      afip_nro_comprobante: null,
    },
    {
      id: venta2Id,
      kiosco_id: kioscoId,
      usuario_id: usuarioId,
      sesion_caja_id: sesionId,
      fecha_hora: venta2Iso,
      total: venta2Total,
      estado: 'COMPLETADA',
      notas: 'Venta de muestra con Mercado Pago',
      sincronizado: true,
      afip_cae: null,
      afip_tipo_comprobante: null,
      afip_nro_comprobante: null,
    },
  ]

  const detallesVenta = [
    {
      id: demoUuid(profileId, 9, 1),
      venta_id: venta1Id,
      producto_id: p0.id,
      cantidad: 2,
      precio_unitario: p0.precio_venta,
      subtotal: venta1Total,
      sin_envase: false,
      es_devolucion_envase: false,
    },
    {
      id: demoUuid(profileId, 9, 2),
      venta_id: venta2Id,
      producto_id: p1.id,
      cantidad: 1,
      precio_unitario: p1.precio_venta,
      subtotal: venta2Total,
      sin_envase: false,
      es_devolucion_envase: false,
    },
  ]

  const pagosVenta = [
    { id: demoUuid(profileId, 10, 1), venta_id: venta1Id, medio_pago: 'EFECTIVO', monto: venta1Total },
    { id: demoUuid(profileId, 10, 2), venta_id: venta2Id, medio_pago: 'MERCADOPAGO', monto: venta2Total },
  ]

  const movimientosStock = [
    {
      id: demoUuid(profileId, 11, 1),
      kiosco_id: kioscoId,
      producto_id: p0.id,
      usuario_id: usuarioId,
      tipo: 'EGRESO',
      cantidad: 2,
      delta_stock: -2,
      stock_anterior: p0.stock_actual + 2,
      stock_nuevo: p0.stock_actual,
      motivo: 'VENTA',
      notas: `Ticket #${venta1Id.slice(-6).toUpperCase()}`,
      fecha: venta1Iso,
    },
  ]

  const movimientosCaja: MovimientoCaja[] = [
    {
      id: demoUuid(profileId, 12, 1),
      kiosco_id: kioscoId,
      sesion_caja_id: sesionId,
      usuario_id: usuarioId,
      tipo: 'INGRESO',
      motivo: 'REPOSICION_CAMBIO',
      monto: 5000,
      descripcion: 'Sencillo inicial de muestra',
      fecha_hora: isoHoursAgo(2.5),
    },
  ]

  const lotes: LoteProducto[] = (cfg.lotes || []).map((l) => ({
    ...l,
    kiosco_id: kioscoId,
    activo: true,
  }))

  return {
    profileId,
    kiosco,
    usuario,
    suscripcion,
    supervisorPin: '1234',
    tables: {
      kioscos: [{ ...kiosco }],
      usuarios: [{ ...usuario }],
      suscripciones: [{ ...suscripcion }],
      categorias,
      productos,
      producto_costos: productoCostos,
      proveedores,
      compras_proveedores: [],
      detalles_compra: [],
      pagos_proveedores: [],
      clientes,
      cuentas_corrientes: [],
      sesiones_caja: [sesionActiva],
      movimientos_caja: movimientosCaja,
      ventas,
      detalles_venta: detallesVenta,
      pagos_venta: pagosVenta,
      devoluciones_venta: [],
      detalles_devolucion: [],
      movimientos_stock: movimientosStock,
      movimiento_stock_costos: [],
      lotes_productos: lotes,
      promociones: cfg.promociones.map((pr) => ({ ...pr })),
      items_combo: [],
      tipos_envases: (cfg.tiposEnvase || []).map((te) => ({ ...te })),
      movimientos_envases: [],
      tickets_soporte: [],
      equipos_electronicos: [],
      reparaciones_electronicas: [],
    },
  }
}

export function activateEphemeralDemoProfile(profileId: DemoProfileId): {
  kiosco: Kiosco
  usuario: Usuario
  suscripcion: Suscripcion
} {
  ensureUnloadCleanupRegistered()
  purgeDemoLocalArtifacts()
  activeDataset = buildSeedDataset(profileId)
  return {
    kiosco: { ...activeDataset.kiosco },
    usuario: { ...activeDataset.usuario },
    suscripcion: { ...activeDataset.suscripcion },
  }
}

export function deactivateEphemeralDemo(): void {
  activeDataset = null
  purgeDemoLocalArtifacts()
}

// ============================================================================
// Motor de consultas PostgREST en memoria (SELECT + JOINS + INSERT/UPDATE/DELETE)
// ============================================================================

function computeResumenCaja(ds: EphemeralDataset, sesionId?: string): Record<string, any> | null {
  const sesion = sesionId
    ? ds.tables.sesiones_caja.find((s) => s.id === sesionId)
    : ds.tables.sesiones_caja.find((s) => s.estado === 'ABIERTA')
  if (!sesion) return null

  const ventasSesion = ds.tables.ventas.filter(
    (v) => v.sesion_caja_id === sesion.id && v.estado === 'COMPLETADA'
  )
  let totalEfectivo = 0
  let totalMp = 0
  let totalTransf = 0
  let totalTarjeta = 0
  let totalCtaCte = 0
  for (const v of ventasSesion) {
    const pagos = ds.tables.pagos_venta.filter((p) => p.venta_id === v.id)
    for (const p of pagos) {
      const m = Number(p.monto) || 0
      if (p.medio_pago === 'EFECTIVO') totalEfectivo += m
      else if (p.medio_pago === 'MERCADOPAGO') totalMp += m
      else if (p.medio_pago === 'TRANSFERENCIA') totalTransf += m
      else if (p.medio_pago === 'TARJETA') totalTarjeta += m
      else if (p.medio_pago === 'CUENTA_CORRIENTE') totalCtaCte += m
    }
  }

  const movs = ds.tables.movimientos_caja.filter((m) => m.sesion_caja_id === sesion.id)
  const ingresosExtra = movs.filter((m) => m.tipo === 'INGRESO').reduce((s, m) => s + (Number(m.monto) || 0), 0)
  const egresos = movs.filter((m) => m.tipo === 'EGRESO').reduce((s, m) => s + (Number(m.monto) || 0), 0)
  const totalFacturado = ventasSesion.reduce((s, v) => s + (Number(v.total) || 0), 0)

  return {
    sesion_caja_id: sesion.id,
    kiosco_id: sesion.kiosco_id,
    usuario_id: sesion.usuario_id,
    nombre_cajero: ds.usuario.nombre,
    fecha_apertura: sesion.fecha_apertura,
    fecha_cierre: sesion.fecha_cierre,
    monto_inicial: Number(sesion.monto_inicial) || 0,
    total_ventas: ventasSesion.length,
    total_facturado: totalFacturado,
    total_efectivo: totalEfectivo,
    total_mercadopago: totalMp,
    total_transferencia: totalTransf,
    total_tarjeta: totalTarjeta,
    total_cuenta_corriente: totalCtaCte,
    total_ingresos_extra: ingresosExtra,
    total_egresos: egresos,
    efectivo_esperado_en_caja: (Number(sesion.monto_inicial) || 0) + totalEfectivo + ingresosExtra - egresos,
  }
}

function enrichRowRelations(ds: EphemeralDataset, table: string, row: Record<string, any>): Record<string, any> {
  const copy = { ...row }
  if (table === 'productos') {
    const cat = ds.tables.categorias.find((c) => c.id === copy.categoria_id)
    if (cat) copy.categoria = { ...cat }
    const prov = ds.tables.proveedores.find((p) => p.id === copy.proveedor_id)
    if (prov) copy.proveedor = { ...prov }
  } else if (table === 'ventas') {
    copy.usuario = { id: ds.usuario.id, nombre: ds.usuario.nombre, rol: ds.usuario.rol }
    copy.pagos = ds.tables.pagos_venta.filter((p) => p.venta_id === copy.id).map((p) => ({ ...p }))
    copy.detalles = ds.tables.detalles_venta
      .filter((d) => d.venta_id === copy.id)
      .map((d) => {
        const prod = ds.tables.productos.find((p) => p.id === d.producto_id)
        return { ...d, producto: prod ? { ...prod } : undefined }
      })
  } else if (table === 'movimientos_stock') {
    const prod = ds.tables.productos.find((p) => p.id === copy.producto_id)
    if (prod) copy.producto = { ...prod }
    copy.costo_privado = prod ? { precio_costo: prod.precio_costo } : null
  } else if (table === 'sesiones_caja') {
    copy.usuario = { id: ds.usuario.id, nombre: ds.usuario.nombre, rol: ds.usuario.rol }
  } else if (table === 'lotes_productos') {
    const prod = ds.tables.productos.find((p) => p.id === copy.producto_id)
    if (prod) copy.producto = { ...prod }
  } else if (table === 'suscripciones') {
    copy.plan = ds.suscripcion.plan
  }
  return copy
}

function matchesOrClause(row: Record<string, any>, expr: string): boolean {
  const clauses = expr.split(',')
  return clauses.some((clause) => {
    const m = clause.trim().match(/^([a-zA-Z0-9_]+)\.(ilike|eq)\.(.+)$/)
    if (!m) return false
    const [, col, op, rawVal] = m
    const cell = String(row[col] ?? '')
    if (op === 'eq') return cell === rawVal
    const needle = rawVal.replace(/^%|%$/g, '').toLowerCase()
    return cell.toLowerCase().includes(needle)
  })
}

export function createDemoTableQuery(table: string): any {
  const ds = activeDataset
  if (!ds) throw new Error('Demo sandbox inactivo')

  if (table === 'v_resumen_caja') {
    const r = computeResumenCaja(ds)
    ds.tables.v_resumen_caja = r ? [r] : []
  }
  if (!ds.tables[table]) {
    ds.tables[table] = []
  }

  let op: 'select' | 'insert' | 'update' | 'upsert' | 'delete' = 'select'
  let payload: any = null
  const predicates: Array<(row: Record<string, any>) => boolean> = []
  let sortSpec: { col: string; ascending: boolean } | null = null
  let limitCount: number | null = null
  let rangeSpec: [number, number] | null = null
  let singleMode: 'none' | 'single' | 'maybeSingle' = 'none'

  const execute = (): { data: any; error: any; count?: number } => {
    const rows = ds.tables[table]

    if (op === 'insert') {
      const items = (Array.isArray(payload) ? payload : [payload]).map((item) => ({
        id: item?.id || randomUuid(),
        ...item,
      }))
      rows.push(...items)
      if (table === 'productos') {
        for (const it of items) {
          ds.tables.producto_costos = ds.tables.producto_costos.filter((c) => c.producto_id !== it.id)
          ds.tables.producto_costos.push({
            producto_id: it.id,
            kiosco_id: ds.kiosco.id,
            precio_costo: Number(it.precio_costo) || 0,
          })
        }
      }
      const out = items.map((r) => enrichRowRelations(ds, table, r))
      const data = singleMode !== 'none' ? out[0] ?? null : out
      return { data, error: null }
    }

    if (op === 'upsert') {
      const items = Array.isArray(payload) ? payload : [payload]
      const out: Record<string, any>[] = []
      for (const item of items) {
        const idx = item?.id ? rows.findIndex((r) => r.id === item.id) : -1
        if (idx >= 0) {
          rows[idx] = { ...rows[idx], ...item }
          out.push(rows[idx])
        } else {
          const created = { id: item?.id || randomUuid(), ...item }
          rows.push(created)
          out.push(created)
        }
      }
      const enriched = out.map((r) => enrichRowRelations(ds, table, r))
      return { data: singleMode !== 'none' ? enriched[0] ?? null : enriched, error: null }
    }

    const matched = rows.filter((r) => predicates.every((fn) => fn(r)))

    if (op === 'update') {
      for (const target of matched) {
        Object.assign(target, payload)
        if (table === 'productos' && payload && 'precio_costo' in payload) {
          const costIdx = ds.tables.producto_costos.findIndex((c) => c.producto_id === target.id)
          if (costIdx >= 0) ds.tables.producto_costos[costIdx].precio_costo = Number(payload.precio_costo) || 0
          else ds.tables.producto_costos.push({ producto_id: target.id, kiosco_id: ds.kiosco.id, precio_costo: Number(payload.precio_costo) || 0 })
        }
      }
      const enriched = matched.map((r) => enrichRowRelations(ds, table, r))
      return { data: singleMode !== 'none' ? enriched[0] ?? null : enriched, error: null }
    }

    if (op === 'delete') {
      const matchedSet = new Set(matched)
      ds.tables[table] = rows.filter((r) => !matchedSet.has(r))
      return { data: matched, error: null }
    }

    // SELECT
    let result = matched.map((r) => enrichRowRelations(ds, table, r))
    if (sortSpec) {
      const { col, ascending } = sortSpec
      result.sort((a, b) => {
        const va = a[col] ?? ''
        const vb = b[col] ?? ''
        if (va < vb) return ascending ? -1 : 1
        if (va > vb) return ascending ? 1 : -1
        return 0
      })
    }
    if (rangeSpec) {
      result = result.slice(rangeSpec[0], rangeSpec[1] + 1)
    } else if (limitCount !== null) {
      result = result.slice(0, limitCount)
    }

    if (singleMode === 'maybeSingle') {
      return { data: result[0] ?? null, error: null }
    }
    if (singleMode === 'single') {
      if (!result[0]) return { data: null, error: { code: 'PGRST116', message: 'Row not found' } }
      return { data: result[0], error: null }
    }
    return { data: result, error: null, count: result.length }
  }

  const builder: Record<string, any> = {
    select: () => builder,
    insert: (p: any) => {
      op = 'insert'
      payload = p
      return builder
    },
    update: (p: any) => {
      op = 'update'
      payload = p
      return builder
    },
    upsert: (p: any) => {
      op = 'upsert'
      payload = p
      return builder
    },
    delete: () => {
      op = 'delete'
      return builder
    },
    eq: (col: string, val: any) => {
      predicates.push((r) => r[col] === val)
      return builder
    },
    neq: (col: string, val: any) => {
      predicates.push((r) => r[col] !== val)
      return builder
    },
    in: (col: string, vals: any[]) => {
      const set = new Set(vals)
      predicates.push((r) => set.has(r[col]))
      return builder
    },
    is: (col: string, val: any) => {
      predicates.push((r) => (val === null ? r[col] === null || r[col] === undefined : r[col] === val))
      return builder
    },
    not: (col: string, operator: string, val: any) => {
      if (operator === 'is') {
        predicates.push((r) => (val === null ? r[col] !== null && r[col] !== undefined : r[col] !== val))
      } else if (operator === 'eq') {
        predicates.push((r) => r[col] !== val)
      }
      return builder
    },
    gt: (col: string, val: any) => {
      predicates.push((r) => r[col] > val)
      return builder
    },
    gte: (col: string, val: any) => {
      predicates.push((r) => r[col] >= val)
      return builder
    },
    lt: (col: string, val: any) => {
      predicates.push((r) => r[col] < val)
      return builder
    },
    lte: (col: string, val: any) => {
      predicates.push((r) => r[col] <= val)
      return builder
    },
    ilike: (col: string, pat: string) => {
      const needle = String(pat).replace(/^%|%$/g, '').toLowerCase()
      predicates.push((r) => String(r[col] ?? '').toLowerCase().includes(needle))
      return builder
    },
    or: (expr: string) => {
      predicates.push((r) => matchesOrClause(r, expr))
      return builder
    },
    order: (col: string, opts?: { ascending?: boolean }) => {
      sortSpec = { col, ascending: opts?.ascending !== false }
      return builder
    },
    limit: (n: number) => {
      limitCount = n
      return builder
    },
    range: (from: number, to: number) => {
      rangeSpec = [from, to]
      return builder
    },
    maybeSingle: () => {
      singleMode = 'maybeSingle'
      return builder
    },
    single: () => {
      singleMode = 'single'
      return builder
    },
    setHeader: () => builder,
    then: (onFulfilled?: (v: any) => any, onRejected?: (e: any) => any) =>
      Promise.resolve().then(execute).then(onFulfilled, onRejected),
  }

  return builder
}

// ============================================================================
// Ejecución de RPCs y Edge Functions en Memoria para el Sandbox Demo
// ============================================================================

function executeDemoRpc(name: string, args: Record<string, any> = {}): { data: any; error: any } {
  const ds = activeDataset
  if (!ds) return { data: null, error: { message: 'Demo inactiva' } }
  const nowIso = new Date().toISOString()

  switch (name) {
    case 'obtener_estado_operativo_comercial':
      return { data: { estado: 'ACTIVO' }, error: null }

    case 'leer_capacidades_piloto_dueno':
      return {
        data: {
          envases: Boolean(ds.kiosco.capacidades_operativas?.envases),
          devoluciones_efectivo: true,
          updated_at: nowIso,
        },
        error: null,
      }

    case 'leer_configuracion_comercial':
      return {
        data: {
          whatsapp_soporte: '',
          alias_mp: '',
          cbu_banco: '',
          titular_cuenta: 'AlPaso POS Demo',
          banco_nombre: '',
        },
        error: null,
      }

    case 'obtener_mi_suscripcion_comercial':
      return {
        data: {
          suscripcion: ds.suscripcion,
          estado: 'ACTIVO',
          dias_restantes: 25,
          pagos: [],
          instrucciones: {
            whatsapp_soporte: '',
            alias_mp: '',
            cbu_banco: '',
            titular_cuenta: 'AlPaso POS Demo',
          },
        },
        error: null,
      }

    case 'consultar_estado_fiscal_venta_produccion':
      return {
        data: {
          habilitado_emisor: false,
          tiene_devolucion_comercial: ds.tables.devoluciones_venta.some((d) => d.venta_id === args.p_venta_id),
          operacion: null,
          autorizacion: null,
          notas_credito: [],
        },
        error: null,
      }

    case 'leer_ficha_fiscal_produccion_dueno':
      return { data: { existe: false, ficha: null, emisor: null }, error: null }

    case 'consultar_checkouts_manuales_pendientes':
      return { data: [], error: null }

    case 'guardar_producto_transaccional': {
      const pid = ((args.p_producto_id as string | undefined) || randomUuid()).toLowerCase()
      const datos = (args.p_datos || {}) as Record<string, any>
      const idx = ds.tables.productos.findIndex((p) => p.id === pid)
      let saved: Record<string, any>
      if (idx >= 0) {
        ds.tables.productos[idx] = {
          ...ds.tables.productos[idx],
          ...datos,
          fecha_actualizacion: nowIso,
        }
        saved = ds.tables.productos[idx]
      } else {
        saved = {
          id: pid,
          kiosco_id: ds.kiosco.id,
          activo: true,
          es_favorito: false,
          stock_actual: 0,
          stock_minimo: 0,
          precio_costo: 0,
          precio_venta: 0,
          ...datos,
          fecha_creacion: nowIso,
          fecha_actualizacion: nowIso,
        }
        ds.tables.productos.push(saved)
      }
      if ('precio_costo' in datos) {
        const cIdx = ds.tables.producto_costos.findIndex((c) => c.producto_id === pid)
        if (cIdx >= 0) ds.tables.producto_costos[cIdx].precio_costo = Number(datos.precio_costo) || 0
        else ds.tables.producto_costos.push({ producto_id: pid, kiosco_id: ds.kiosco.id, precio_costo: Number(datos.precio_costo) || 0 })
      }
      const enriched = enrichRowRelations(ds, 'productos', saved)
      return {
        data: {
          producto: enriched,
          precio_costo: Number(saved.precio_costo) || 0,
        },
        error: null,
      }
    }

    case 'importar_productos_catalogo_transaccional': {
      const items = Array.isArray(args.p_items) ? args.p_items : []
      for (const entry of items) {
        const pid = entry?.producto_id || entry?.id || randomUuid()
        const datos = entry?.datos || entry || {}
        executeDemoRpc('guardar_producto_transaccional', { p_producto_id: pid, p_datos: datos })
      }
      return { data: { procesados: items.length }, error: null }
    }

    case 'guardar_categoria_transaccional': {
      const cid = (args.p_categoria_id as string | undefined) || randomUuid()
      const datos = (args.p_datos || {}) as Record<string, any>
      const idx = ds.tables.categorias.findIndex((c) => c.id === cid)
      if (idx >= 0) {
        ds.tables.categorias[idx] = { ...ds.tables.categorias[idx], ...datos }
        return { data: ds.tables.categorias[idx], error: null }
      }
      const nueva = {
        id: cid,
        kiosco_id: ds.kiosco.id,
        nombre: datos.nombre || 'Categoría',
        color: datos.color || '#6366f1',
        orden: datos.orden ?? ds.tables.categorias.length + 1,
      }
      ds.tables.categorias.push(nueva)
      return { data: nueva, error: null }
    }

    case 'eliminar_categoria_transaccional': {
      const cid = args.p_categoria_id as string
      ds.tables.categorias = ds.tables.categorias.filter((c) => c.id !== cid)
      return { data: { ok: true }, error: null }
    }

    case 'guardar_promocion_transaccional': {
      const prid = ((args.p_promocion_id as string | undefined) || randomUuid()).toLowerCase()
      if (args.p_eliminar === true) {
        ds.tables.promociones = ds.tables.promociones.filter((p) => p.id !== prid)
        return { data: { eliminado: true, id: prid }, error: null }
      }
      const datos = (args.p_datos || {}) as Record<string, any>
      const idx = ds.tables.promociones.findIndex((p) => p.id === prid)
      if (idx >= 0) {
        ds.tables.promociones[idx] = { ...ds.tables.promociones[idx], ...datos }
        return { data: ds.tables.promociones[idx], error: null }
      }
      const nueva = { id: prid, kiosco_id: ds.kiosco.id, activo: true, created_at: nowIso, ...datos }
      ds.tables.promociones.push(nueva)
      return { data: nueva, error: null }
    }

    case 'registrar_movimiento_stock_idempotente': {
      const pid = args.p_producto_id as string
      const prod = ds.tables.productos.find((p) => p.id === pid)
      if (!prod) return { data: null, error: { message: 'Producto no encontrado' } }
      const cant = Number(args.p_cantidad) || 0
      const tipo = String(args.p_tipo || 'INGRESO')
      const anterior = Number(prod.stock_actual) || 0
      const nuevo =
        tipo === 'INGRESO'
          ? Number((anterior + cant).toFixed(3))
          : tipo === 'EGRESO'
          ? Math.max(0, Number((anterior - cant).toFixed(3)))
          : Number(cant.toFixed(3))
      const delta = Number((nuevo - anterior).toFixed(3))
      prod.stock_actual = nuevo
      prod.fecha_actualizacion = nowIso
      const mov = {
        id: (args.p_operacion_id as string | undefined) || randomUuid(),
        kiosco_id: ds.kiosco.id,
        producto_id: pid,
        usuario_id: ds.usuario.id,
        tipo,
        cantidad: Math.abs(tipo === 'AJUSTE' ? delta : cant),
        delta_stock: delta,
        stock_anterior: anterior,
        stock_nuevo: nuevo,
        motivo: args.p_motivo || 'AJUSTE_MANUAL',
        notas: args.p_notas || null,
        fecha: nowIso,
      }
      ds.tables.movimientos_stock.unshift(mov)
      if (args.p_fecha_vencimiento && tipo === 'INGRESO') {
        ds.tables.lotes_productos.push({
          id: randomUuid(),
          kiosco_id: ds.kiosco.id,
          producto_id: pid,
          numero_lote: args.p_numero_lote || null,
          fecha_vencimiento: args.p_fecha_vencimiento,
          cantidad_inicial: cant,
          cantidad_actual: cant,
          fecha_ingreso: nowIso,
          activo: true,
        })
      }
      return { data: { movimiento_id: mov.id, stock_anterior: anterior, stock_nuevo: nuevo, delta_stock: delta }, error: null }
    }

    case 'abrir_sesion_caja_transaccional': {
      const nuevaSesion = {
        id: randomUuid(),
        kiosco_id: ds.kiosco.id,
        usuario_id: ds.usuario.id,
        fecha_apertura: nowIso,
        fecha_cierre: null,
        monto_inicial: Number(args.p_monto_inicial) || 0,
        monto_final_esperado: Number(args.p_monto_inicial) || 0,
        monto_final_declarado: null,
        diferencia: null,
        total_ventas_efectivo: 0,
        total_ventas_digital: 0,
        estado: 'ABIERTA',
      }
      ds.tables.sesiones_caja.unshift(nuevaSesion)
      return { data: nuevaSesion, error: null }
    }

    case 'registrar_movimiento_caja_transaccional': {
      const mov = {
        id: (args.p_operacion_id as string | undefined) || randomUuid(),
        kiosco_id: ds.kiosco.id,
        sesion_caja_id: args.p_sesion_caja_id,
        usuario_id: ds.usuario.id,
        tipo: args.p_tipo,
        motivo: args.p_motivo,
        monto: Number(args.p_monto) || 0,
        descripcion: args.p_descripcion || '',
        fecha_hora: nowIso,
      }
      ds.tables.movimientos_caja.unshift(mov)
      return { data: mov, error: null }
    }

    case 'cerrar_sesion_caja_transaccional': {
      const sid = args.p_sesion_caja_id as string
      const sesion = ds.tables.sesiones_caja.find((s) => s.id === sid)
      if (!sesion) return { data: null, error: { message: 'Sesión no encontrada' } }
      const resumen = computeResumenCaja(ds, sid)
      const esperado = resumen?.efectivo_esperado_en_caja ?? sesion.monto_inicial
      const declarado = Number(args.p_monto_declarado) || 0
      Object.assign(sesion, {
        estado: 'CERRADA',
        fecha_cierre: nowIso,
        monto_final_esperado: esperado,
        monto_final_declarado: declarado,
        diferencia: declarado - esperado,
      })
      return { data: sesion, error: null }
    }

    case 'registrar_movimiento_cuenta_corriente_transaccional': {
      const cid = args.p_cliente_id as string
      const cli = ds.tables.clientes.find((c) => c.id === cid)
      if (!cli) return { data: null, error: { message: 'Cliente no encontrado' } }
      const monto = Number(args.p_monto) || 0
      const tipo = String(args.p_tipo || 'ABONO')
      const saldoAnterior = Number(cli.saldo_deudor) || 0
      const saldoNuevo = tipo === 'CARGO' ? saldoAnterior + monto : Math.max(0, saldoAnterior - monto)
      cli.saldo_deudor = saldoNuevo
      const mov = {
        id: (args.p_operacion_id as string | undefined) || randomUuid(),
        kiosco_id: ds.kiosco.id,
        cliente_id: cid,
        tipo,
        monto,
        saldo_resultante: saldoNuevo,
        medio_pago: args.p_medio_pago || 'EFECTIVO',
        descripcion: args.p_descripcion || '',
        fecha_hora: nowIso,
      }
      ds.tables.cuentas_corrientes.unshift(mov)
      return { data: { movimiento: mov, saldo_deudor: saldoNuevo }, error: null }
    }

    case 'guardar_proveedor_transaccional': {
      const pid = (args.p_proveedor_id as string | undefined) || randomUuid()
      const datos = (args.p_datos || {}) as Record<string, any>
      const idx = ds.tables.proveedores.findIndex((p) => p.id === pid)
      if (idx >= 0) {
        ds.tables.proveedores[idx] = { ...ds.tables.proveedores[idx], ...datos }
        return { data: ds.tables.proveedores[idx], error: null }
      }
      const nuevo = { id: pid, kiosco_id: ds.kiosco.id, activo: true, saldo_pendiente: 0, fecha_creacion: nowIso, ...datos }
      ds.tables.proveedores.push(nuevo)
      return { data: nuevo, error: null }
    }

    case 'operar_envases_atomico': {
      const sol = (args.p_solicitud || {}) as Record<string, any>
      const accion = String(sol.accion || '')
      if (accion === 'CREAR_TIPO' || accion === 'ACTUALIZAR_TIPO') {
        const tid = sol.tipoEnvaseId || randomUuid()
        const idx = ds.tables.tipos_envases.findIndex((t) => t.id === tid)
        if (idx >= 0) {
          ds.tables.tipos_envases[idx] = { ...ds.tables.tipos_envases[idx], ...sol }
          return { data: { ok: true, tipo: ds.tables.tipos_envases[idx] }, error: null }
        }
        const nuevo = {
          id: tid,
          kiosco_id: ds.kiosco.id,
          nombre: sol.nombre || 'Envase Retornable',
          precio: Number(sol.precio ?? sol.precioUnitario ?? 1500),
          stock_vacios: 0,
          saldo_pendiente: 0,
          activo: sol.activo ?? true,
        }
        ds.tables.tipos_envases.push(nuevo)
        return { data: { ok: true, tipo: nuevo }, error: null }
      }
      return { data: { ok: true, estado: 'CONFIRMADO' }, error: null }
    }

    case 'anular_venta_atomica': {
      const vid = args.p_venta_id as string
      const venta = ds.tables.ventas.find((v) => v.id === vid)
      if (!venta) return { data: null, error: { message: 'Venta no encontrada' } }
      venta.estado = 'ANULADA'
      for (const det of ds.tables.detalles_venta.filter((d) => d.venta_id === vid)) {
        const prod = ds.tables.productos.find((p) => p.id === det.producto_id)
        if (prod) prod.stock_actual = Number(((Number(prod.stock_actual) || 0) + (Number(det.cantidad) || 0)).toFixed(3))
      }
      return { data: { ok: true, venta_id: vid }, error: null }
    }

    case 'crear_ticket_soporte_transaccional': {
      const tk = {
        id: randomUuid(),
        kiosco_id: ds.kiosco.id,
        usuario_id: ds.usuario.id,
        tipo: args.p_tipo || 'CONSULTA',
        modulo: args.p_modulo || 'POS',
        mensaje: args.p_mensaje || '',
        estado: 'ABIERTO',
        fecha_creacion: nowIso,
      }
      ds.tables.tickets_soporte.unshift(tk)
      return { data: tk, error: null }
    }

    case 'actualizar_configuracion_kiosco_dueno': {
      const datos = (args.p_datos || {}) as Record<string, any>
      ds.kiosco = {
        ...ds.kiosco,
        ...datos,
      }
      if (ds.tables.kioscos[0]) {
        ds.tables.kioscos[0] = { ...ds.kiosco }
      }
      return { data: { success: true, kiosco: { ...ds.kiosco } }, error: null }
    }

    case 'cambiar_estado_empleado_comercio': {
      const uid = String(args.p_usuario_id || '')
      const u = ds.tables.usuarios.find((x) => x.id === uid)
      if (!u) return { data: null, error: { message: 'Usuario no encontrado' } }
      u.activo = Boolean(args.p_activo)
      return { data: { success: true, usuario: { ...u } }, error: null }
    }

    default:
      return { data: { ok: true }, error: null }
  }
}

export function createDemoRpcCall(name: string, args: Record<string, any> = {}): any {
  const builder: Record<string, any> = {
    setHeader: () => builder,
    then: (onFulfilled?: (v: any) => any, onRejected?: (e: any) => any) =>
      Promise.resolve()
        .then(() => executeDemoRpc(name, args))
        .then(onFulfilled, onRejected),
  }
  return builder
}

export async function invokeDemoEdgeFunction(
  name: string,
  options?: { body?: any; headers?: Record<string, string> }
): Promise<{ data: any; error: any }> {
  const ds = activeDataset
  if (!ds) return { data: null, error: { message: 'Demo inactiva' } }
  const body = options?.body || {}

  if (name === 'checkout-manual') {
    const ventaId = String(body.checkoutId || randomUuid()).toLowerCase()
    const kioscoId = String(body.kioscoId || ds.kiosco.id).toLowerCase()
    const fechaIso = new Date(String(body.fechaHora || new Date().toISOString())).toISOString()
    const total = Number(body.totalEsperado ?? body.total ?? 0)
    const sesionId = body.sesionCajaId || ds.tables.sesiones_caja.find((s) => s.estado === 'ABIERTA')?.id || null
    const lineas = Array.isArray(body.lineas) ? body.lineas : []
    const componentes = Array.isArray(body.componentesEsperados) ? body.componentesEsperados : []
    const subtotales = Array.isArray(body.subtotalesEsperados) ? body.subtotalesEsperados : []
    const pagos = Array.isArray(body.pagos) ? body.pagos : []

    const yaExiste = ds.tables.ventas.some((v) => v.id === ventaId)
    if (!yaExiste) {
      ds.tables.ventas.unshift({
        id: ventaId,
        kiosco_id: kioscoId,
        usuario_id: ds.usuario.id,
        sesion_caja_id: sesionId,
        fecha_hora: fechaIso,
        total,
        estado: 'COMPLETADA',
        notas: body.notas ?? null,
        sincronizado: true,
        afip_cae: null,
        afip_tipo_comprobante: null,
        afip_nro_comprobante: null,
      })

      lineas.forEach((ln: any, idx: number) => {
        const cant = Number(ln?.cantidad) || 1
        const unit = Number(ln?.precioUnitario ?? 0)
        const sub = Number(subtotales[idx] ?? Math.round(cant * unit))
        const pid = ln?.tipo === 'PRODUCTO' ? String(ln.productoId).toLowerCase() : null

        ds.tables.detalles_venta.push({
          id: randomUuid(),
          venta_id: ventaId,
          producto_id: pid,
          cantidad: cant,
          precio_unitario: unit,
          subtotal: sub,
          sin_envase: Boolean(ln?.sinEnvase),
          es_devolucion_envase: ln?.tipo === 'DEVOLUCION_ENVASE',
        })

        if (pid) {
          const comps = componentes.filter((c: any) => String(c.comboId).toLowerCase() === pid)
          const targets = comps.length > 0
            ? comps.map((c: any) => ({ id: String(c.productoId).toLowerCase(), qty: Number((cant * Number(c.cantidad)).toFixed(3)) }))
            : [{ id: pid, qty: cant }]

          for (const t of targets) {
            const prod = ds.tables.productos.find((p) => p.id === t.id)
            if (prod) {
              const ant = Number(prod.stock_actual) || 0
              const nuevo = Math.max(0, Number((ant - t.qty).toFixed(3)))
              prod.stock_actual = nuevo
              ds.tables.movimientos_stock.unshift({
                id: randomUuid(),
                kiosco_id: kioscoId,
                producto_id: prod.id,
                usuario_id: ds.usuario.id,
                tipo: 'EGRESO',
                cantidad: t.qty,
                delta_stock: Number((nuevo - ant).toFixed(3)),
                stock_anterior: ant,
                stock_nuevo: nuevo,
                motivo: 'VENTA',
                notas: `Ticket #${ventaId.slice(-6).toUpperCase()}`,
                fecha: fechaIso,
              })
            }
          }
        }
      })

      for (const pg of pagos) {
        const montoPesos = typeof pg.montoCentavos === 'number' ? Math.round(pg.montoCentavos / 100) : Number(pg.monto) || 0
        const medio = pg.medio || pg.medio_pago || 'EFECTIVO'
        ds.tables.pagos_venta.push({
          id: pg.id ? String(pg.id).toLowerCase() : randomUuid(),
          venta_id: ventaId,
          medio_pago: medio,
          monto: montoPesos,
        })
        if (medio === 'CUENTA_CORRIENTE' && body.clienteId && montoPesos > 0) {
          const cid = String(body.clienteId).toLowerCase()
          const cli = ds.tables.clientes.find((c) => c.id === cid)
          if (cli) {
            cli.saldo_deudor = Number(((Number(cli.saldo_deudor) || 0) + montoPesos).toFixed(2))
          }
        }
      }
    }

    // Construir respuesta exacta para validarResultadoCheckout (6 claves estrictas)
    const expectedProductIds = [...new Set(
      lineas.flatMap((ln: any) => {
        if (ln?.tipo !== 'PRODUCTO') return []
        const pid = String(ln.productoId).toLowerCase()
        const comps = componentes.filter((c: any) => String(c.comboId).toLowerCase() === pid)
        return comps.length > 0 ? comps.map((c: any) => String(c.productoId).toLowerCase()) : [pid]
      })
    )]

    const stockConfirmado = expectedProductIds.map((pid) => {
      const prod = ds.tables.productos.find((p) => p.id === pid)
      return {
        producto_id: pid,
        stock_actual: Math.max(0, Number((Number(prod?.stock_actual) || 0).toFixed(3))),
      }
    })

    const usaCuentaCorriente = pagos.some(
      (p: any) => (p.medio || p.medio_pago) === 'CUENTA_CORRIENTE' && Number(p.montoCentavos ?? p.monto ?? 0) > 0
    )
    let saldoCliente: number | null = null
    if (usaCuentaCorriente) {
      const cid = body.clienteId ? String(body.clienteId).toLowerCase() : ''
      const cli = ds.tables.clientes.find((c) => c.id === cid)
      saldoCliente = Number((Number(cli?.saldo_deudor) || 0).toFixed(2))
    }

    return {
      data: {
        venta_id: ventaId,
        kiosco_id: kioscoId,
        fecha_hora: fechaIso,
        total,
        stock: stockConfirmado,
        saldo_cliente: saldoCliente,
      },
      error: null,
    }
  }

  if (name === 'supervisor-pin') {
    const accion = String(body.accion || '')
    if (accion === 'ESTADO') {
      return { data: { configurado: true }, error: null }
    }
    if (accion === 'CONFIGURAR') {
      if (typeof body.pin === 'string' && /^[0-9]{4,6}$/.test(body.pin)) {
        ds.supervisorPin = body.pin
      }
      return { data: { estado: 'CONFIGURADO' }, error: null }
    }
    if (accion === 'AUTORIZAR_DESCUENTO') {
      const pin = String(body.pin || '').trim()
      if (pin !== ds.supervisorPin) {
        return { data: { estado: 'INVALIDO' }, error: null }
      }
      return {
        data: {
          estado: 'AUTORIZADO',
          autorizacionId: randomUuid(),
          venceEn: new Date(Date.now() + 5 * 60 * 1000).toISOString(),
        },
        error: null,
      }
    }
    return { data: { configurado: true }, error: null }
  }

  return {
    data: null,
    error: { message: 'Operación externa no habilitada en el modo efímero de demostración.' },
  }
}
