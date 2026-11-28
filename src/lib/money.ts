/** All money is integer LAKH. 1 crore = 100 lakh. Never use floats for purses or bids. */
export const LAKH_PER_CRORE = 100

export interface IncrementRule { from: number; inc: number }

/** "₹2.25 Cr" / "₹75 L". */
export function formatLakh(lakh: number | null | undefined): string {
  if (lakh === null || lakh === undefined || !Number.isFinite(lakh)) return '—'
  const neg = lakh < 0
  const v = Math.abs(lakh)
  let out: string
  if (v >= LAKH_PER_CRORE) {
    const cr = v / LAKH_PER_CRORE
    out = `₹${Number.isInteger(cr) ? cr : cr.toFixed(2).replace(/0+$/, '').replace(/\.$/, '')} Cr`
  } else {
    out = `₹${v} L`
  }
  return neg ? `-${out}` : out
}

/** Split for large display: { value: '2.25', unit: 'Cr' }. */
export function lakhParts(lakh: number | null | undefined): { value: string; unit: string } {
  if (lakh === null || lakh === undefined || !Number.isFinite(lakh)) return { value: '—', unit: '' }
  const v = Math.abs(lakh)
  if (v >= LAKH_PER_CRORE) {
    const cr = v / LAKH_PER_CRORE
    return { value: Number.isInteger(cr) ? String(cr) : cr.toFixed(2).replace(/0+$/, '').replace(/\.$/, ''), unit: 'Cr' }
  }
  return { value: String(v), unit: 'L' }
}

/** Parse a crore figure typed by a person ("2.25") into integer lakh. Returns null if invalid. */
export function croreToLakh(input: string): number | null {
  const t = input.trim()
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null
  return Math.round(parseFloat(t) * LAKH_PER_CRORE)
}

export function lakhToCroreInput(lakh: number): string {
  return Number.isInteger(lakh / LAKH_PER_CRORE) ? String(lakh / LAKH_PER_CRORE) : (lakh / LAKH_PER_CRORE).toFixed(2).replace(/0+$/, '')
}

export function incrementAt(current: number, rules: IncrementRule[], manualIncLakh: number | null): number {
  if (manualIncLakh !== null && manualIncLakh > 0) return manualIncLakh
  const rule = [...rules].sort((a, b) => b.from - a.from).find(r => r.from <= current)
  return rule?.inc ?? 10
}

/** Mirror of the server's _min_next_bid(). Display only: the server is authoritative. */
export function minNextBid(
  baseLakh: number, currentLakh: number | null, rules: IncrementRule[], autoIncrement: boolean, manualIncLakh: number | null,
): number {
  if (currentLakh === null) return baseLakh
  return currentLakh + incrementAt(currentLakh, rules, autoIncrement ? null : manualIncLakh)
}
