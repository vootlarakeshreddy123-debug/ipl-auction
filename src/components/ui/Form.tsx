import { forwardRef, useId } from 'react'
import type { InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from 'react'
import { cn } from '../../lib/cn'

const control =
  'w-full rounded border border-line-strong bg-ink-850 px-3 text-[16px] text-slate-100 md:text-[13px] placeholder:text-slate-600 transition-colors hover:border-ink-500 focus:border-accent focus:outline-none disabled:opacity-50 aria-[invalid=true]:border-live'

export function Field({ label, hint, error, children, htmlFor, className }: {
  label: string; hint?: string; error?: string | null; children: ReactNode; htmlFor?: string; className?: string
}) {
  return (
    <div className={cn('space-y-1.5', className)}>
      <label htmlFor={htmlFor} className="label block">{label}</label>
      {children}
      {error ? <p role="alert" className="text-xs text-live">{error}</p> : hint ? <p className="text-xs text-slate-500">{hint}</p> : null}
    </div>
  )
}

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input({ className, ...rest }, ref) {
  return <input ref={ref} className={cn(control, 'h-11 md:h-9', className)} {...rest} />
})

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea({ className, ...rest }, ref) {
  return <textarea ref={ref} className={cn(control, 'min-h-[84px] py-2', className)} {...rest} />
})

export function Select({ className, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select className={cn(control, 'h-11 appearance-none md:h-9 bg-[length:12px] bg-[right_10px_center] bg-no-repeat pr-8', className)}
      style={{ backgroundImage: "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='8' fill='none' stroke='%238a96ab' stroke-width='1.6'%3E%3Cpath d='M1 1.5l5 5 5-5'/%3E%3C/svg%3E\")" }} {...rest}>
      {children}
    </select>
  )
}

export function Toggle({ checked, onChange, label, hint, disabled }: {
  checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string; disabled?: boolean
}) {
  const id = useId()
  return (
    <div className="flex items-start justify-between gap-4 py-2">
      <div className="min-w-0">
        <label htmlFor={id} className="block text-[13px] text-slate-200">{label}</label>
        {hint && <p className="mt-0.5 text-xs text-slate-500">{hint}</p>}
      </div>
      <button id={id} type="button" role="switch" aria-checked={checked} disabled={disabled} onClick={() => onChange(!checked)}
        className={cn('relative mt-0.5 h-5 w-9 shrink-0 rounded-full border transition-colors before:absolute before:-inset-3 before:content-[""] disabled:opacity-40',
          checked ? 'border-accent bg-accent' : 'border-line-strong bg-ink-700')}>
        <span className={cn('absolute top-0.5 h-3.5 w-3.5 rounded-full transition-all', checked ? 'left-[18px] bg-accent-ink' : 'left-0.5 bg-slate-400')} />
      </button>
    </div>
  )
}

export function Segmented<T extends string>({ value, onChange, options, className }: {
  value: T; onChange: (v: T) => void; options: Array<{ value: T; label: string }>; className?: string
}) {
  return (
    <div role="tablist" className={cn('inline-flex rounded border border-line-strong bg-ink-850 p-0.5', className)}>
      {options.map(o => (
        <button key={o.value} role="tab" aria-selected={value === o.value} type="button" onClick={() => onChange(o.value)}
          className={cn('h-9 rounded-sm px-3 text-[12px] md:h-7 font-medium transition-colors',
            value === o.value ? 'bg-ink-600 text-white' : 'text-slate-400 hover:text-slate-200')}>
          {o.label}
        </button>
      ))}
    </div>
  )
}

export function Checkbox({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label?: ReactNode; disabled?: boolean }) {
  return (
    <label className={cn('inline-flex items-center gap-2 text-[13px]', disabled ? 'opacity-40' : 'cursor-pointer')}>
      <input type="checkbox" className="h-4 w-4 rounded-sm border-line-strong bg-ink-850 accent-[#E9E6DC]" checked={checked} disabled={disabled} onChange={e => onChange(e.target.checked)} />
      {label}
    </label>
  )
}
