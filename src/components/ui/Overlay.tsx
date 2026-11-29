import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { X } from 'lucide-react'
import { Button } from './Button'
import { cn } from '../../lib/cn'

export function Dialog({ open, onClose, title, children, footer, side, width = 'max-w-lg', busy }: {
  open: boolean; onClose: () => void; title: string; children: ReactNode; footer?: ReactNode
  side?: boolean; width?: string; busy?: boolean
}) {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const prev = document.activeElement as HTMLElement | null
    const first = ref.current?.querySelector<HTMLElement>('input,select,textarea,button:not([data-close])')
    ;(first ?? ref.current)?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onClose()
    }
    document.addEventListener('keydown', onKey)
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = previousOverflow
      prev?.focus?.()
    }
  }, [open, onClose, busy])

  if (!open) return null

  return (
    <div
      className="fixed inset-0 z-50 flex items-end bg-black/70 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] sm:items-center"
      onMouseDown={e => { if (e.target === e.currentTarget && !busy) onClose() }}
    >
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className={cn(
          'flex min-h-0 min-w-0 flex-col overflow-hidden border-line-strong bg-ink-900 outline-none',
          side
            ? 'ml-auto h-full max-h-full w-full max-w-[min(92vw,560px)] animate-sweep border-l'
            : cn(
                'mx-auto h-[92dvh] max-h-[92dvh] w-full animate-rise border-t sm:h-auto sm:max-h-[88dvh] sm:w-[calc(100%-2rem)] sm:rounded sm:border',
                width,
              ),
        )}
      >
        {/* Fixed header: only the settings content below this row scrolls. */}
        <div className="flex shrink-0 items-center justify-between border-b border-line bg-ink-900 px-4 py-3.5 sm:px-5">
          <h2 className="display text-[19px]">{title}</h2>
          <button
            data-close
            aria-label="Close"
            onClick={onClose}
            disabled={busy}
            className="rounded p-1 text-slate-500 hover:bg-ink-700 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Constrained scroll region: supports touch scrolling on mobile. */}
        <div
          className="min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-y-contain px-4 py-4 sm:px-5"
          style={{ WebkitOverflowScrolling: 'touch', overscrollBehaviorY: 'contain', touchAction: 'pan-y' }}
        >
          {children}
        </div>

        {/* Fixed footer: Save remains visible while the form scrolls. */}
        {footer && (
          <div className="sticky bottom-0 z-10 flex shrink-0 flex-wrap justify-end gap-2 border-t border-line bg-ink-900 px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-5">
            {footer}
          </div>
        )}
      </div>
    </div>
  )
}

interface ConfirmOptions { title: string; body: ReactNode; confirmLabel?: string; cancelLabel?: string; danger?: boolean }
type ConfirmFn = (o: ConfirmOptions) => Promise<boolean>
const ConfirmCtx = createContext<ConfirmFn | null>(null)

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [opts, setOpts] = useState<ConfirmOptions | null>(null)
  const resolver = useRef<((v: boolean) => void) | null>(null)
  const confirm = useCallback<ConfirmFn>(o => new Promise<boolean>(res => { resolver.current = res; setOpts(o) }), [])
  const close = (v: boolean) => { resolver.current?.(v); resolver.current = null; setOpts(null) }
  return (
    <ConfirmCtx.Provider value={confirm}>
      {children}
      <Dialog
        open={!!opts}
        onClose={() => close(false)}
        title={opts?.title ?? ''}
        width="max-w-md"
        footer={<>
          <Button variant="ghost" onClick={() => close(false)}>{opts?.cancelLabel ?? 'Cancel'}</Button>
          <Button variant={opts?.danger ? 'danger' : 'primary'} onClick={() => close(true)}>{opts?.confirmLabel ?? 'Confirm'}</Button>
        </>}
      >
        <div className="text-[13px] leading-relaxed text-slate-300">{opts?.body}</div>
      </Dialog>
    </ConfirmCtx.Provider>
  )
}

export function useConfirm(): ConfirmFn {
  const c = useContext(ConfirmCtx)
  if (!c) throw new Error('useConfirm outside ConfirmProvider')
  return c
}
