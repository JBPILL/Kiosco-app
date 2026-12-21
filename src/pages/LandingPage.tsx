import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { AlPasoLogo } from '../components/ui/AlPasoLogo'
import { Button } from '../components/ui/Button'
import { ThemeToggle } from '../components/ui/ThemeToggle'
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

const PILARES_SISTEMA = [
  {
    titulo: 'Cobro ultrarrápido y sin cortes',
    descripcion:
      'Pensado para hora pico con lectora USB, atajos de teclado, tickets en espera y continuidad Offline-First si se corta internet.',
  },
  {
    titulo: 'Caja ciega, turnos y Arqueo Z',
    descripcion:
      'Control exacto de efectivo, Mercado Pago, transferencias, retiros, gastos a proveedores y envío de cierre al dueño por WhatsApp.',
  },
  {
    titulo: 'Envases retornables y devoluciones',
    descripcion:
      'Depósito de vacíos, descuento directo en el ticket, plantillas listas de bebidas argentinas y devoluciones auditadas con PIN.',
  },
  {
    titulo: 'Stock, lotes y vencimientos',
    descripcion:
      'Alertas de reposición, conteo físico rápido, valuación de mercadería al costo y seguimiento FEFO de productos perecederos.',
  },
  {
    titulo: 'Aumentos masivos por inflación',
    descripcion:
      'Actualizá precios por categoría, proveedor o catálogo completo con redondeo inteligente a múltiplos de $50 o $100 e importación Excel.',
  },
  {
    titulo: 'Preparado para Facturación ARCA',
    descripcion:
      'Emití tickets internos (X) en 58mm/80mm o habilitá Factura y Nota de Crédito electrónica con CAE y QR oficial de ARCA.',
  },
]

const PLANES_COMERCIALES = [
  {
    nombre: 'Comercio Esencial',
    etiqueta: 'Ideal para empezar ordenado',
    descripcion: 'Todo lo necesario para cobrar rápido, controlar la caja diaria y tener tu stock al día.',
    incluye: [
      'Punto de Venta (POS) + Modo Offline',
      'Catálogo, aumentos en % e importación Excel',
      'Control de Caja, turnos y Arqueo Z térmico',
      'Clientes con cuenta corriente (fiado) y Proveedores',
      'Soporte directo por WhatsApp',
    ],
    destacado: false,
  },
  {
    nombre: 'Comercio Completo + ARCA',
    etiqueta: 'Más elegido por kioscos y almacenes',
    descripcion: 'Para negocios con empleados, envases retornables, perecederos y facturación electrónica.',
    incluye: [
      'Todo lo incluido en Comercio Esencial',
      'Múltiples usuarios (Dueño, Cajeros y PIN Supervisor)',
      'Gestión completa de Envases Retornables y Devoluciones',
      'Control de Lotes, Vencimientos y Reportes Contables',
      'Módulo de Facturación Electrónica ARCA (CAE + QR)',
    ],
    destacado: true,
  },
]

const FAQ_COMERCIAL = [
  {
    pregunta: '¿Qué pasa si se corta internet en medio de una venta?',
    respuesta:
      'Seguís vendiendo y cobrando normalmente. AlPaso POS guarda las operaciones de forma segura en la computadora del mostrador y sincroniza automáticamente apenas vuelve la conexión.',
  },
  {
    pregunta: '¿Funciona con mi lectora de códigos y mi impresora térmica actual?',
    respuesta:
      'Sí. Es compatible con cualquier lectora de código de barras USB o inalámbrica estándar y con impresoras térmicas de 58mm y 80mm (tanto por impresión directa ESC/POS USB como por driver de Windows).',
  },
  {
    pregunta: '¿Tengo que cargar todos los productos uno por uno?',
    respuesta:
      'No. Podés importar tu lista actual desde Excel/CSV en segundos o activar el catálogo precargado de productos argentinos con códigos de barras reales y ajustar tus precios en bloque.',
  },
  {
    pregunta: '¿Puedo ver las ventas y cierres desde mi celular aunque no esté en el local?',
    respuesta:
      'Sí. Al estar sincronizado en la nube, como Dueño podés revisar ventas en vivo, cierres de turno, stock crítico y balance mensual desde tu celular o notebook en cualquier momento.',
  },
]

