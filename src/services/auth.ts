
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

function participantRecoveryKey(code: string, displayName: string) {
  return `ipl-auction-participant-recovery:${code.trim().toUpperCase()}:${displayName.trim().toLocaleLowerCase()}`
}

function getParticipantRecoveryToken(code: string, displayName: string): string {
  const key = participantRecoveryKey(code, displayName)
  const existing = window.localStorage.getItem(key)
  if (existing) return existing

  if (!window.crypto?.randomUUID) {
    throw new Error('This browser cannot create a secure rejoin token. Please update your browser.')
  }

  const token = window.crypto.randomUUID()
  window.localStorage.setItem(key, token)
  return token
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

  const normalizedCode = code.trim().toUpperCase()
  const normalizedName = displayName.trim()
  const recoveryToken = getParticipantRecoveryToken(normalizedCode, normalizedName)

  const { data, error } = await supabase.rpc('join_auction', {
    p_code: normalizedCode,
    p_name: normalizedName,
    p_recovery_token: recoveryToken,
  })

  if (error) throw error

  return data as JoinResult
}

export async function adminUpdatePassword(password: string) {
  const { error } = await supabase.auth.updateUser({ password })

  if (error) throw error
}
