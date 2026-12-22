import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { AlPasoLogo } from '../components/ui/AlPasoLogo'
import { LegalDocumentsModal } from '../components/legal/LegalDocumentsModal'
import type { LegalTab } from '../data/legalDocuments'
import { useAuthStore } from '../stores/authStore'
import {
  DEMO_COMERCIOS,
  autenticarComercioDemo,
  obtenerLinkVentasWhatsApp,
  type DemoRubroId,
} from '../lib/demoComercios'
import toast from 'react-hot-toast'
import './LandingPage.css'

interface FeatureShowcaseItem {
  id: string
  etiqueta: string
  titulo: string
  descripcion: string
  urlVista: string
  metricas: { label: string; valor: string; tono: 'emerald' | 'crimson' | 'indigo' }[]
  renglones: { nombre: string; detalle: string; monto: string; badge?: string }[]
  pieEstado: string
}

const FEATURES_SHOWCASE: FeatureShowcaseItem[] = [
  {
    id: 'pos',
    etiqueta: 'Mostrador y Velocidad',
    titulo: 'Punto de Venta ágil con promos automáticas y modo sin internet',
    descripcion:
      'Escaneá con pistola USB, aplicá combos 2×1 o descuentos por volumen solos, dejá tickets en espera para otro cliente y seguí cobrando aunque se corte la fibra.',
    urlVista: 'alpasopos.com.ar/mostrador-pos',
    metricas: [
      { label: 'Ticket actual', valor: '$ 14.850', tono: 'indigo' },
      { label: 'Ahorro promos', valor: '-$ 2.200', tono: 'emerald' },
      { label: 'Estado red', valor: 'Offline Ready', tono: 'crimson' },
    ],
    renglones: [
      { nombre: '2× Alfajor Triple Chocolate', detalle: '7790040112201 · Promo 2×1 aplicada', monto: '$ 1.800', badge: '2×1' },
      { nombre: '3× Coca-Cola Retornable 2.25L', detalle: 'Con recepción de 3 envases vacíos', monto: '$ 8.400', badge: 'Envases OK' },
      { nombre: '1× Papel Higiénico Pack x4', detalle: 'Pago dividido: Efectivo + Mercado Pago', monto: '$ 4.650' },
    ],
    pieEstado: 'Lectora USB activa · F8 Confirmar y Cobrar · Impresión térmica 58/80mm',
  },
  {
    id: 'caja',
    etiqueta: 'Control de Efectivo',
    titulo: 'Turnos de cajeros, arqueo ciego y Cierre Z directo a tu WhatsApp',
    descripcion:
      'Separación exacta entre efectivo en cajón, Mercado Pago, transferencias, retiros del dueño y pagos a proveedores desde mostrador, con auditoría de diferencias.',
    urlVista: 'alpasopos.com.ar/caja-y-arqueo',
    metricas: [
      { label: 'Efectivo en cajón', valor: '$ 148.500', tono: 'emerald' },
      { label: 'Digital / QR / Transf.', valor: '$ 216.900', tono: 'indigo' },
      { label: 'Diferencia arqueo', valor: '$ 0 (Exacto)', tono: 'crimson' },
    ],
    renglones: [
      { nombre: 'Apertura de Turno Mañana', detalle: 'Cajero: Martín · Cambio inicial verificado', monto: '+$ 25.000', badge: 'Abierto' },
      { nombre: '64 Ventas confirmadas en turno', detalle: 'Efectivo $138.500 · Digital $216.900', monto: '+$ 355.400' },
      { nombre: 'Pago a Proveedor (Panadería)', detalle: 'Comprobante registrado en movimientos', monto: '-$ 15.000', badge: 'Egreso' },
    ],
    pieEstado: 'Arqueo Z térmico listo · Resumen enviado automáticamente al celular del Dueño',
  },
  {
    id: 'envases',
    etiqueta: 'Operatoria Argentina',
    titulo: 'Depósito de envases retornables y devoluciones auditadas con PIN',
    descripcion:
      'Controlá cuántos esqueletos y botellas vacías tenés en el local, descontalos del ticket en 1 clic con plantillas precargadas y protegé reintegros con PIN de supervisor.',
    urlVista: 'alpasopos.com.ar/deposito-envases',
    metricas: [
      { label: 'Vacíos en local', valor: '86 envases', tono: 'indigo' },
      { label: 'Cajones / Esqueletos', valor: '7 completos', tono: 'emerald' },
      { label: 'Seguridad caja', valor: 'PIN Supervisor', tono: 'crimson' },
    ],
    renglones: [
      { nombre: 'Coca-Cola Retornable 2L / 2.25L', detalle: '38 vacíos contados en depósito', monto: '$ 2.000 c/u', badge: 'Precargado' },
      { nombre: 'Cerveza Retornable 1L', detalle: '36 vacíos listos para reposición (3 cajones)', monto: '$ 1.000 c/u', badge: 'Precargado' },
      { nombre: 'Bidón de Agua Retornable 20L', detalle: '12 unidades en depósito', monto: '$ 4.000 c/u' },
    ],
    pieEstado: '9 plantillas argentinas listas para activar · Impacto exacto en caja y stock',
  },
  {
    id: 'stock',
    etiqueta: 'Rentabilidad y Precios',
    titulo: 'Subas masivas por inflación en %, lotes FEFO e importación Excel',
    descripcion:
      'Actualizá cientos de artículos por proveedor o categoría redondeando a $50 o $100 para no quedarte sin cambio chico, y recibí alertas antes de que venza mercadería.',
    urlVista: 'alpasopos.com.ar/catalogo-y-stock',
    metricas: [
      { label: 'Artículos afectados', valor: '184 prod.', tono: 'indigo' },
      { label: 'Ajuste aplicado', valor: '+12% ($100)', tono: 'crimson' },
      { label: 'Lotes críticos', valor: '3 alertas', tono: 'emerald' },
    ],
    renglones: [
      { nombre: 'Línea Bebidas y Gaseosas', detalle: 'Redondeo automático a múltiplos de $100', monto: '+12,0%', badge: 'En lote' },
      { nombre: 'Lácteos · Yogur Firme 190g', detalle: 'Lote L-408 · Vence en 6 días (priorizar venta)', monto: '14 u.', badge: 'FEFO' },
      { nombre: 'Importación Lista Mayorista.xlsx', detalle: 'Vista previa validada antes de impactar precios', monto: '420 filas' },
    ],
    pieEstado: 'Costos privados ocultos para cajeros · Historial auditado con motivo de cambio',
  },
  {
    id: 'arca',
    etiqueta: 'Cumplimiento Fiscal',
    titulo: 'Tickets internos (X) y Facturación Electrónica ARCA con CAE y QR',
    descripcion:
      'Operá con comprobantes internos ágiles o emití Factura C / A / B y Notas de Crédito asociadas directo contra Web Services oficiales de ARCA en formato A4 PDF y rollo térmico.',
    urlVista: 'alpasopos.com.ar/facturacion-arca',
    metricas: [
      { label: 'Comprobante', valor: 'Factura C (11)', tono: 'indigo' },
      { label: 'Estado CAE', valor: 'Autorizado', tono: 'emerald' },
      { label: 'Formato dual', valor: '58/80mm + A4', tono: 'crimson' },
    ],
    renglones: [
      { nombre: 'Factura C 00005-00000142', detalle: 'CAE 76519044281736 · QR oficial ARCA verificado', monto: '$ 18.500', badge: 'CAE OK' },
      { nombre: 'Conciliación automática WSFEv1', detalle: 'Sin duplicar numeración ante microcortes', monto: 'Verificado' },
      { nombre: 'Nota de Crédito C asociada', detalle: 'Reintegro atómico en caja y reposición de stock', monto: '1 clic', badge: 'CbteAsoc' },
    ],
    pieEstado: 'Custodia criptográfica aislada · Validación automática de umbral Consumidor Final',
  },
]

