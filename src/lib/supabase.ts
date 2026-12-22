import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import {
  createDemoRpcCall,
  createDemoTableQuery,
  deactivateEphemeralDemo,
  getActiveDemoContext,
  invokeDemoEdgeFunction,
  isEphemeralDemoActive,
} from './demoSandboxEngine'

const supabaseUrl =
  import.meta.env.VITE_SUPABASE_URL ||
  import.meta.env.SUPABASE_URL ||
  import.meta.env.NEXT_PUBLIC_SUPABASE_URL

const supabaseAnonKey =
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
  import.meta.env.VITE_SUPABASE_ANON_KEY ||
  import.meta.env.SUPABASE_PUBLISHABLE_KEY ||
  import.meta.env.SUPABASE_ANON_KEY ||
  import.meta.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
  import.meta.env.NEXT_PUBLIC_SUPABASE_ANON_KEY

if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error(
    'Configuración de Supabase ausente: definí VITE_SUPABASE_URL y VITE_SUPABASE_PUBLISHABLE_KEY.'
  )
}

export { supabaseUrl, supabaseAnonKey }

const rawSupabase = createClient(supabaseUrl, supabaseAnonKey)

function createNoopDemoChannel() {
  const ch: Record<string, any> = {
    on: () => ch,
    subscribe: (cb?: (status: string) => void) => {
      if (cb) setTimeout(() => cb('SUBSCRIBED'), 0)
      return ch
    },
    unsubscribe: async () => 'ok',
  }
  return ch
}

const demoAuthProxy = new Proxy(rawSupabase.auth, {
  get(target, prop, receiver) {
    if (!isEphemeralDemoActive()) {
      const val = Reflect.get(target, prop, receiver)
      return typeof val === 'function' ? val.bind(target) : val
    }

    if (prop === 'getSession') {
      return async () => {
        const ctx = getActiveDemoContext()
        if (!ctx) return { data: { session: null }, error: null }
        return {
          data: {
            session: {
              access_token: `demo-ephemeral-${ctx.profileId}`,
              refresh_token: 'demo-ephemeral-refresh',
              token_type: 'bearer',
              expires_in: 3600,
              user: {
                id: ctx.usuario.auth_user_id,
                email: undefined,
                role: 'authenticated',
              },
            },
          },
          error: null,
        }
      }
    }

    if (prop === 'getUser') {
      return async () => {
        const ctx = getActiveDemoContext()
        if (!ctx) return { data: { user: null }, error: null }
        return {
          data: {
            user: {
              id: ctx.usuario.auth_user_id,
              email: undefined,
              role: 'authenticated',
            },
          },
          error: null,
        }
      }
    }

    if (prop === 'signOut') {
      return async () => {
        deactivateEphemeralDemo()
        return { error: null }
      }
    }

    const val = Reflect.get(target, prop, receiver)
    return typeof val === 'function' ? val.bind(target) : val
  },
})

const demoFunctionsProxy = new Proxy(rawSupabase.functions, {
  get(target, prop, receiver) {
    if (isEphemeralDemoActive() && prop === 'invoke') {
      return (name: string, options?: { body?: any; headers?: Record<string, string> }) =>
        invokeDemoEdgeFunction(name, options)
    }
    const val = Reflect.get(target, prop, receiver)
    return typeof val === 'function' ? val.bind(target) : val
  },
})

export const supabase: SupabaseClient = new Proxy(rawSupabase, {
  get(target, prop, receiver) {
    if (prop === 'auth') return demoAuthProxy
    if (prop === 'functions') return demoFunctionsProxy

    if (isEphemeralDemoActive()) {
      if (prop === 'from') {
        return (table: string) => createDemoTableQuery(table)
      }
      if (prop === 'rpc') {
        return (name: string, args?: Record<string, any>) => createDemoRpcCall(name, args)
      }
      if (prop === 'channel') {
        return () => createNoopDemoChannel()
      }
      if (prop === 'removeChannel') {
        return async () => 'ok'
      }
    }

    const val = Reflect.get(target, prop, receiver)
    return typeof val === 'function' ? val.bind(target) : val
  },
})

/**
 * Cliente temporal sin persistencia en localStorage para crear usuarios
 * sin sobreescribir la sesión actual del dueño.
 */
export function createUnauthenticatedClient() {
  return createClient(supabaseUrl, supabaseAnonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  })
}