export function LandingPage() {
  const navigate = useNavigate()
  const login = useAuthStore((s) => s.login)
  const cargarSesion = useAuthStore((s) => s.cargarSesion)
  const [demoCargando, setDemoCargando] = useState<DemoRubroId | null>(null)
  const [legalTabAbierta, setLegalTabAbierta] = useState<LegalTab | null>(null)

  const linkWhatsAppGeneral = obtenerLinkVentasWhatsApp()

  const handleProbarDemo = async (demoId: DemoRubroId) => {
    if (demoCargando) return
    setDemoCargando(demoId)
    try {
      await autenticarComercioDemo(demoId, login, cargarSesion)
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

  const scrollADemos = () => {
    document.getElementById('demos-interactivas')?.scrollIntoView({ behavior: 'smooth' })
  }

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-900 text-gray-900 dark:text-gray-100 flex flex-col">
      {/* Barra superior comercial */}
      <header className="sticky top-0 z-30 bg-gray-50/95 dark:bg-gray-900/95 backdrop-blur-xs border-b border-gray-200 dark:border-gray-800">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <AlPasoLogo size="sm" />
            <span className="hidden md:inline-block text-xs font-semibold text-gray-500 dark:text-gray-400 border-l border-gray-300 dark:border-gray-700 pl-3">
              Punto de Venta y Gestión para Comercios
            </span>
          </div>

          <nav className="hidden lg:flex items-center gap-6 text-xs font-semibold text-gray-600 dark:text-gray-300">
            <a href="#demos-interactivas" className="hover:text-indigo-700 dark:hover:text-indigo-300">
              Comercios Demo
            </a>
            <a href="#funciones" className="hover:text-indigo-700 dark:hover:text-indigo-300">
              Funciones
            </a>
            <a href="#planes" className="hover:text-indigo-700 dark:hover:text-indigo-300">
              Planes
            </a>
            <a href="#preguntas" className="hover:text-indigo-700 dark:hover:text-indigo-300">
              Preguntas Frecuentes
            </a>
          </nav>

          <div className="flex items-center gap-2">
            <ThemeToggle size="sm" />
            <Link to="/ingresar">
              <Button variant="secondary" size="sm">
                Ya soy cliente · Ingresar
              </Button>
            </Link>
          </div>
        </div>
      </header>

      <main className="flex-1">
        {/* Hero principal */}
        <section className="max-w-6xl mx-auto px-4 sm:px-6 pt-10 pb-12 sm:pt-14 sm:pb-16">
          <div className="bg-white dark:bg-gray-800 rounded-3xl border border-gray-200 dark:border-gray-700 p-6 sm:p-10 shadow-md dark:shadow-black/20">
            <div className="max-w-3xl space-y-5">
              <div className="inline-flex flex-wrap items-center gap-2">
                <span className="px-3 py-1 rounded-full text-xs font-bold bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                  Operación continua aún sin internet
                </span>
                <span className="px-3 py-1 rounded-full text-xs font-bold bg-indigo-50 dark:bg-indigo-950/60 text-indigo-800 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800">
                  Diseñado para mostradores de Argentina
                </span>
              </div>

              <h1 className="text-2xl sm:text-4xl font-extrabold tracking-tight text-gray-900 dark:text-gray-100 leading-tight">
                Cobrá en segundos, controlá tu caja al centavo y olvidate del cuaderno.
              </h1>

              <p className="text-sm sm:text-base text-gray-600 dark:text-gray-300 leading-relaxed">
                <strong>AlPaso POS</strong> une punto de venta rápido con lectora, control de turnos de cajeros, stock, envases retornables, cuentas corrientes y facturación electrónica ARCA en una interfaz clara que cualquier empleado aprende en 10 minutos.
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <Button variant="primary" size="lg" onClick={scrollADemos}>
                  Probar Demo en vivo (1 clic)
                </Button>
                {linkWhatsAppGeneral ? (
                  <a href={linkWhatsAppGeneral} target="_blank" rel="noopener noreferrer">
                    <Button variant="success" size="lg" type="button">
                      Consultar por WhatsApp
                    </Button>
                  </a>
                ) : (
                  <Link to="/ingresar">
                    <Button variant="secondary" size="lg">
                      Ingresar al Sistema
                    </Button>
                  </Link>
                )}
              </div>
            </div>
          </div>
        </section>

        {/* Selector de los 4 Comercios de Demostración */}
        <section id="demos-interactivas" className="max-w-6xl mx-auto px-4 sm:px-6 pb-14 scroll-mt-20">
          <div className="space-y-2 mb-6">
            <span className="text-xs font-bold uppercase tracking-wider text-indigo-700 dark:text-indigo-300">
              Demostración interactiva inmediata
            </span>
            <h2 className="text-xl sm:text-2xl font-bold text-gray-900 dark:text-gray-100">
              Elegí tu rubro y probá el mostrador real ahora mismo
            </h2>
            <p className="text-xs sm:text-sm text-gray-600 dark:text-gray-400">
              Sin formularios ni tarjetas. Tocá cualquiera de los 4 comercios de demostración para entrar directo con productos, precios y caja listos para vender.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {DEMO_COMERCIOS.map((demo) => {
              const cargandoEste = demoCargando === demo.id
              return (
                <div
                  key={demo.id}
                  className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-200 dark:border-gray-700 p-5 shadow-xs hover:border-indigo-300 dark:hover:border-indigo-600 transition-all flex flex-col justify-between gap-4"
                >
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-2xl" aria-hidden="true">
                        {demo.icono}
                      </span>
                      <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-300">
                        Demo en vivo
                      </span>
                    </div>

                    <div>
                      <h3 className="text-base font-bold text-gray-900 dark:text-gray-100">
                        {demo.rubroLabel}
                      </h3>
                      <p className="text-xs font-semibold text-indigo-700 dark:text-indigo-300">
                        {demo.nombreComercio}
                      </p>
                    </div>

                    <p className="text-xs text-gray-600 dark:text-gray-300 leading-relaxed">
                      {demo.resumen}
                    </p>

                    <div className="flex flex-wrap gap-1 pt-1">
                      {demo.destacados.map((tag) => (
                        <span
                          key={tag}
                          className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-gray-50 dark:bg-gray-900/60 border border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-300"
                        >
                          {tag}
                        </span>
                      ))}
                    </div>
                  </div>

                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    fullWidth
                    loading={cargandoEste}
                    disabled={demoCargando !== null}
                    onClick={() => void handleProbarDemo(demo.id)}
                  >
                    {cargandoEste ? 'Abriendo comercio...' : `Entrar a ${demo.rubroLabel}`}
                  </Button>
                </div>
              )
            })}
          </div>
        </section>

        {/* 6 Pilares Funcionales */}
        <section id="funciones" className="max-w-6xl mx-auto px-4 sm:px-6 pb-14 scroll-mt-20">
          <div className="space-y-2 mb-6">
            <span className="text-xs font-bold uppercase tracking-wider text-indigo-700 dark:text-indigo-300">
              Todo resuelto en una sola pantalla
            </span>
            <h2 className="text-xl sm:text-2xl font-bold text-gray-900 dark:text-gray-100">
              Hecho para los problemas reales del comercio diario
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {PILARES_SISTEMA.map((pilar) => (
              <div
                key={pilar.titulo}
                className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-200 dark:border-gray-700 p-5 shadow-xs space-y-2"
              >
                <h3 className="text-sm sm:text-base font-bold text-gray-900 dark:text-gray-100">
                  {pilar.titulo}
                </h3>
                <p className="text-xs sm:text-sm text-gray-600 dark:text-gray-300 leading-relaxed">
                  {pilar.descripcion}
                </p>
              </div>
            ))}
          </div>
        </section>

        {/* Planes Comerciales */}
        <section id="planes" className="max-w-6xl mx-auto px-4 sm:px-6 pb-14 scroll-mt-20">
          <div className="space-y-2 mb-6">
            <span className="text-xs font-bold uppercase tracking-wider text-indigo-700 dark:text-indigo-300">
              Implementación en el día
            </span>
            <h2 className="text-xl sm:text-2xl font-bold text-gray-900 dark:text-gray-100">
              Modalidades claras, sin contratos atados ni equipos propietarios
            </h2>
            <p className="text-xs sm:text-sm text-gray-600 dark:text-gray-400">
              Te entregamos el comercio configurado y listo para vender en 10 minutos sobre tu propia PC o notebook.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {PLANES_COMERCIALES.map((plan) => {
              const linkPlan = obtenerLinkVentasWhatsApp(
                `Hola! Quiero consultar el precio actual y activar el plan "${plan.nombre}" de AlPaso POS.`
              )
              return (
                <div
                  key={plan.nombre}
                  className={`rounded-2xl border p-6 bg-white dark:bg-gray-800 shadow-xs flex flex-col justify-between gap-5 ${
                    plan.destacado
                      ? 'border-indigo-300 dark:border-indigo-600 ring-1 ring-indigo-300/60 dark:ring-indigo-700/60'
                      : 'border-gray-200 dark:border-gray-700'
                  }`}
                >
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <h3 className="text-lg font-bold text-gray-900 dark:text-gray-100">
                        {plan.nombre}
                      </h3>
                      <span
                        className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full border ${
                          plan.destacado
                            ? 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-800 dark:text-indigo-300 border-indigo-200 dark:border-indigo-700'
                            : 'bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-300 border-gray-200 dark:border-gray-600'
                        }`}
                      >
                        {plan.etiqueta}
                      </span>
                    </div>

                    <p className="text-xs sm:text-sm text-gray-600 dark:text-gray-300 leading-relaxed">
                      {plan.descripcion}
                    </p>

                    <ul className="space-y-2 pt-2 text-xs sm:text-sm text-gray-700 dark:text-gray-200">
                      {plan.incluye.map((item) => (
                        <li key={item} className="flex items-start gap-2">
                          <span className="text-emerald-600 dark:text-emerald-400 font-bold">✓</span>
                          <span>{item}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className="flex flex-wrap gap-2 pt-2 border-t border-gray-100 dark:border-gray-700">
                    {linkPlan ? (
                      <a href={linkPlan} target="_blank" rel="noopener noreferrer" className="flex-1">
                        <Button variant={plan.destacado ? 'primary' : 'secondary'} fullWidth>
                          Solicitar alta por WhatsApp
                        </Button>
                      </a>
                    ) : (
                      <Button
                        variant={plan.destacado ? 'primary' : 'secondary'}
                        fullWidth
                        onClick={scrollADemos}
                      >
                        Probar Demo Ahora
                      </Button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        </section>

        {/* Preguntas frecuentes */}
        <section id="preguntas" className="max-w-6xl mx-auto px-4 sm:px-6 pb-16 scroll-mt-20">
          <h2 className="text-xl sm:text-2xl font-bold text-gray-900 dark:text-gray-100 mb-5">
            Preguntas frecuentes antes de empezar
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {FAQ_COMERCIAL.map((f) => (
              <div
                key={f.pregunta}
                className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-200 dark:border-gray-700 p-5 shadow-xs space-y-1.5"
              >
                <h3 className="text-sm font-bold text-gray-900 dark:text-gray-100">
                  {f.pregunta}
                </h3>
                <p className="text-xs sm:text-sm text-gray-600 dark:text-gray-300 leading-relaxed">
                  {f.respuesta}
                </p>
              </div>
            ))}
          </div>
        </section>
      </main>

      {/* Pie legal y comercial */}
      <footer className="border-t border-gray-200 dark:border-gray-800 bg-white/80 dark:bg-gray-900/80 py-6 px-4 sm:px-6">
        <div className="max-w-6xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-gray-500 dark:text-gray-400">
          <p>AlPaso POS · JBP Studios · Sistema de gestión comercial para Argentina</p>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => setLegalTabAbierta('terminos')}
              className="hover:text-indigo-600 dark:hover:text-indigo-300 underline underline-offset-2 cursor-pointer"
            >
              Términos y Condiciones
            </button>
            <span aria-hidden="true">·</span>
            <button
              type="button"
              onClick={() => setLegalTabAbierta('privacidad')}
              className="hover:text-indigo-600 dark:hover:text-indigo-300 underline underline-offset-2 cursor-pointer"
            >
              Política de Privacidad
            </button>
            <span aria-hidden="true">·</span>
            <Link
              to="/ingresar"
              className="font-semibold text-indigo-700 dark:text-indigo-300 hover:underline"
            >
              Acceso Clientes
            </Link>
          </div>
        </div>
      </footer>

      <LegalDocumentsModal
        isOpen={legalTabAbierta !== null}
        initialTab={legalTabAbierta ?? 'terminos'}
        onClose={() => setLegalTabAbierta(null)}
      />
    </div>
  )
}
