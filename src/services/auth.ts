
import { supabase } from '../lib/supabase'
import type { JoinResult } from '../types/db'

export async function adminSignUp(
  fullName: string,
  email: string,
  password: string
) {
  const { error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      data: { full_name: fullName },
      emailRedirectTo: `${window.location.origin}/auth/callback`,
    },
  })

  if (error) throw error
}

export async function adminSignIn(email: string, password: string) {
  const { error } = await supabase.auth.signInWithPassword({
    email,
    password,
  })

  if (error) throw error
}

export async function adminResetPassword(email: string) {
  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    redirectTo: `${window.location.origin}/auth/reset`,
  })

  if (error) throw error
}

export async function joinWithCode(
  code: string,
  displayName: string,
  opts: { forceNew?: boolean } = {}
): Promise<JoinResult> {
  if (opts.forceNew) {
    const { error } = await supabase.auth.signOut({
      scope: 'local',
    })

    if (error) throw error
  }

  const { data: sess, error: sessionError } =
    await supabase.auth.getSession()

  if (sessionError) throw sessionError

  if (!sess.session) {
    const { error } = await supabase.auth.signInAnonymously()
    if (error) throw error
  }

  const { data, error } = await supabase.rpc('join_auction', {
    p_code: code.trim().toUpperCase(),
    p_name: displayName.trim(),
  })

  if (error) throw error

  return data as JoinResult
}

export async function adminUpdatePassword(password: string) {
  const { error } = await supabase.auth.updateUser({ password })

  if (error) throw error
}
