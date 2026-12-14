// Preparado para Hito 1 (ARCA Producción); flags ARCA_PROD_* cerrados por defecto.
// Pineado estrictamente a PRODUCCION (lllkjnqpltnwvxzphncr). No desplegar sin gate aprobado.
import { createFiscalProductionHttpHandler } from '../_shared/fiscalProductionHttp.ts'
import { createFiscalProductionSupabaseAdmin } from '../_shared/fiscalSupabaseAdmin.ts'
import { readSupabaseSecretKey } from '../_shared/supabaseApiKeys.ts'

Deno.serve(createFiscalProductionHttpHandler({
  readSecret: (name) => Deno.env.get(name),
  createAdmin: (url) => {
    const key = readSupabaseSecretKey()
    if (!key) throw new Error('FISCAL_SERVICIO_PRIVADO_NO_DISPONIBLE')
    return createFiscalProductionSupabaseAdmin(url, key, fetch)
  },
  fetcher: fetch,
}))
