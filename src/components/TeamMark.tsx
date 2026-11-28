import { useState } from 'react'
import type { Team } from '../types/db'
import { onColor } from '../lib/format'
import { cn } from '../lib/cn'
import csk from '../assets/team-logos/CSK.jpg'
import dc from '../assets/team-logos/DC.jpg'
import gt from '../assets/team-logos/GT.png'
import kkr from '../assets/team-logos/KKR.jpg'
import lsg from '../assets/team-logos/LSG.jpg'
import mi from '../assets/team-logos/MI.jpg'
import pbks from '../assets/team-logos/PBKS.jpg'
import rcb from '../assets/team-logos/RCB.jpg'
import rr from '../assets/team-logos/RR.jpg'
import srh from '../assets/team-logos/SRH.png'

const sizes = { xs: 'h-5 w-8 text-[10px]', sm: 'h-7 w-11 text-[12px]', md: 'h-9 w-14 text-[15px]', lg: 'h-14 w-20 text-[22px]' }

/**
 * Logo per team code (the codes seeded in the teams table). `bg` is the edge colour of that image: the artwork is
 * fitted with object-contain (never cropped or stretched), and any left-over space in the box takes this colour so
 * it blends into the picture instead of showing as bars.
 */
const LOGOS: Record<string, { src: string; bg: string }> = {
  CSK: { src: csk, bg: '#FFFFFF' },
  DC: { src: dc, bg: '#02376B' },
  GT: { src: gt, bg: '#FFFFFF' },
  KKR: { src: kkr, bg: '#1A0A30' },
  LSG: { src: lsg, bg: '#FFFFFF' },
  MI: { src: mi, bg: '#02316F' },
  PBKS: { src: pbks, bg: '#FFFFFF' },
  RCB: { src: rcb, bg: '#860C08' },
  RR: { src: rr, bg: '#EA1B85' },
  SRH: { src: srh, bg: '#FFFFFF' },
}

/**
 * Team identity block: the franchise logo for the team's code. If a team has no bundled logo, a team-row https
 * logo_path is used; if that is missing too, or an image fails to load, the code on the team colour is shown.
 */
export function TeamMark({ team, size = 'sm', className }: { team: Pick<Team, 'code' | 'primary_color' | 'logo_path'>; size?: keyof typeof sizes; className?: string }) {
  // remember WHICH url failed (not just "something failed"): the live stage reuses one TeamMark as the leading team changes
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  const bundled = LOGOS[team.code.toUpperCase()]
  const src = bundled?.src ?? (team.logo_path && /^https:\/\//.test(team.logo_path) ? team.logo_path : null)
  const url = src && src !== failedSrc ? src : null
  return (
    <span className={cn('inline-flex shrink-0 items-center justify-center overflow-hidden rounded-sm font-display font-bold tracking-wide', sizes[size], className)}
      style={url ? { background: bundled?.src === url ? bundled.bg : '#fff' } : { background: team.primary_color, color: onColor(team.primary_color) }} aria-label={team.code}>
      {url ? <img src={url} alt={team.code} draggable={false} decoding="async" className="h-full w-full object-contain" onError={() => setFailedSrc(url)} /> : team.code}
    </span>
  )
}