import { useState } from 'react'
import { Modal } from '../ui/Modal'
import { Button } from '../ui/Button'
import {
  LEGAL_DOCS_META,
  PRIVACIDAD_SECCIONES,
  TERMINOS_SECCIONES,
  type LegalTab,
} from '../../data/legalDocuments'

interface LegalDocumentsModalProps {
  isOpen: boolean
  onClose: () => void
  initialTab?: LegalTab
}

export function LegalDocumentsModal({
  isOpen,
  onClose,
  initialTab = 'terminos',
}: LegalDocumentsModalProps) {
  const [tab, setTab] = useState<LegalTab>(initialTab)
  const [prevInitialTab, setPrevInitialTab] = useState<LegalTab>(initialTab)

  if (initialTab !== prevInitialTab) {
    setPrevInitialTab(initialTab)
    setTab(initialTab)
  }

  const secciones = tab === 'terminos' ? TERMINOS_SECCIONES : PRIVACIDAD_SECCIONES

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Documentación Legal"
      subtitle={`${LEGAL_DOCS_META.producto} (${LEGAL_DOCS_META.prestador}) · Versión ${LEGAL_DOCS_META.version} · Actualización ${LEGAL_DOCS_META.ultimaActualizacion}`}
      size="2xl"
      adaptive
      maxWidthRem={64}
      footer={
        <div className="flex items-center justify-between gap-3 w-full">
          <span className="text-[11px] text-gray-500 dark:text-gray-400">
            Jurisdicción: {LEGAL_DOCS_META.jurisdiccion} · Ley N° 25.326
          </span>
          <Button variant="secondary" size="sm" onClick={onClose}>
            Cerrar
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-3 min-h-0">
        {/* Selector de documento */}
        <div
          role="tablist"
          aria-label="Documentos legales"
          className="inline-flex self-start p-1 rounded-xl bg-gray-100 dark:bg-gray-900/70 border border-gray-200 dark:border-gray-700 gap-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'terminos'}
            onClick={() => setTab('terminos')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
              tab === 'terminos'
                ? 'bg-white dark:bg-gray-800 text-indigo-700 dark:text-indigo-300 shadow-2xs border border-indigo-200 dark:border-indigo-700/70'
                : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-gray-200'
            }`}
          >
            Términos y Condiciones
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'privacidad'}
            onClick={() => setTab('privacidad')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
              tab === 'privacidad'
                ? 'bg-white dark:bg-gray-800 text-indigo-700 dark:text-indigo-300 shadow-2xs border border-indigo-200 dark:border-indigo-700/70'
                : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-gray-200'
            }`}
          >
            Política de Privacidad
          </button>
        </div>

        {/* Contenido scrolleable en 2 columnas en desktop para lectura ágil */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 overflow-y-auto max-h-[60vh] pr-1">
          {secciones.map((sec) => (
            <section
              key={sec.id}
              className="rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50/70 dark:bg-gray-900/40 p-3.5 space-y-1.5"
            >
              <h3 className="text-xs font-bold text-gray-900 dark:text-gray-100">
                {sec.titulo}
              </h3>
              {sec.parrafos.map((p, idx) => (
                <p key={idx} className="text-xs text-gray-600 dark:text-gray-300 leading-relaxed">
                  {p}
                </p>
              ))}
            </section>
          ))}
        </div>
      </div>
    </Modal>
  )
}
