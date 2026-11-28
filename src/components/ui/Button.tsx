import { Loader2 } from 'lucide-react'
import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { cn } from '../../lib/cn'

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger'
type Size = 'sm' | 'md' | 'lg'

const base =
  'inline-flex select-none touch-manipulation items-center justify-center gap-2 whitespace-nowrap rounded-md font-medium transition-colors duration-100 active:translate-y-px disabled:pointer-events-none disabled:opacity-40'
const variants: Record<Variant, string> = {
  primary: 'border border-[#16233F] bg-[#16233F] text-[#F4F1E8] hover:bg-[#22345C] active:bg-[#16233F]',
  secondary: 'border border-[#D9D2BE] bg-[#E6E0D0] text-[#0C1528] hover:bg-[#D9D2BE] active:bg-[#CFC8B3]',
  ghost: 'text-slate-300 hover:bg-ink-700 hover:text-white',
  danger: 'border border-[#E3BDB6] bg-[#F3DEDA] text-[#9B2C2C] hover:bg-[#EBC9C3] active:bg-[#E3BDB6]',
}
const sizes: Record<Size, string> = {
  sm: 'h-9 px-3 text-[13px] md:h-8',      // 36px on touch screens, 32px with a pointer
  md: 'h-10 px-4 text-[13px] md:h-9',
  lg: 'h-12 px-6 text-[14px] md:h-11',
}

interface Props extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant
  size?: Size
  loading?: boolean
  icon?: ReactNode
  block?: boolean
}

export function Button({ variant = 'secondary', size = 'md', loading, icon, block, className, children, disabled, type = 'button', ...rest }: Props) {
  return (
    <button type={type} disabled={disabled || loading} className={cn(base, variants[variant], sizes[size], block && 'w-full', className)} {...rest}>
      {loading ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : icon}
      {children}
    </button>
  )
}