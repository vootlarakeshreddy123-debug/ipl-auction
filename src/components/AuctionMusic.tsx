import { useCallback, useEffect, useRef } from 'react'
import { useAuction } from '../state/AuctionProvider'

// Keep the existing song first. Add the second MP3 at this exact public path.
const PLAYLIST = [
  '/audio/auction-theme.mp3',
  '/audio/auction-theme-2.mp3',
]

const VOLUME = 0.6

export function AuctionMusic() {
  const { state } = useAuction()
  const status = state?.status ?? null

  const audio = useRef<HTMLAudioElement | null>(null)
  const trackIndex = useRef(0)
  const stopped = useRef(false)

  const getAudio = useCallback(() => {
    if (audio.current) return audio.current

    const player = new Audio(PLAYLIST[0])
    player.preload = 'auto'
    player.volume = VOLUME
    player.loop = false
    player.muted = true

    // Play both songs in order, then return to the first song forever.
    player.addEventListener('ended', () => {
      if (stopped.current) return

      trackIndex.current = (trackIndex.current + 1) % PLAYLIST.length
      player.src = PLAYLIST[trackIndex.current]
      player.currentTime = 0
      void player.play().catch((error: unknown) => {
        console.warn('Auction playlist could not continue:', error)
      })
    })

    audio.current = player
    return player
  }, [])

  const start = useCallback((muted: boolean) => {
    stopped.current = false
    const player = getAudio()
    player.muted = muted
    player.volume = VOLUME

    if (player.paused) {
      void player.play().catch((error: unknown) => {
        console.warn('Auction music playback was blocked:', error)
      })
    }
  }, [getAudio])

  const stop = useCallback(() => {
    stopped.current = true
    const player = audio.current
    if (!player) return

    player.pause()
    player.currentTime = 0
    trackIndex.current = 0
    player.src = PLAYLIST[0]
  }, [])

  useEffect(() => {
    if (status === null) return

    if (status === 'lobby') {
      // Prepare the audio silently before the auction begins. This helps
      // browsers permit playback when the auctioneer starts the auction.
      start(true)
      return
    }

    if (status === 'running') {
      start(false)

      // If the browser blocks autoplay, the first user interaction retries it.
      const resume = () => {
        const player = audio.current
        if (!player || stopped.current || !player.paused) return
        player.muted = false
        void player.play().catch((error: unknown) => {
          console.warn('Auction music is still waiting for browser permission:', error)
        })
      }

      window.addEventListener('pointerdown', resume)
      window.addEventListener('keydown', resume)
      return () => {
        window.removeEventListener('pointerdown', resume)
        window.removeEventListener('keydown', resume)
      }
    }

    // Keep music playing while paused; stop it only when the auction ends.
    if (status === 'ended') stop()
  }, [status, start, stop])

  useEffect(() => {
    return () => {
      stopped.current = true
      const player = audio.current
      audio.current = null

      if (player) {
        player.pause()
        player.removeAttribute('src')
        player.load()
      }
    }
  }, [])

  return null
}
