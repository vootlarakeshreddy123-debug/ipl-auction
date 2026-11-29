import { useCallback, useEffect, useRef } from 'react'
import { useAuction } from '../state/AuctionProvider'
import type { AuctionStatus } from '../types/db'

const SRC = '/audio/auction-theme.mp3'
const VOLUME = 0.6

/**
 * Keeps the auction theme running for the whole active auction.
 * The audio element is created once per room, loops continuously, and is
 * stopped only when the auction ends or the user leaves the room.
 */
export function AuctionMusic() {
  const { state } = useAuction()
  const status = state?.status ?? null
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const statusRef = useRef<AuctionStatus | null>(null)

  const getAudio = useCallback(() => {
    if (audioRef.current) return audioRef.current

    const audio = new Audio(SRC)
    audio.preload = 'auto'
    audio.volume = VOLUME
    audio.loop = true
    // Muted autoplay is permitted by browsers. It lets the track be ready
    // before the auction starts and also handles joining an already-live room.
    audio.muted = true
    audioRef.current = audio
    return audio
  }, [])

  const stop = useCallback(() => {
    const audio = audioRef.current
    if (!audio) return
    audio.pause()
    audio.currentTime = 0
    audio.muted = true
  }, [])

  useEffect(() => {
    if (status === null) return
    statusRef.current = status

    const audio = getAudio()

    if (status === 'ended') {
      stop()
      return
    }

    // Prepare silently in the lobby. This avoids waiting for another user
    // interaction when the auctioneer presses Start.
    if (status === 'lobby') {
      if (audio.paused) {
        audio.muted = true
        void audio.play().catch((error: unknown) => {
          console.warn('Auction music could not be preloaded:', error)
        })
      }
      return
    }

    // Both running and paused are part of the active auction session, so the
    // music continues through pauses and resumes without restarting.
    if (status === 'running' || status === 'paused') {
      audio.loop = true
      audio.volume = VOLUME

      if (!audio.paused) {
        audio.muted = false
        return
      }

      // If this browser joined after the auction had already started, start
      // muted first (browser autoplay policy), then enable the sound.
      audio.muted = true
      void audio.play().then(() => {
        if (statusRef.current === 'running' || statusRef.current === 'paused') {
          audio.muted = false
        } else {
          audio.pause()
          audio.currentTime = 0
        }
      }).catch((error: unknown) => {
        console.warn('Auction music playback was blocked by the browser:', error)
      })
    }
  }, [status, getAudio, stop])

  // Native loop is the primary mechanism. The ended fallback also restarts
  // playback if a browser fails to honour the loop flag.
  useEffect(() => {
    const audio = getAudio()
    const handleEnded = () => {
      if (statusRef.current === 'running' || statusRef.current === 'paused') {
        audio.currentTime = 0
        void audio.play().catch((error: unknown) => {
          console.warn('Auction music loop restart failed:', error)
        })
      }
    }

    audio.addEventListener('ended', handleEnded)
    return () => audio.removeEventListener('ended', handleEnded)
  }, [getAudio])

  // Release the audio element when leaving the auction room.
  useEffect(() => {
    return () => {
      const audio = audioRef.current
      audioRef.current = null
      if (audio) {
        audio.pause()
        audio.removeAttribute('src')
        audio.load()
      }
    }
  }, [])

  return null
}
