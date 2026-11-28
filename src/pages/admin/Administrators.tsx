import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { api } from '../../services/api'
import { useAuth } from '../../state/AuthProvider'
import { Button } from '../../components/ui/Button'
import { ErrorState, PageHeader, Skeleton } from '../../components/ui/Feedback'
import { useConfirm } from '../../components/ui/Overlay'
import { useToast } from '../../components/ui/Toast'
import { fmtDateTime, errMsg } from '../../lib/format'
import type { AdminRole } from '../../types/db'

interface Profile { id: string; full_name: string | null; email: string | null; created_at: string }

export default function Administrators() {
  const { userId } = useAuth(); const toast = useToast(); const confirm = useConfirm()
  const [profiles, setProfiles] = useState<Profile[] | null>(null); const [roles, setRoles] = useState<Record<string, AdminRole>>({})
  const [error, setError] = useState<string | null>(null); const [busy, setBusy] = useState<string | null>(null)
  const load = useCallback(async () => {
    const [p, r] = await Promise.all([supabase.from('profiles').select('*').order('created_at'), supabase.from('admin_roles').select('user_id, role')])
    if (p.error || r.error) { setError((p.error ?? r.error)!.message); return }
    setError(null); setProfiles(p.data as Profile[]); setRoles(Object.fromEntries((r.data ?? []).map(x => [x.user_id as string, x.role as AdminRole])))
  }, [])
  useEffect(() => { void load() }, [load])
  const act = async (key: string, fn: () => Promise<unknown>, ok: string) => { setBusy(key); try { await fn(); toast.success(ok); await load() } catch (e) { toast.error(errMsg(e)) } finally { setBusy(null) } }

  if (error) return <ErrorState message={error} onRetry={() => void load()} />
  return (
    <>
      <PageHeader title="Administrators" eyebrow="Owner only"><p className="mt-1.5 max-w-xl text-[13px] text-slate-400">Anyone can register, but only accounts you approve here can create and run auctions. Each administrator manages the auctions they created; the owner can manage all.</p></PageHeader>
      <section className="panel overflow-hidden">
        {profiles === null ? <div className="space-y-2 p-4"><Skeleton className="h-10" /><Skeleton className="h-10" /></div> : (
          <div className="overflow-x-auto"><table className="tbl">
            <thead><tr><th>Name</th><th>Email</th><th>Registered</th><th>Access</th><th className="text-right">Actions</th></tr></thead>
            <tbody>{profiles.map(p => {
              const role = roles[p.id]
              return (<tr key={p.id}>
                <td className="font-medium text-slate-100">{p.full_name ?? '—'}{p.id === userId && <span className="ml-2 text-xs text-slate-500">(you)</span>}</td>
                <td>{p.email}</td><td className="whitespace-nowrap text-xs text-slate-400">{fmtDateTime(p.created_at)}</td>
                <td><span className={`text-[11px] font-semibold uppercase tracking-[0.1em] ${role === 'owner' ? 'text-accent' : role ? 'text-sold' : 'text-slate-500'}`}>{role ?? 'No access'}</span></td>
                <td className="text-right">
                  {!role && <Button size="sm" variant="primary" loading={busy === p.id} onClick={() => void act(p.id, () => api.grantAdmin(p.id), `${p.email} is now an administrator`)}>Grant access</Button>}
                  {role === 'admin' && <Button size="sm" variant="danger" loading={busy === p.id} onClick={async () => { if (await confirm({ title: `Revoke ${p.email}?`, body: 'They can no longer create or manage auctions. Their existing auctions remain and stay visible to you.', confirmLabel: 'Revoke', danger: true })) await act(p.id, () => api.revokeAdmin(p.id), 'Access revoked') }}>Revoke</Button>}
                </td></tr>)
            })}</tbody></table></div>)}
      </section>
    </>
  )
}
