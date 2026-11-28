
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'

import type { ReactNode } from 'react'
import type { Session } from '@supabase/supabase-js'

import { supabase } from '../lib/supabase'
import type { AdminRole } from '../types/db'

interface AuthValue {
  loading: boolean
  session: Session | null
  userId: string | null
  email: string | null
  isAnonymous: boolean
  adminRole: AdminRole | null
  refreshRole: () => Promise<void>
  signOut: () => Promise<void>
}

const Ctx = createContext<AuthValue | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [booting, setBooting] = useState(true)

  const [adminRole, setAdminRole] = useState<AdminRole | null>(null)
  const [roleLoading, setRoleLoading] = useState(false)
  const [roleUserId, setRoleUserId] = useState<string | null>(null)

  const roleRequestId = useRef(0)
  const sessionUserId = useRef<string | null>(null)

  useEffect(() => {
    let live = true

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, newSession) => {
      if (!live) return

      const newUserId = newSession?.user.id ?? null

      if (sessionUserId.current !== newUserId) {
        sessionUserId.current = newUserId

        roleRequestId.current += 1
        setAdminRole(null)
        setRoleUserId(null)
        setRoleLoading(false)
      }

      setSession(newSession)
    })

    supabase.auth
      .getSession()
      .then(({ data, error }) => {
        if (!live) return

        if (error) {
          console.error('Failed to restore Supabase session:', error)
        }

        const restoredSession = data.session
        sessionUserId.current = restoredSession?.user.id ?? null

        setSession(restoredSession)
        setBooting(false)
      })
      .catch((error: unknown) => {
        if (!live) return

        console.error('Failed to initialize authentication:', error)
        setBooting(false)
      })

    return () => {
      live = false
      subscription.unsubscribe()
    }
  }, [])

  const userId = session?.user.id ?? null
  const isAnonymous = !!session?.user.is_anonymous

  const loadRole = useCallback(async () => {
    const requestId = ++roleRequestId.current

    if (!userId || isAnonymous) {
      setAdminRole(null)
      setRoleUserId(null)
      setRoleLoading(false)
      return
    }

    setRoleLoading(true)

    try {
      const { data, error } = await supabase
        .from('admin_roles')
        .select('role')
        .eq('user_id', userId)
        .maybeSingle()

      if (requestId !== roleRequestId.current) return

      if (error) {
        console.error('Failed to load administrator role:', {
          message: error.message,
          code: error.code,
          details: error.details,
          hint: error.hint,
          userId,
        })

        setAdminRole(null)
        return
      }

      setAdminRole((data?.role as AdminRole | undefined) ?? null)
      setRoleUserId(userId)

      console.info('Administrator role loaded:', {
        userId,
        role: data?.role ?? 'No administrator role found',
      })
    } catch (error) {
      if (requestId !== roleRequestId.current) return

      console.error('Unexpected administrator role error:', error)
      setAdminRole(null)
    } finally {
      if (requestId === roleRequestId.current) {
        setRoleLoading(false)
      }
    }
  }, [userId, isAnonymous])

  useEffect(() => {
    void loadRole()
  }, [loadRole])

  const signOut = useCallback(async () => {
    const { error } = await supabase.auth.signOut({
      scope: 'local',
    })

    if (error) throw error

    roleRequestId.current += 1
    sessionUserId.current = null

    setSession(null)
    setAdminRole(null)
    setRoleUserId(null)
    setRoleLoading(false)
  }, [])

  const loading =
    booting ||
    roleLoading ||
    (!!userId && !isAnonymous && roleUserId !== userId)

  const value = useMemo<AuthValue>(
    () => ({
      loading,
      session,
      userId,
      email: session?.user.email ?? null,
      isAnonymous,
      adminRole,
      refreshRole: loadRole,
      signOut,
    }),
    [
      loading,
      session,
      userId,
      isAnonymous,
      adminRole,
      loadRole,
      signOut,
    ],
  )

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useAuth(): AuthValue {
  const context = useContext(Ctx)

  if (!context) {
    throw new Error('useAuth outside AuthProvider')
  }

  return context
}
