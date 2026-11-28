import { createContext, useCallback, useContext, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react'
import { cn } from '../../lib/cn'

type Kind = 'success' | 'error' | 'info'
interface Toast { id: number; kind: Kind; text: string }
interface Api { success: (t: string) => void; error: (t: string) => void; info: (t: string) => void }
const Ctx = createContext<Api | null>(null)

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([])
  const seq = useRef(0)
  const dismiss = useCallback((id: number) => setItems(x => x.filter(t => t.id !== id)), [])
  const push = useCallback((kind: Kind, text: string) => {
    const id = ++seq.current
    setItems(x => [...x.slice(-3), { id, kind, text }])
    window.setTimeout(() => dismiss(id), kind === 'error' ? 7000 : 4000)
  }, [dismiss])
  const api: Api = {
    success: t => push('success', t), error: t => push('error', t), info: t => push('info', t),
  }
  const Icon = { success: CheckCircle2, error: AlertCircle, info: Info }
  const tone = { success: 'text-sold', error: 'text-live', info: 'text-accent' }
  return (
    <Ctx.Provider value={api}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 bottom-0 z-[60] flex flex-col items-center gap-2 p-4 sm:items-end" aria-live="polite">
        {items.map(t => {
          const I = Icon[t.kind]
          return (
            <div key={t.id} role={t.kind === 'error' ? 'alert' : 'status'}
              className="pointer-events-auto flex w-full max-w-sm animate-rise items-start gap-2.5 rounded border border-line-strong bg-ink-800 px-3.5 py-3 shadow-xl">
              <I className={cn('mt-0.5 h-4 w-4 shrink-0', tone[t.kind])} />
              <p className="flex-1 text-[13px] text-slate-100">{t.text}</p>
              <button aria-label="Dismiss" onClick={() => dismiss(t.id)} className="text-slate-500 hover:text-white"><X className="h-3.5 w-3.5" /></button>
            </div>
          )
        })}
      </div>
    </Ctx.Provider>
  )
}

export function useToast(): Api {
  const c = useContext(Ctx)
  if (!c) throw new Error('useToast outside ToastProvider')
  return c
}
