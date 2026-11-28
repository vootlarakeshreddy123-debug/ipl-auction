
import { useState } from 'react'
import { supabase } from '../lib/supabase'
import { initials } from '../lib/format'
import { cn } from '../lib/cn'

export function photoUrl(path: string | null | undefined): string | null {
  if (!path) return null

  if (/^https?:\/\//i.test(path)) {
    return path
  }

  return supabase.storage
    .from('player-photos')
    .getPublicUrl(path)
    .data.publicUrl
}

interface PlayerPhotoProps {
  name: string
  path: string | null | undefined
  className?: string
  textClass?: string
}

type ImageState = {
  url: string
  status: 'loading' | 'loaded' | 'failed'
}

export function PlayerPhoto({
  name,
  path,
  className,
  textClass = 'text-3xl',
}: PlayerPhotoProps) {
  const [imageState, setImageState] = useState<ImageState | null>(null)

  const url = photoUrl(path)

  // Image state belongs to its URL, not to the component.
  // This prevents an old player's failed request from hiding
  // the next player's photograph.
  const status =
    url && imageState?.url === url
      ? imageState.status
      : 'loading'

  const failed = !url || status === 'failed'
  const loaded = status === 'loaded'

  return (
    <div
      className={cn(
        'relative shrink-0 overflow-hidden bg-ink-700',
        className,
      )}
    >
      {!failed && url ? (
        <>
          {!loaded && (
            <div
              aria-hidden="true"
              className="absolute inset-0 animate-beat bg-ink-700"
            />
          )}

          <img
            key={url}
            src={url}
            alt={name}
            loading="lazy"
            decoding="async"
            onLoad={() => {
              setImageState({
                url,
                status: 'loaded',
              })
            }}
            onError={() => {
              setImageState({
                url,
                status: 'failed',
              })
            }}
            className={cn(
              'h-full w-full object-cover object-top transition-opacity duration-200',
              loaded ? 'opacity-100' : 'opacity-0',
            )}
          />
        </>
      ) : (
        <div
          className="flex h-full w-full items-center justify-center bg-ink-700"
          role="img"
          aria-label={name}
        >
          <span className={cn('display text-slate-500', textClass)}>
            {initials(name)}
          </span>
        </div>
      )}
    </div>
  )
}
