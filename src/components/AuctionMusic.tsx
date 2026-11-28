
import { useCallback, useEffect, useRef } from 'react'
import { useAuction } from '../state/AuctionProvider'
import type { AuctionStatus } from '../types/db'

const SRC = '/audio/auction-theme.mp3'
const VOLUME = 0.6

export function AuctionMusic() {
  const { state } = useAuction()
  const status = state?.status ?? null

  const prev = useRef<AuctionStatus | null>(null)
  const audio = useRef<HTMLAudioElement | null>(null)

  const getAudio = useCallback(() => {
    if (audio.current) return audio.current

    const a = new Audio(SRC)
    a.preload = 'auto'
    a.volume = VOLUME
    a.loop = true
    a.muted = true

    audio.current = a
    return a
  }, [])

  const stop = useCallback(() => {
    const a = audio.current
    if (!a) return

    a.pause()
    a.currentTime = 0
  }, [])

  useEffect(() => {
    if (status === null) return

    const previous = prev.current
    prev.current = status

    // Prepare music silently while waiting in the auction lobby.
    if (previous === null && status === 'lobby') {
      const a = getAudio()

      void a.play().catch((error: unknown) => {
        console.warn('Auction music preparation failed:', error)
      })

      return
    }

    // Start audible music when the auctioneer starts the auction.
    if (previous === 'lobby' && status === 'running') {
      const a = getAudio()

      a.muted = false
      a.volume = VOLUME

      if (a.paused) {
        void a.play().catch((error: unknown) => {
          console.warn('Auction music autoplay was blocked:', error)
        })
      }

      return
    }

    // Stop music when the auction ends.
    if (status === 'ended') {
      stop()
    }
  }, [status, getAudio, stop])

  // Release audio when leaving the auction room.
  useEffect(() => {
    return () => {
      const a = audio.current
      audio.current = null

      if (a) {
        a.pause()
        a.removeAttribute('src')
        a.load()
      }
    }
  }, [])

  return null
}
