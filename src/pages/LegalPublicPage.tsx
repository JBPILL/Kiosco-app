import { Link } from 'react-router-dom'
import { AlPasoLogo } from '../components/ui/AlPasoLogo'
import { Button } from '../components/ui/Button'
import {
  LEGAL_DOCS_META,
  PRIVACIDAD_SECCIONES,
  TERMINOS_SECCIONES,
  type LegalTab,
} from '../data/legalDocuments'

interface LegalPublicPageProps {
  tipo: LegalTab
}

export function LegalPublicPage({ tipo }: LegalPublicPageProps) {
  const esTerminos = tipo === 'terminos'
  const secciones = esTerminos ? TERMINOS_SECCIONES : PRIVACIDAD_SECCIONES
  const titulo = esTerminos ? 'Términos y Condiciones de Uso' : 'Política de Privacidad y Protección de Datos'

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-900 text-gray-900 dark:text-gray-100 py-8 px-4 sm:px-6">
      <div className="max-w-4xl mx-auto space-y-6">
        <header className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-2xl p-5 shadow-xs">
          <div className="flex items-center gap-3">
            <AlPasoLogo size="sm" />
            <div>
              <h1 className="text-lg sm:text-xl font-bold tracking-tight">{titulo}</h1>
              <p className="text-xs text-gray-500 dark:text-gray-400">
                {LEGAL_DOCS_META.producto} · {LEGAL_DOCS_META.prestador} · Versión {LEGAL_DOCS_META.version} ({LEGAL_DOCS_META.ultimaActualizacion})
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Link
              to={esTerminos ? '/privacidad' : '/terminos'}
              className="text-xs font-semibold text-indigo-700 dark:text-indigo-300 hover:underline px-2 py-1"
            >
              {esTerminos ? 'Ver Política de Privacidad' : 'Ver Términos y Condiciones'}
            </Link>
            <Link to="/">
              <Button variant="secondary" size="sm">
                Volver a AlPaso POS
              </Button>
            </Link>
          </div>
        </header>

        <main className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {secciones.map((sec) => (
            <section
              key={sec.id}
              className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-2xl p-5 shadow-xs space-y-2"
            >
              <h2 className="text-sm font-bold text-gray-900 dark:text-gray-100">{sec.titulo}</h2>
              {sec.parrafos.map((p, idx) => (
                <p key={idx} className="text-xs sm:text-sm text-gray-600 dark:text-gray-300 leading-relaxed">
                  {p}
                </p>
              ))}
            </section>
          ))}
        </main>

        <footer className="text-center text-xs text-gray-500 dark:text-gray-400 pb-6">
          {LEGAL_DOCS_META.producto} ({LEGAL_DOCS_META.prestador}) · {LEGAL_DOCS_META.jurisdiccion} · Ley N° 25.326
        </footer>
      </div>
    </div>
  )
}
