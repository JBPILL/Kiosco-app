import { useState } from 'react'
import { useAuthStore } from '../../stores/authStore'
import { useConfigAdminStore } from '../../stores/configAdminStore'
import {
  DEMO_COMERCIOS,
  autenticarComercioDemo,
  obtenerDemoPorEmail,
  obtenerLinkVentasWhatsApp,
  type DemoRubroId,
} from '../../lib/demoComercios'
import toast from 'react-hot-toast'

export function DemoModeBanner() {
  const usuario = useAuthStore((s) => s.usuario)
  const login = useAuthStore((s) => s.login)
  const logout = useAuthStore((s) => s.logout)
  const cargarSesion = useAuthStore((s) => s.cargarSesion)
  const whatsappSoporte = useConfigAdminStore((s) => s.config.whatsapp_soporte)
  const [cambiandoId, setCambiandoId] = useState<DemoRubroId | null>(null)

  const demoActual = obtenerDemoPorEmail(usuario?.email)
  if (!demoActual) return null

  const linkVentas = obtenerLinkVentasWhatsApp(
    `Hola! Estoy probando la demo "${demoActual.rubroLabel} ${demoActual.nombreComercio}" en AlPaso POS y quiero activarlo para mi negocio.`,
    whatsappSoporte
  )

  const handleCambiarRubro = async (nuevoId: DemoRubroId) => {
    if (nuevoId === demoActual.id || cambiandoId) return
    setCambiandoId(nuevoId)
    try {
      await logout()
      await autenticarComercioDemo(nuevoId, login, cargarSesion)
      const destino = DEMO_COMERCIOS.find((d) => d.id === nuevoId)
      toast.success(`Cambiaste a la demo: ${destino?.rubroLabel} ${destino?.nombreComercio}`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo cambiar de comercio demo')
    } finally {
      setCambiandoId(null)
    }
  }

  return (
    <div
      role="region"
      aria-label="Modo demostración activo"
      className="bg-amber-50/95 dark:bg-amber-950/50 border-b border-amber-200 dark:border-amber-800/70 px-3 sm:px-4 py-1.5 flex flex-wrap items-center justify-between gap-2 text-xs flex-shrink-0 z-20"
    >
      <div className="flex flex-wrap items-center gap-2 min-w-0">
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-bold text-[11px] bg-amber-200/80 dark:bg-amber-900/80 text-amber-900 dark:text-amber-200 border border-amber-300 dark:border-amber-700">
          Modo Demo · {demoActual.icono} {demoActual.rubroLabel} {demoActual.nombreComercio}
        </span>
        <span className="hidden xl:inline text-amber-800/90 dark:text-amber-200/80 text-[11px]">
          Datos ficticios de prueba (las opciones críticas de cuenta están protegidas).
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <span className="hidden sm:inline text-[11px] font-medium text-amber-800 dark:text-amber-300 mr-0.5">
          Probar otro rubro:
        </span>
        {DEMO_COMERCIOS.map((item) => {
          const activo = item.id === demoActual.id
          return (
            <button
              key={item.id}
              type="button"
              disabled={activo || cambiandoId !== null}
              onClick={() => void handleCambiarRubro(item.id)}
              className={`px-2 py-0.5 rounded-lg text-[11px] font-bold border transition-all ${
                activo
                  ? 'bg-white dark:bg-gray-800 border-amber-400 dark:border-amber-600 text-amber-900 dark:text-amber-200 cursor-default'
                  : 'bg-amber-100/60 hover:bg-white dark:bg-gray-800/60 dark:hover:bg-gray-800 border-amber-300/80 dark:border-amber-700/70 text-amber-900 dark:text-amber-200 cursor-pointer'
              }`}
            >
              {cambiandoId === item.id ? '...' : `${item.icono} ${item.rubroLabel}`}
            </button>
          )
        })}

        {linkVentas && (
          <a
            href={linkVentas}
            target="_blank"
            rel="noopener noreferrer"
            className="ml-1 px-2.5 py-1 rounded-lg font-bold text-[11px] border border-emerald-300 dark:border-emerald-700 bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/60 dark:hover:bg-emerald-900/70 text-emerald-800 dark:text-emerald-200 transition-colors"
          >
            Quiero este sistema
          </a>
        )}
      </div>
    </div>
  )
}