const POR_QUE_ELEGIRNOS = [
  {
    titulo: 'No se frena si cae internet',
    texto: 'Arquitectura Offline-First real: cobrás en efectivo sin pausa y todo sincroniza solo al volver la red.',
    icono: '⚡',
    gradIcono: 'bg-gradient-to-br from-rose-500 to-orange-500 text-white shadow-md shadow-rose-500/25',
    badge: 'Offline Real',
    badgeTone: 'bg-rose-50 text-rose-700 border-rose-200',
  },
  {
    titulo: 'Tu personal lo aprende hoy',
    texto: 'Pantallas limpias en 2 columnas sin scroll eterno, controles anti-error y letra adaptable al mostrador.',
    icono: '🎯',
    gradIcono: 'bg-gradient-to-br from-violet-600 to-indigo-600 text-white shadow-md shadow-violet-500/25',
    badge: 'Cero fricción',
    badgeTone: 'bg-violet-50 text-violet-700 border-violet-200',
  },
  {
    titulo: 'Cuidá tu margen y tu caja',
    texto: 'Costos ocultos al cajero, PIN de supervisor para descuentos o devoluciones y arqueo ciego de billetes.',
    icono: '🛡️',
    gradIcono: 'bg-gradient-to-br from-emerald-500 to-teal-600 text-white shadow-md shadow-emerald-500/25',
    badge: 'Caja blindada',
    badgeTone: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  },
  {
    titulo: 'Usá tu propia PC y ticketera',
    texto: 'Sin comprar hardware cerrado: corre en Windows/notebooks actuales con lectoras USB e impresoras 58/80mm.',
    icono: '🖨️',
    gradIcono: 'bg-gradient-to-br from-sky-500 to-blue-600 text-white shadow-md shadow-sky-500/25',
    badge: 'Plug & Play',
    badgeTone: 'bg-sky-50 text-sky-700 border-sky-200',
  },
]

const PASOS_CANVA_TIMELINE = [
  {
    paso: '01',
    titulo: 'Probás tu rubro en 1 clic',
    detalle: 'Entrás sin cuenta a cualquiera de los 4 comercios demo y probás ventas, caja y stock reales.',
    color: 'from-rose-500 to-pink-600',
  },
  {
    paso: '02',
    titulo: 'Importamos tu lista en minutos',
    detalle: 'Cargamos tu Excel actual o activamos el catálogo argentino precargado con tus márgenes.',
    color: 'from-violet-600 to-indigo-600',
  },
  {
    paso: '03',
    titulo: 'Salís vendiendo en el día',
    detalle: 'Conectás tu lectora USB y tu ticketera 58/80mm sobre tu propia PC, con soporte por WhatsApp.',
    color: 'from-emerald-500 to-teal-600',
  },
]

const RUBRO_VISUAL_THEMES: Record<
  DemoRubroId,
  { cardClass: string; iconBg: string; pillBg: string; accentText: string; checkColor: string }
> = {
  kiosco: {
    cardClass: 'lp-rubro-card-kiosco',
    iconBg: 'bg-gradient-to-br from-rose-500 to-orange-500 text-white shadow-md shadow-rose-500/25',
    pillBg: 'bg-rose-100 text-rose-700 border border-rose-200',
    accentText: 'text-rose-600',
    checkColor: 'text-rose-600',
  },
  libreria: {
    cardClass: 'lp-rubro-card-libreria',
    iconBg: 'bg-gradient-to-br from-blue-500 to-cyan-500 text-white shadow-md shadow-blue-500/25',
    pillBg: 'bg-blue-100 text-blue-700 border border-blue-200',
    accentText: 'text-blue-600',
    checkColor: 'text-blue-600',
  },
  veterinaria: {
    cardClass: 'lp-rubro-card-veterinaria',
    iconBg: 'bg-gradient-to-br from-emerald-500 to-teal-500 text-white shadow-md shadow-emerald-500/25',
    pillBg: 'bg-emerald-100 text-emerald-700 border border-emerald-200',
    accentText: 'text-emerald-600',
    checkColor: 'text-emerald-600',
  },
  bazar: {
    cardClass: 'lp-rubro-card-bazar',
    iconBg: 'bg-gradient-to-br from-violet-600 to-fuchsia-600 text-white shadow-md shadow-violet-500/25',
    pillBg: 'bg-violet-100 text-violet-700 border border-violet-200',
    accentText: 'text-violet-600',
    checkColor: 'text-violet-600',
  },
}

const EXTRAS_INCLUIDOS = [
  {
    titulo: 'Cuentas corrientes (Fiado)',
    detalle: 'Límite máximo por cliente, entregas parciales y estado de deuda al día.',
  },
  {
    titulo: 'Proveedores y remitos',
    detalle: 'Recepción de mercadería actualizando stock y control de saldos a pagar.',
  },
  {
    titulo: 'Supervisión desde tu celular',
    detalle: 'Consultá ventas en vivo, cierres de turno y balance mensual estés donde estés.',
  },
]

const FAQ_COMERCIAL = [
  {
    pregunta: '¿Qué pasa si se corta internet en medio de la hora pico?',
    respuesta:
      'Seguís escaneando y cobrando normalmente sin perder ninguna venta. AlPaso POS guarda las operaciones en una cola segura dentro del equipo del mostrador y las sincroniza automáticamente con la nube apenas regresa internet.',
  },
  {
    pregunta: '¿Sirve la lectora de códigos y la ticketera térmica que ya tengo?',
    respuesta:
      'Sí. Funciona con cualquier lectora de código de barras USB o inalámbrica estándar y con impresoras térmicas de 58mm u 80mm (tanto por comandos directos ESC/POS como mediante el diálogo de impresión de Windows).',
  },
  {
    pregunta: '¿Cuánto tardo en cargar mis productos y empezar a vender?',
    respuesta:
      'En menos de 10 minutos. Podés importar tu planilla Excel o CSV actual con vista previa, o activar el catálogo argentino precargado con códigos reales y actualizar precios por porcentaje.',
  },
  {
    pregunta: '¿Puedo empezar solo con tickets internos y sumar Facturación ARCA después?',
    respuesta:
      'Totalmente. Podés arrancar el primer día usando tickets internos (comprobante X) para ordenar caja y stock, y habilitar la delegación wsfe de ARCA cuando quieras emitir facturas electrónicas con CAE y QR.',
  },
  {
    pregunta: '¿Hay contratos de permanencia o costos ocultos de instalación?',
    respuesta:
      'No. El abono es mensual, sin permanencia mínima obligatoria, con actualizaciones incluidas y soporte directo por WhatsApp en español.',
  },
]

export function LandingPage() {
  const navigate = useNavigate()
  const cargarSesion = useAuthStore((s) => s.cargarSesion)
  const [demoCargando, setDemoCargando] = useState<DemoRubroId | null>(null)
  const [featureActivaIdx, setFeatureActivaIdx] = useState(0)
  const [faqAbiertaIdx, setFaqAbiertaIdx] = useState<number | null>(0)
  const [legalTabAbierta, setLegalTabAbierta] = useState<LegalTab | null>(null)

  const linkWhatsAppGeneral = obtenerLinkVentasWhatsApp()
  const featureActiva = FEATURES_SHOWCASE[featureActivaIdx] || FEATURES_SHOWCASE[0]

  const handleProbarDemo = async (demoId: DemoRubroId) => {
    if (demoCargando) return
    setDemoCargando(demoId)
    try {
      await autenticarComercioDemo(demoId, cargarSesion)
      navigate('/')
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : 'No se pudo abrir la demostración automática. Podés ingresar desde la pantalla de acceso.'
      )
      navigate('/ingresar')
    } finally {
      setDemoCargando(null)
    }
  }

  const scrollASeccion = (id: string) => {
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth' })
  }

  return (
    <div className="alpaso-landing min-h-screen flex flex-col">
      {/* Navbar cristal estilo SaaS Argentina */}
      <header className="alpaso-landing-navbar sticky top-0 z-30">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-17 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="bg-white rounded-xl px-2.5 py-1.5 border border-gray-200 shadow-2xs">
              <AlPasoLogo size="sm" />
            </div>
          </div>

          <nav className="hidden lg:flex items-center gap-7 text-sm font-medium text-[#4b5563]">
            <a
              href="#demos-interactivas"
              className="hover:text-[#111827] transition-colors inline-flex items-center gap-1.5"
            >
              <span>Comercios Demo</span>
              <span className="px-1.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider bg-[#ee3243] text-white">
                1 clic
              </span>
            </a>
            <a href="#funciones" className="hover:text-[#111827] transition-colors">
              Funcionalidades
            </a>
            <a href="#planes" className="hover:text-[#111827] transition-colors">
              Planes
            </a>
            <a href="#preguntas" className="hover:text-[#111827] transition-colors">
              Soporte y FAQ
            </a>
          </nav>

          <div className="flex items-center gap-2.5">
            <Link
              to="/ingresar"
              className="text-xs sm:text-sm font-semibold text-[#374151] hover:text-[#ee3243] px-2.5 py-2 transition-colors"
            >
              Ya soy cliente · Ingresar
            </Link>
            <button
              type="button"
              onClick={() => scrollASeccion('demos-interactivas')}
              className="lp-btn-primary px-4 py-2.5 text-xs sm:text-sm"
            >
              Probalo gratis
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1">
        {/* HERO 2 COLUMNAS ESTILO CANVA SAAS: MESH GRADIENT + STICKERS FLOTANTES + MOCKUP EN VIVO */}
        <section className="alpaso-landing-hero pt-10 pb-16 sm:pt-16 sm:pb-24 border-b border-[#e2e8f0]">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 relative z-10 grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
            {/* Columna izquierda: propuesta comercial llamativa */}
            <div className="lg:col-span-6 space-y-6">
              <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-white/90 border border-rose-200 shadow-xs">
                <span className="flex h-2.5 w-2.5 rounded-full bg-gradient-to-r from-[#ee3243] to-violet-600" />
                <span className="alpaso-landing-eyebrow">
                  ✨ POS & Gestión Comercial · Hecho para Argentina
                </span>
              </div>

              <h1 className="text-3xl sm:text-5xl font-extrabold tracking-tight text-[#0f172a] leading-[1.1]">
                El punto de venta rápido y vistoso que sigue cobrando{' '}
                <em className="alpaso-landing-accent">incluso sin internet.</em>
              </h1>

              <p className="text-base sm:text-lg text-[#475569] leading-relaxed max-w-xl">
                Pensado para el ritmo real de <strong>kioscos, librerías, veterinarias y bazares</strong>. Lectora USB, ticketera térmica, envases retornables, subas en % y Facturación ARCA listos desde el primer día.
              </p>

              {/* Tira visual rápida de rubros interactivos */}
              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                <span className="text-xs font-bold text-[#64748b] mr-1">Probá en 1 clic:</span>
                {DEMO_COMERCIOS.map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    disabled={demoCargando !== null}
                    onClick={() => void handleProbarDemo(d.id)}
                    className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white hover:bg-rose-50 border border-slate-200 hover:border-rose-300 text-xs font-bold text-slate-700 hover:text-rose-700 shadow-2xs transition-all cursor-pointer"
                  >
                    <span>{d.icono}</span>
                    <span>{d.rubroLabel}</span>
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => scrollASeccion('demos-interactivas')}
                  className="lp-btn-primary px-6 py-3.5 text-sm sm:text-base"
                >
                  Probar Demo Interactiva →
                </button>
                {linkWhatsAppGeneral ? (
                  <a
                    href={linkWhatsAppGeneral}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="lp-btn-outline px-6 py-3.5 text-sm sm:text-base"
                  >
                    Hablar por WhatsApp
                  </a>
                ) : (
                  <Link to="/ingresar" className="lp-btn-outline px-6 py-3.5 text-sm sm:text-base">
                    Ingresar al Sistema
                  </Link>
                )}
              </div>

              <div className="pt-4 border-t border-slate-200/80 flex flex-wrap items-center gap-2.5 text-xs font-bold">
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200">
                  <span>✓</span> Sin cuenta ni tarjeta
                </span>
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-violet-50 text-violet-800 border border-violet-200">
                  <span>✓</span> Ticketera 58/80mm + Lectora USB
                </span>
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-sky-50 text-sky-800 border border-sky-200">
                  <span>✓</span> ARCA CAE + QR Oficial
                </span>
              </div>
            </div>

            {/* Columna derecha: Mockup con Halo Multicolor + Stickers Flotantes estilo Canva */}
            <div className="lg:col-span-6 relative">
              {/* Sticker flotante superior: ARCA CAE */}
              <div className="hidden sm:flex alpaso-floating-pill px-3.5 py-2 items-center gap-2.5 absolute -top-5 right-5 z-20">
                <span className="w-7 h-7 rounded-lg bg-gradient-to-br from-emerald-500 to-teal-600 text-white flex items-center justify-center text-xs font-black">
                  ✓
                </span>
                <div className="leading-tight">
                  <p className="text-[11px] font-extrabold text-slate-900">Factura C + QR ARCA</p>
                  <p className="text-[10px] font-semibold text-emerald-600">CAE autorizado en 0.8 s</p>
                </div>
              </div>

              <div className="alpaso-browser-glow-wrap">
                <div className="alpaso-browser-frame">
                  <div className="alpaso-browser-chrome">
                    <div className="flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-full bg-[#ff5f57]" />
                      <span className="w-2.5 h-2.5 rounded-full bg-[#febc2e]" />
                      <span className="w-2.5 h-2.5 rounded-full bg-[#28c840]" />
                    </div>
                    <div className="flex-1 text-center">
                      <span className="inline-block px-3 py-0.5 rounded-md bg-white/10 text-[11px] font-mono text-slate-300">
                        alpasopos.com.ar · Turno Activo
                      </span>
                    </div>
                    <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-400/30">
                      Online + Offline
                    </span>
                  </div>

                  <div className="p-4 sm:p-5 bg-[#0b1120] text-white space-y-3.5">
                    <div className="grid grid-cols-3 gap-2.5">
                      <div className="rounded-xl bg-gradient-to-br from-violet-500/20 to-indigo-500/10 border border-violet-400/30 p-3">
                        <span className="text-[10px] uppercase tracking-wider text-violet-200 block font-semibold">
                          Total a cobrar
                        </span>
                        <span className="text-lg sm:text-xl font-extrabold text-white tabular-nums mt-0.5 block">
                          $ 14.850
                        </span>
                      </div>
                      <div className="rounded-xl bg-emerald-500/15 border border-emerald-400/30 p-3">
                        <span className="text-[10px] uppercase tracking-wider text-emerald-300 block font-semibold">
                          Promos + Envases
                        </span>
                        <span className="text-lg sm:text-xl font-extrabold text-emerald-300 tabular-nums mt-0.5 block">
                          -$ 4.200
                        </span>
                      </div>
                      <div className="rounded-xl bg-rose-500/20 border border-rose-400/35 p-3">
                        <span className="text-[10px] uppercase tracking-wider text-rose-200 block font-semibold">
                          Velocidad scan
                        </span>
                        <span className="text-lg sm:text-xl font-extrabold text-rose-200 tabular-nums mt-0.5 block">
                          &lt; 2 ms
                        </span>
                      </div>
                    </div>

                    <div className="rounded-xl bg-white/[0.05] border border-white/10 divide-y divide-white/10">
                      <div className="px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs">
                        <div>
                          <p className="font-bold text-slate-100">2× Alfajor Triple Chocolate</p>
                          <p className="text-[11px] text-emerald-300">Promo 2×1 aplicada automáticamente</p>
                        </div>
                        <span className="font-bold tabular-nums text-white">$ 1.800</span>
                      </div>
                      <div className="px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs">
                        <div>
                          <p className="font-bold text-slate-100">3× Coca-Cola Retornable 2.25L</p>
                          <p className="text-[11px] text-sky-300">3 envases vacíos recibidos en mostrador</p>
                        </div>
                        <span className="font-bold tabular-nums text-white">$ 8.400</span>
                      </div>
                      <div className="px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs">
                        <div>
                          <p className="font-bold text-slate-100">1× Yerba Mate 1 Kg</p>
                          <p className="text-[11px] text-slate-400">Stock actualizado en vivo · Quedan 18 u.</p>
                        </div>
                        <span className="font-bold tabular-nums text-white">$ 4.650</span>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-3 pt-1">
                      <span className="text-[11px] text-slate-300">
                        Probá este mismo mostrador ahora sin registrarte:
                      </span>
                      <button
                        type="button"
                        disabled={demoCargando !== null}
                        onClick={() => void handleProbarDemo('kiosco')}
                        className="lp-btn-primary px-4 py-2 text-xs shrink-0"
                      >
                        {demoCargando === 'kiosco' ? 'Abriendo...' : 'Abrir Kiosco Demo →'}
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              {/* Sticker flotante inferior: Arqueo Z a WhatsApp */}
              <div className="hidden sm:flex alpaso-floating-pill px-3.5 py-2 items-center gap-2.5 absolute -bottom-5 left-5 z-20">
                <span className="w-7 h-7 rounded-lg bg-gradient-to-br from-violet-600 to-fuchsia-600 text-white flex items-center justify-center text-sm">
                  📲
                </span>
                <div className="leading-tight">
                  <p className="text-[11px] font-extrabold text-slate-900">Cierre Z al WhatsApp del Dueño</p>
                  <p className="text-[10px] font-semibold text-violet-600">Caja exacta · Sin diferencias</p>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* BANDA OSCURA DE MÉTRICAS Y CONFIANZA (ESTILO .stats-band) */}
        <section className="alpaso-landing-dark-band py-12 sm:py-14">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 relative z-10">
            <p className="text-center text-[11px] font-bold uppercase tracking-[0.16em] text-white/55 mb-8">
              Ingeniería preparada para trabajo intensivo de mostrador
            </p>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-6 lg:gap-0 lg:divide-x lg:divide-white/15 text-center">
              <div className="px-4">
                <p className="text-3xl sm:text-4xl font-extrabold tracking-tight tabular-nums text-white">
                  <span className="text-[#ee3243]">100</span>%
                </p>
                <p className="text-xs sm:text-sm text-white/70 mt-1.5">
                  Operativo en efectivo aunque se corte internet
                </p>
              </div>
              <div className="px-4">
                <p className="text-3xl sm:text-4xl font-extrabold tracking-tight tabular-nums text-white">
                  <span className="text-[#ee3243]">4</span> rubros
                </p>
                <p className="text-xs sm:text-sm text-white/70 mt-1.5">
                  Demos en vivo listas para probar en 1 clic
                </p>
              </div>
              <div className="px-4">
                <p className="text-3xl sm:text-4xl font-extrabold tracking-tight tabular-nums text-white">
                  <span className="text-[#ee3243]">10</span> min
                </p>
                <p className="text-xs sm:text-sm text-white/70 mt-1.5">
                  Alta asistida con catálogo inicial y ticketera lista
                </p>
              </div>
              <div className="px-4">
                <p className="text-3xl sm:text-4xl font-extrabold tracking-tight tabular-nums text-white">
                  58<span className="text-[#ee3243]">/</span>80mm
                </p>
                <p className="text-xs sm:text-sm text-white/70 mt-1.5">
                  Impresión térmica directa ESC/POS y PDF A4 ARCA
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* 4 COMERCIOS DE DEMOSTRACIÓN EN VIVO */}
        <section id="demos-interactivas" className="py-16 sm:py-20 bg-[#ffffff] scroll-mt-16">
          <div className="max-w-6xl mx-auto px-4 sm:px-6">
            <div className="text-center max-w-2xl mx-auto space-y-2.5 mb-12">
              <span className="alpaso-landing-eyebrow">Comercios de demostración en vivo</span>
              <h2 className="text-2xl sm:text-4xl font-extrabold tracking-tight text-[#111827]">
                Elegí tu rubro y probá el sistema <em className="alpaso-landing-accent">ahora mismo</em>
              </h2>
              <p className="text-sm sm:text-base text-[#4b5563]">
                Sin usuario, sin contraseña visible ni tarjeta. Entrás directo con productos, precios y caja abierta para cobrar, crear artículos o probar aumentos en %; al cerrar la pestaña o ventana, tus datos de prueba se borran solos.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
              {DEMO_COMERCIOS.map((demo) => {
                const cargandoEste = demoCargando === demo.id
                const theme = RUBRO_VISUAL_THEMES[demo.id]
                return (
                  <div
                    key={demo.id}
                    className={`alpaso-landing-card ${theme.cardClass} p-6 flex flex-col justify-between gap-5`}
                  >
                    <div className="space-y-3.5">
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`w-12 h-12 rounded-2xl ${theme.iconBg} flex items-center justify-center text-2xl`}
                          aria-hidden="true"
                        >
                          {demo.icono}
                        </span>
                        <span className={`text-[10px] font-extrabold uppercase tracking-wider px-2.5 py-1 rounded-full ${theme.pillBg}`}>
                          Sin cuenta · 1 clic
                        </span>
                      </div>

                      <div>
                        <h3 className="text-lg font-extrabold text-[#0f172a]">{demo.rubroLabel}</h3>
                        <p className={`text-sm font-extrabold ${theme.accentText}`}>{demo.nombreComercio}</p>
                      </div>

                      <p className="text-xs sm:text-sm text-[#475569] leading-relaxed">
                        {demo.resumen}
                      </p>

                      <ul className="space-y-1.5 pt-2.5 border-t border-slate-200/70">
                        {demo.destacados.map((tag) => (
                          <li
                            key={tag}
                            className="text-xs font-semibold text-[#334155] flex items-center gap-2"
                          >
                            <span className={`${theme.checkColor} font-extrabold`}>✓</span>
                            <span>{tag}</span>
                          </li>
                        ))}
                      </ul>
                    </div>

                    <button
                      type="button"
                      disabled={demoCargando !== null}
                      onClick={() => void handleProbarDemo(demo.id)}
                      className="lp-btn-primary w-full py-2.5 px-4 text-xs sm:text-sm"
                    >
                      {cargandoEste ? 'Abriendo comercio...' : `Entrar a ${demo.rubroLabel}`}
                    </button>
                  </div>
                )
              })}
            </div>

            {/* TIRA DE 3 PASOS ESTILO CANVA PROCESS CARDS */}
            <div className="mt-14 pt-12 border-t border-slate-200/80">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                {PASOS_CANVA_TIMELINE.map((st) => (
                  <div
                    key={st.paso}
                    className="rounded-2xl bg-[#f8fafc] border border-slate-200/90 p-5 flex items-start gap-4"
                  >
                    <span
                      className={`w-10 h-10 rounded-xl bg-gradient-to-br ${st.color} text-white font-black text-sm flex items-center justify-center shrink-0 shadow-sm`}
                    >
                      {st.paso}
                    </span>
                    <div>
                      <h4 className="text-sm sm:text-base font-extrabold text-[#0f172a]">{st.titulo}</h4>
                      <p className="text-xs text-[#475569] mt-1 leading-relaxed">{st.detalle}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* POR QUÉ ELEGIRNOS (BENTO CARDS VIBRANTES ESTILO CANVA) */}
        <section className="py-16 sm:py-20 bg-[#f8fafc] border-y border-[#e2e8f0]">
          <div className="max-w-6xl mx-auto px-4 sm:px-6">
            <div className="max-w-2xl space-y-2 mb-10">
              <span className="alpaso-landing-eyebrow">Por qué nos eligen los comercios</span>
              <h2 className="text-2xl sm:text-4xl font-extrabold tracking-tight text-[#0f172a]">
                Menos planillas sueltas, <em className="alpaso-landing-accent">más control real</em>
              </h2>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
              {POR_QUE_ELEGIRNOS.map((item) => (
                <div key={item.titulo} className="alpaso-landing-card p-6 space-y-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`w-12 h-12 rounded-2xl ${item.gradIcono} flex items-center justify-center text-xl font-bold`}
                      aria-hidden="true"
                    >
                      {item.icono}
                    </span>
                    <span className={`text-[10px] font-extrabold uppercase tracking-wider px-2.5 py-1 rounded-full border ${item.badgeTone}`}>
                      {item.badge}
                    </span>
                  </div>
                  <h3 className="text-base font-extrabold text-[#0f172a]">{item.titulo}</h3>
                  <p className="text-xs sm:text-sm text-[#475569] leading-relaxed">{item.texto}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* SHOWCASE INTERACTIVO DE FUNCIONALIDADES (SPLIT ASIMÉTRICO + BROWSER FRAME) */}
        <section id="funciones" className="py-16 sm:py-20 bg-[#ffffff] scroll-mt-16">
          <div className="max-w-6xl mx-auto px-4 sm:px-6">
            <div className="max-w-2xl space-y-2 mb-12">
              <span className="alpaso-landing-eyebrow">Funcionalidades principales</span>
              <h2 className="text-2xl sm:text-4xl font-extrabold tracking-tight text-[#111827]">
                Todo lo que necesitás para manejar tu negocio{' '}
                <em className="alpaso-landing-accent">de punta a punta</em>
              </h2>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-start">
              {/* Izquierda: Browser Frame dinámico con halo multicolor */}
              <div className="lg:col-span-7">
                <div className="alpaso-browser-glow-wrap">
                <div className="alpaso-browser-frame">
                  <div className="alpaso-browser-chrome">
                    <div className="flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-full bg-[#ff5f57]" />
                      <span className="w-2.5 h-2.5 rounded-full bg-[#febc2e]" />
                      <span className="w-2.5 h-2.5 rounded-full bg-[#28c840]" />
                    </div>
                    <div className="flex-1 text-center">
                      <span className="inline-block px-3 py-0.5 rounded-md bg-white/10 text-[11px] font-mono text-slate-300">
                        {featureActiva.urlVista}
                      </span>
                    </div>
                    <span className="text-[10px] font-bold uppercase tracking-wider text-rose-300">
                      {featureActiva.etiqueta}
                    </span>
                  </div>

                  <div className="p-5 sm:p-6 bg-[#0f172a] text-white space-y-4">
                    <div>
                      <h3 className="text-base sm:text-lg font-bold text-white">
                        {featureActiva.titulo}
                      </h3>
                      <p className="text-xs sm:text-sm text-slate-300 mt-1 leading-relaxed">
                        {featureActiva.descripcion}
                      </p>
                    </div>

                    <div className="grid grid-cols-3 gap-2.5">
                      {featureActiva.metricas.map((m) => (
                        <div
                          key={m.label}
                          className={`rounded-xl p-3 border ${
                            m.tono === 'emerald'
                              ? 'bg-emerald-500/10 border-emerald-400/25 text-emerald-200'
                              : m.tono === 'crimson'
                              ? 'bg-[#ee3243]/15 border-[#ee3243]/35 text-rose-200'
                              : 'bg-white/5 border-white/10 text-white'
                          }`}
                        >
                          <span className="text-[10px] uppercase tracking-wider opacity-80 block">
                            {m.label}
                          </span>
                          <span className="text-sm sm:text-base font-extrabold tabular-nums mt-0.5 block">
                            {m.valor}
                          </span>
                        </div>
                      ))}
                    </div>

                    <div className="rounded-xl bg-white/[0.04] border border-white/10 divide-y divide-white/10">
                      {featureActiva.renglones.map((r) => (
                        <div
                          key={r.nombre}
                          className="px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-bold text-slate-100">{r.nombre}</span>
                              {r.badge && (
                                <span className="px-1.5 py-0.2 rounded text-[10px] font-bold bg-[#ee3243]/25 text-rose-200 border border-[#ee3243]/40">
                                  {r.badge}
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] text-slate-400 truncate mt-0.5">{r.detalle}</p>
                          </div>
                          <span className="font-bold tabular-nums text-white shrink-0">
                            {r.monto}
                          </span>
                        </div>
                      ))}
                    </div>

                    <div className="text-[11px] text-slate-400 flex items-center justify-between gap-2 pt-1">
                      <span>{featureActiva.pieEstado}</span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          aria-label="Módulo anterior"
                          onClick={() =>
                            setFeatureActivaIdx(
                              (prev) => (prev - 1 + FEATURES_SHOWCASE.length) % FEATURES_SHOWCASE.length
                            )
                          }
                          className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-white text-xs font-bold cursor-pointer"
                        >
                          ←
                        </button>
                        <button
                          type="button"
                          aria-label="Siguiente módulo"
                          onClick={() =>
                            setFeatureActivaIdx((prev) => (prev + 1) % FEATURES_SHOWCASE.length)
                          }
                          className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-white text-xs font-bold cursor-pointer"
                        >
                          →
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
                </div>
              </div>

              {/* Derecha: Lista vertical de tarjetas interactivas estilo Canva */}
              <div className="lg:col-span-5 space-y-2" role="tablist" aria-label="Módulos del sistema">
                {FEATURES_SHOWCASE.map((f, idx) => {
                  const activa = idx === featureActivaIdx
                  return (
                    <button
                      key={f.id}
                      type="button"
                      role="tab"
                      aria-selected={activa}
                      onClick={() => setFeatureActivaIdx(idx)}
                      className={`lp-feat-tab ${activa ? 'is-active' : ''}`}
                    >
                      <span
                        className={`text-[11px] font-extrabold uppercase tracking-wider block ${
                          activa ? 'text-[#ee3243]' : 'text-[#6b7280]'
                        }`}
                      >
                        0{idx + 1} · {f.etiqueta}
                      </span>
                      <span className="text-sm sm:text-base font-bold text-[#111827] block mt-0.5">
                        {f.titulo}
                      </span>
                      {activa && (
                        <span className="text-xs text-[#4b5563] leading-relaxed block mt-1.5">
                          {f.descripcion}
                        </span>
                      )}
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Y además... */}
            <div className="mt-12 pt-10 border-t border-[#e5e7eb]">
              <p className="text-xs font-extrabold uppercase tracking-wider text-[#6b7280] mb-4">
                Y además incluido en tu operatoria diaria:
              </p>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {EXTRAS_INCLUIDOS.map((ex) => (
                  <div
                    key={ex.titulo}
                    className="rounded-2xl border border-dashed border-[#d1d5db] p-4 flex items-start gap-3 bg-[#f9fafb]"
                  >
                    <span className="w-8 h-8 rounded-lg bg-[#fef2f2] text-[#ee3243] font-extrabold text-sm flex items-center justify-center shrink-0">
                      +
                    </span>
                    <div>
                      <h4 className="text-sm font-bold text-[#111827]">{ex.titulo}</h4>
                      <p className="text-xs text-[#4b5563] mt-0.5 leading-relaxed">{ex.detalle}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* BANDA OSCURA GLASSMORPHISM: HARDWARE Y ARCA */}
        <section className="alpaso-landing-dark-band py-16 sm:py-20">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 relative z-10">
            <div className="alpaso-landing-glass-card p-6 sm:p-10 grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
              <div className="lg:col-span-7 space-y-3">
                <span className="alpaso-landing-eyebrow-light">Integración directa con tu mostrador</span>
                <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-white">
                  Conectá tu lectora, tu ticketera térmica y facturá con ARCA sin vueltas
                </h2>
                <p className="text-sm text-white/75 leading-relaxed">
                  AlPaso POS se instala como aplicación de escritorio (PWA) en segundos sobre Chrome o Edge y conversa directo con tus periféricos actuales y con los Web Services oficiales de ARCA.
                </p>
              </div>

              <div className="lg:col-span-5 flex flex-wrap gap-2">
                {[
                  'Lectora de Barras USB / Bluetooth',
                  'Ticketera Térmica 58mm y 80mm',
                  'Cajón de Dinero RJ11',
                  'Códigos Pesables de Balanza',
                  'ARCA Factura A / B / C y NC',
                  'Importación y Respaldo Excel',
                ].map((chip) => (
                  <span
                    key={chip}
                    className="px-3 py-2 rounded-xl bg-white/[0.07] border border-white/15 text-xs font-semibold text-white/90"
                  >
                    {chip}
                  </span>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* PLANES Y MODALIDADES (3 COLUMNAS CON HALO ROJO EN DESTACADO) */}
        <section id="planes" className="py-16 sm:py-20 bg-[#ffffff] scroll-mt-16">
          <div className="max-w-6xl mx-auto px-4 sm:px-6">
            <div className="text-center max-w-2xl mx-auto space-y-2.5 mb-14">
              <span className="alpaso-landing-eyebrow">Planes simples y transparentes</span>
              <h2 className="text-2xl sm:text-4xl font-extrabold tracking-tight text-[#111827]">
                Elegí cómo empezar, <em className="alpaso-landing-accent">sin letra chica</em>
              </h2>
              <p className="text-sm sm:text-base text-[#4b5563]">
                Te ayudamos a dejar el comercio funcionando en el día sobre tus propios equipos.
              </p>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-stretch">
              {/* Plan 1: Demo Gratis */}
              <div className="alpaso-landing-pricing-card p-7 flex flex-col justify-between gap-6">
                <div className="space-y-4">
                  <div>
                    <h3 className="text-lg font-extrabold text-[#111827]">Demostración en Vivo</h3>
                    <p className="text-xs text-[#6b7280] mt-1">
                      Probá los 4 rubros reales ahora mismo desde tu navegador.
                    </p>
                  </div>
                  <div className="py-2">
                    <span className="text-3xl font-extrabold text-[#111827] tracking-tight">
                      Gratis
                    </span>
                    <span className="text-xs text-[#6b7280] block mt-1">
                      Acceso inmediato en 1 clic
                    </span>
                  </div>
                  <ul className="divide-y divide-[#f3f4f6] text-xs sm:text-sm text-[#374151]">
                    <li className="py-2.5 flex items-center gap-2">
                      <span className="text-[#ee3243] font-extrabold">✓</span> 4 comercios demo con stock cargado
                    </li>
                    <li className="py-2.5 flex items-center gap-2">
                      <span className="text-[#ee3243] font-extrabold">✓</span> Prueba de mostrador, promos y caja
                    </li>
                    <li className="py-2.5 flex items-center gap-2">
                      <span className="text-[#ee3243] font-extrabold">✓</span> Vista de reportes, envases y lotes
                    </li>
                    <li className="py-2.5 flex items-center gap-2 text-[#9ca3af]">
                      <span>×</span> Datos propios permanentes
                    </li>
                    <li className="py-2.5 flex items-center gap-2 text-[#9ca3af]">
                      <span>×</span> Emisión fiscal ARCA propia
                    </li>
                  </ul>
                </div>

                <div className="space-y-2">
                  <button
                    type="button"
                    onClick={() => scrollASeccion('demos-interactivas')}
                    className="lp-btn-outline w-full py-3 px-4 text-sm"
                  >
                    Probar Demo Gratis
                  </button>
                  <p className="text-[11px] text-center text-[#9ca3af]">
                    Sin registrarse · Sin tarjeta
                  </p>
                </div>
              </div>

              {/* Plan 2: Comercio Esencial */}
              <div className="alpaso-landing-pricing-card p-7 flex flex-col justify-between gap-6">
                <div className="space-y-4">
                  <div>
                    <h3 className="text-lg font-extrabold text-[#111827]">Comercio Esencial</h3>
                    <p className="text-xs text-[#6b7280] mt-1">
                      Ideal para ordenar ventas, stock, caja diaria y fiados desde el primer día.
                    </p>
                  </div>
                  <div className="py-2">
                    <span className="text-2xl font-extrabold text-[#111827] tracking-tight">
                      Abono Mensual
                    </span>
                    <span className="text-xs text-[#6b7280] block mt-1">
                      Alta asistida en 10 minutos
                    </span>
                  </div>
                  <ul className="divide-y divide-[#f3f4f6] text-xs sm:text-sm text-[#374151]">
                    <li className="py-2.5 flex items-center gap-2">
                      <span className="text-[#ee3243] font-extrabold">✓</span> Punto de Venta + Modo Offline
                    </li>
                    <li className="py-2.5 flex items-center gap-2">
                      <span className="text-[#ee3243] font-extrabold">✓</span> Catálogo, subas en % e importación Excel
                    </li>
                    <li className="py-2.5 flex items-center gap-2">
                      <span className="text-[#ee3243] font-extrabold">✓</span> Caja, turnos y Arqueo Z térmico 58/80mm
                    </li>
                    <li className="py-2.5 flex items-center gap-2">
                      <span className="text-[#ee3243] font-extrabold">✓</span> Clientes (fiado) y Proveedores
                    </li>
                    <li className="py-2.5 flex items-center gap-2 text-[#9ca3af]">
                      <span>×</span> Facturación Electrónica ARCA
                    </li>
                  </ul>
                </div>

                <div className="space-y-2">
                  {linkWhatsAppGeneral ? (
                    <a
                      href={obtenerLinkVentasWhatsApp(
                        'Hola! Quiero consultar el valor mensual y activar el plan "Comercio Esencial" de AlPaso POS.'
                      )}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="lp-btn-outline w-full py-3 px-4 text-sm"
                    >
                      Consultar Plan Esencial
                    </a>
                  ) : (
                    <button
                      type="button"
                      onClick={() => scrollASeccion('demos-interactivas')}
                      className="lp-btn-outline w-full py-3 px-4 text-sm"
                    >
                      Probar Sistema
                    </button>
                  )}
                  <p className="text-[11px] text-center text-[#9ca3af]">
                    Soporte por WhatsApp incluido
                  </p>
                </div>
              </div>

              {/* Plan 3: Destacado con halo rojo */}
              <div className="alpaso-landing-pricing-card is-featured p-7 flex flex-col justify-between gap-6">
                <span className="alpaso-landing-featured-badge">Más elegido</span>
                <div className="space-y-4">
                  <div>
                    <h3 className="text-lg font-extrabold text-[#111827]">
                      Comercio Completo + ARCA
                    </h3>
                    <p className="text-xs text-[#6b7280] mt-1">
                      Para negocios con cajeros, envases retornables, vencimientos y facturación fiscal.
                    </p>
                  </div>
                  <div className="py-2">
                    <span className="text-2xl font-extrabold text-[#111827] tracking-tight">
                      Todo Incluido
                    </span>
                    <span className="text-xs text-[#ee3243] font-bold block mt-1">
                      Puesta en marcha completa asistida
                    </span>
                  </div>
                  <ul className="divide-y divide-[#f3f4f6] text-xs sm:text-sm text-[#374151]">
                    <li className="py-2.5 flex items-center gap-2">
                      <span className="text-[#ee3243] font-extrabold">✓</span> Todo lo incluido en Comercio Esencial
                    </li>
                    <li className="py-2.5 flex items-center gap-2">
                      <span className="text-[#ee3243] font-extrabold">✓</span> Dueño, Cajeros y PIN de Supervisor
                    </li>
                    <li className="py-2.5 flex items-center gap-2">
                      <span className="text-[#ee3243] font-extrabold">✓</span> Envases Retornables y Devoluciones
                    </li>
                    <li className="py-2.5 flex items-center gap-2">
                      <span className="text-[#ee3243] font-extrabold">✓</span> Lotes, Vencimientos y Balance Contable
                    </li>
                    <li className="py-2.5 flex items-center gap-2">
                      <span className="text-[#ee3243] font-extrabold">✓</span> Facturación Electrónica ARCA (CAE + QR)
                    </li>
                  </ul>
                </div>

                <div className="space-y-2">
                  {linkWhatsAppGeneral ? (
                    <a
                      href={obtenerLinkVentasWhatsApp(
                        'Hola! Quiero activar el plan "Comercio Completo + ARCA" de AlPaso POS para mi negocio.'
                      )}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="lp-btn-primary w-full py-3 px-4 text-sm"
                    >
                      Solicitar Alta Ahora
                    </a>
                  ) : (
                    <button
                      type="button"
                      onClick={() => scrollASeccion('demos-interactivas')}
                      className="lp-btn-primary w-full py-3 px-4 text-sm"
                    >
                      Probar Demo Completa
                    </button>
                  )}
                  <p className="text-[11px] text-center text-[#6b7280]">
                    Sin permanencia mínima · Cancelás cuando querés
                  </p>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* PREGUNTAS FRECUENTES EN ACORDEÓN CON + ROTATORIO #ee3243 */}
        <section id="preguntas" className="py-16 sm:py-20 bg-[#f9fafb] border-t border-[#e5e7eb] scroll-mt-16">
          <div className="max-w-3xl mx-auto px-4 sm:px-6">
            <div className="text-center space-y-2 mb-10">
              <span className="alpaso-landing-eyebrow">Preguntas frecuentes</span>
              <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-[#111827]">
                Resolvé tus dudas antes de empezar
              </h2>
            </div>

            <div className="bg-white rounded-2xl border border-[#e5e7eb] px-6 divide-y divide-[#e5e7eb] shadow-2xs">
              {FAQ_COMERCIAL.map((f, idx) => {
                const abierta = faqAbiertaIdx === idx
                return (
                  <div key={f.pregunta} className="py-4">
                    <button
                      type="button"
                      aria-expanded={abierta}
                      onClick={() => setFaqAbiertaIdx(abierta ? null : idx)}
                      className="w-full flex items-center justify-between gap-4 text-left cursor-pointer bg-transparent border-0 p-0"
                    >
                      <span className="text-sm sm:text-base font-bold text-[#111827]">
                        {f.pregunta}
                      </span>
                      <span
                        className={`text-xl font-bold text-[#ee3243] shrink-0 transition-transform duration-150 ${
                          abierta ? 'rotate-45' : ''
                        }`}
                        aria-hidden="true"
                      >
                        +
                      </span>
                    </button>
                    {abierta && (
                      <p className="text-xs sm:text-sm text-[#4b5563] leading-relaxed mt-2.5 pr-6">
                        {f.respuesta}
                      </p>
                    )}
                  </div>
                )
              })}
            </div>
          </div>
        </section>

        {/* BANDA FINAL CTA CON GLOW CARMESÍ */}
        <section className="alpaso-landing-dark-band py-16 sm:py-20">
          <div className="max-w-3xl mx-auto px-4 sm:px-6 text-center relative z-10 space-y-5">
            <span className="alpaso-landing-eyebrow-light">Empezá hoy mismo</span>
            <h2 className="text-2xl sm:text-4xl font-extrabold tracking-tight text-white">
              Ordená tu mostrador en 10 minutos y cobrá con tranquilidad
            </h2>
            <p className="text-sm sm:text-base text-white/75 max-w-xl mx-auto leading-relaxed">
              Probá cualquiera de los 4 comercios de demostración ahora o escribinos para dejar configurado el tuyo hoy mismo.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
              <button
                type="button"
                onClick={() => scrollASeccion('demos-interactivas')}
                className="lp-btn-white px-6 py-3.5 text-sm sm:text-base"
              >
                Probar Comercios Demo
              </button>
              {linkWhatsAppGeneral && (
                <a
                  href={linkWhatsAppGeneral}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="lp-btn-primary px-6 py-3.5 text-sm sm:text-base"
                >
                  Consultar por WhatsApp
                </a>
              )}
            </div>
          </div>
        </section>
      </main>

      {/* FOOTER PROFUNDO #0a0f1e EN 4 COLUMNAS */}
      <footer className="bg-[#0a0f1e] text-[#94a3b8] py-12 px-4 sm:px-6 border-t border-white/10">
        <div className="max-w-6xl mx-auto grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-8 pb-8 border-b border-white/10">
          <div className="space-y-3">
            <div className="inline-block bg-white rounded-2xl px-3 py-2">
              <AlPasoLogo size="sm" />
            </div>
            <p className="text-xs leading-relaxed text-[#94a3b8]">
              Software de punto de venta, control de caja, stock y facturación electrónica diseñado en Argentina por JBP Studios.
            </p>
          </div>

          <div className="space-y-2 text-xs">
            <h4 className="text-[11px] font-extrabold uppercase tracking-wider text-[#e2e8f0]">
              Demostraciones
            </h4>
            <ul className="space-y-1.5">
              {DEMO_COMERCIOS.map((d) => (
                <li key={d.id}>
                  <button
                    type="button"
                    onClick={() => void handleProbarDemo(d.id)}
                    className="hover:text-white transition-colors cursor-pointer bg-transparent border-0 p-0 text-left text-[#94a3b8]"
                  >
                    {d.icono} {d.rubroLabel} · {d.nombreComercio}
                  </button>
                </li>
              ))}
            </ul>
          </div>

          <div className="space-y-2 text-xs">
            <h4 className="text-[11px] font-extrabold uppercase tracking-wider text-[#e2e8f0]">
              Producto
            </h4>
            <ul className="space-y-1.5">
              <li>
                <a href="#funciones" className="hover:text-white transition-colors">
                  Funcionalidades
                </a>
              </li>
              <li>
                <a href="#planes" className="hover:text-white transition-colors">
                  Planes y Modalidades
                </a>
              </li>
              <li>
                <a href="#preguntas" className="hover:text-white transition-colors">
                  Preguntas Frecuentes
                </a>
              </li>
              <li>
                <Link to="/ingresar" className="hover:text-white transition-colors font-semibold text-white">
                  Acceso Clientes
                </Link>
              </li>
            </ul>
          </div>

          <div className="space-y-2 text-xs">
            <h4 className="text-[11px] font-extrabold uppercase tracking-wider text-[#e2e8f0]">
              Legal y Privacidad
            </h4>
            <ul className="space-y-1.5">
              <li>
                <button
                  type="button"
                  onClick={() => setLegalTabAbierta('terminos')}
                  className="hover:text-white transition-colors cursor-pointer bg-transparent border-0 p-0 text-[#94a3b8]"
                >
                  Términos y Condiciones
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => setLegalTabAbierta('privacidad')}
                  className="hover:text-white transition-colors cursor-pointer bg-transparent border-0 p-0 text-[#94a3b8]"
                >
                  Política de Privacidad (Ley 25.326)
                </button>
              </li>
            </ul>
          </div>
        </div>

        <div className="max-w-6xl mx-auto pt-6 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-[#64748b]">
          <p>© {new Date().getFullYear()} AlPaso POS · JBP Studios. Todos los derechos reservados.</p>
          <p>República Argentina · Protección de Datos Personales Ley N° 25.326</p>
        </div>
      </footer>

      {/* Botón flotante WhatsApp (#25D366) si hay teléfono configurado */}
      {linkWhatsAppGeneral && (
        <a
          href={linkWhatsAppGeneral}
          target="_blank"
          rel="noopener noreferrer"
          aria-label="Consultar por WhatsApp"
          title="Consultar por WhatsApp"
          className="alpaso-wa-float"
        >
          <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M20.52 3.48A11.82 11.82 0 0 0 12.07 0C5.53 0 .2 5.33.2 11.87c0 2.09.55 4.13 1.59 5.93L0 24l6.37-1.67a11.84 11.84 0 0 0 5.7 1.45h.01c6.54 0 11.87-5.33 11.87-11.87 0-3.17-1.23-6.15-3.43-8.43ZM12.08 21.78h-.01a9.86 9.86 0 0 1-5.03-1.38l-.36-.21-3.78.99 1.01-3.68-.24-.38a9.85 9.85 0 0 1-1.51-5.25c0-5.44 4.43-9.87 9.88-9.87 2.64 0 5.12 1.03 6.98 2.9a9.81 9.81 0 0 1 2.89 6.98c0 5.45-4.43 9.9-9.83 9.9Zm5.41-7.4c-.3-.15-1.76-.87-2.03-.97-.27-.1-.47-.15-.67.15-.2.3-.77.97-.95 1.17-.17.2-.35.22-.65.07-.3-.15-1.26-.46-2.4-1.48-.89-.79-1.49-1.77-1.66-2.07-.17-.3-.02-.46.13-.61.13-.13.3-.35.45-.52.15-.17.2-.3.3-.5.1-.2.05-.37-.02-.52-.08-.15-.67-1.61-.92-2.21-.24-.58-.49-.5-.67-.51h-.57c-.2 0-.52.07-.79.37-.27.3-1.04 1.02-1.04 2.48s1.07 2.88 1.22 3.08c.15.2 2.1 3.2 5.08 4.49.71.31 1.26.49 1.69.63.71.23 1.36.2 1.87.12.57-.09 1.76-.72 2.01-1.41.25-.69.25-1.29.17-1.41-.07-.12-.27-.2-.57-.35Z" />
          </svg>
        </a>
      )}

      <LegalDocumentsModal
        isOpen={legalTabAbierta !== null}
        initialTab={legalTabAbierta ?? 'terminos'}
        onClose={() => setLegalTabAbierta(null)}
      />
    </div>
  )
}
