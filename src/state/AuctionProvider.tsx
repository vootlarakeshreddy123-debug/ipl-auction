import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { supabase } from '../lib/supabase'
import { api } from '../services/api'
import { useAuth } from './AuthProvider'
import { errMsg } from '../lib/format'
import { acceptState, mergeFetchedBids, mergeFetchedEvents, removeBid, upsertBid, upsertEvent, withPendingBid } from '../lib/liveState'
import type { BidResult, PendingBid } from '../lib/liveState'
import type {
  Auction, AuctionEvent, AuctionSettings, AuctionState, AuctionTeam, Bid, Controller, HistoryRow, Invitation,
  Participant, PoolPlayer, Squad,
} from '../types/db'

export type Connection = 'connecting' | 'live' | 'reconnecting'
type Slice = 'auction' | 'settings' | 'state' | 'teams' | 'pool' | 'squads' | 'controllers' | 'participants' | 'bids' | 'events' | 'history' | 'invitation'
const ALL: Slice[] = ['auction', 'settings', 'state', 'teams', 'pool', 'squads', 'controllers', 'participants', 'bids', 'events', 'history', 'invitation']

export interface Announcement { eventId: number; kind: 'sold' | 'unsold'; auctionPlayerId: string; teamId: string | null; price: number | null }

interface Data {
  auction: Auction | null; settings: AuctionSettings | null; state: AuctionState | null
  teams: AuctionTeam[]; pool: PoolPlayer[]; squads: Squad[]; controllers: Controller[]; participants: Participant[]
  bids: Bid[]; events: AuctionEvent[]; history: HistoryRow[]; invitation: Invitation | null
}
const EMPTY: Data = {
  auction: null, settings: null, state: null, teams: [], pool: [], squads: [], controllers: [], participants: [],
  bids: [], events: [], history: [], invitation: null,
}

export interface AuctionCtx extends Data {
  id: string
  loading: boolean
  error: string | null
  connection: Connection
  clockOffsetMs: number
  isAdmin: boolean
  myParticipant: Participant | null
  myTeamIds: string[]
  announcement: Announcement | null
  dismissAnnouncement: () => void
  /** auth user ids currently connected to this auction (Realtime presence). */
  online: string[]
  refresh: (slices?: Slice[]) => Promise<void>
  /**
   * Show the database's answer to an accepted bid at once: the authoritative state (ignored if a newer one is already
   * held) and the accepted bid row (never duplicated when Realtime delivers the same bid). No refetch.
   */
  applyBid: (result: BidResult) => void
  /** Paint a bid the instant it is clicked. Display only: it never becomes the authoritative state and disappears by itself once the server moves on. */
  setOptimisticBid: (teamId: string, amount: number) => void
  /** Drop the painted bid of this click (used when its request was rejected or has settled). */
  clearOptimisticBid: (teamId: string, amount: number) => void
  /** Remaining ms on the server clock: counts down while running, frozen while paused, null otherwise. */
  remainingMs: () => number | null
}
const Ctx = createContext<AuctionCtx | null>(null)

export function AuctionProvider({ id, children }: { id: string; children: ReactNode }) {
  const { userId, adminRole } = useAuth()
  const [data, setData] = useState<Data>(EMPTY)
  const [pending, setPending] = useState<PendingBid | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [connection, setConnection] = useState<Connection>('connecting')
  const [clockOffsetMs, setClockOffsetMs] = useState(0)
  const [announcement, setAnnouncement] = useState<Announcement | null>(null)
  const [online, setOnline] = useState<string[]>([])

  const idRef = useRef(id); idRef.current = id
  const dataRef = useRef<Data>(EMPTY); dataRef.current = data
  const offsetRef = useRef(0); offsetRef.current = clockOffsetMs
  const seq = useRef<Record<string, number>>({})
  const lastEventId = useRef<number | null>(null)
  const dirty = useRef<Set<Slice>>(new Set())
  const timer = useRef<number | null>(null)
  const historyTimer = useRef<number | null>(null)
  const isAdminRef = useRef(false)
  const teamIds = useRef<string[]>([])           // set the moment the teams arrive: dataRef only follows after React's next render

  const patch = useCallback((p: Partial<Data>) => setData(d => ({ ...d, ...p })), [])

  /**
   * The ONLY way auction_state is written after the first load. Version-guarded (acceptState), so a late realtime event,
   * a slow refetch or a slow bid response can never replace a newer state, and it returns the same object when nothing
   * changed so React skips the render. A state of another auction (a response that outlived a navigation) is ignored.
   */
  const putState = useCallback((next: AuctionState | null | undefined) => {
    if (!next || next.auction_id !== idRef.current) return
    setData(d => { const s = acceptState(d.state, next); return s === d.state ? d : { ...d, state: s } })
  }, [])

  const applyBid = useCallback((result: BidResult) => {
    putState(result.state)
    const b = result.bid
    if (b && b.auction_id === idRef.current) setData(d => { const l = upsertBid(d.bids, b); return l === d.bids ? d : { ...d, bids: l } })
  }, [putState])

  const setOptimisticBid = useCallback((teamId: string, amount: number) => {
    const d = dataRef.current
    if (!d.state || !d.settings || d.state.status !== 'running') return
    // every accepted bid restarts the clock at timer_reset_seconds (place_bid, migration 0009). The server's deadline replaces this one.
    setPending({ teamId, amount, baseVersion: d.state.version, deadlineMs: Date.now() + offsetRef.current + d.settings.timer_reset_seconds * 1000 })
  }, [])
  const clearOptimisticBid = useCallback((teamId: string, amount: number) => {
    setPending(p => (p && p.teamId === teamId && p.amount === amount ? null : p))
  }, [])

  const fetchSlice = useCallback(async (slice: Slice): Promise<void> => {
    const token = (seq.current[slice] = (seq.current[slice] ?? 0) + 1)
    const fresh = () => seq.current[slice] === token          // drop responses that were overtaken by a newer request
    const must = <T,>(r: { data: T | null; error: { message: string } | null }): T | null => { if (r.error) throw new Error(r.error.message); return r.data }
    switch (slice) {
      case 'auction': { const v = must(await supabase.from('auctions').select('*').eq('id', id).maybeSingle()); if (fresh()) patch({ auction: v as Auction | null }); break }
      case 'settings': { const v = must(await supabase.from('auction_settings').select('*').eq('auction_id', id).maybeSingle()); if (fresh()) patch({ settings: v as AuctionSettings | null }); break }
      case 'state': {
        const v = must(await supabase.from('auction_state').select('*').eq('auction_id', id).maybeSingle()) as AuctionState | null
        if (fresh()) putState(v)                               // never older than what Realtime or a bid response already delivered
        break
      }
      case 'teams': { const v = must(await supabase.from('auction_teams').select('*, team:teams(*)').eq('auction_id', id)); if (fresh()) { const t = ((v ?? []) as AuctionTeam[]).sort((a, b) => a.team.code.localeCompare(b.team.code)); teamIds.current = t.map(x => x.id); patch({ teams: t }) } break }
      case 'pool': { const v = must(await supabase.from('auction_players').select('*, player:players(*)').eq('auction_id', id).order('seq')); if (fresh()) patch({ pool: (v ?? []) as PoolPlayer[] }); break }
      case 'squads': { const v = must(await supabase.from('team_squads').select('*').eq('auction_id', id)); if (fresh()) patch({ squads: (v ?? []) as Squad[] }); break }
      case 'controllers': {
        const ids = teamIds.current
        if (ids.length === 0) break
        const v = must(await supabase.from('team_controllers').select('auction_team_id, participant_id').in('auction_team_id', ids))
        if (fresh()) patch({ controllers: (v ?? []) as Controller[] })
        break
      }
      case 'participants': { const v = must(await supabase.from('participants').select('*').eq('auction_id', id).order('joined_at')); if (fresh()) patch({ participants: (v ?? []) as Participant[] }); break }
      case 'bids': {
        const v = must(await supabase.from('bids').select('*').eq('auction_id', id).eq('is_void', false).order('created_at', { ascending: false }).limit(400))
        // a bid delivered by Realtime or by the bid response while this request was in flight is newer than the snapshot: keep it
        if (fresh()) setData(d => ({ ...d, bids: mergeFetchedBids((v ?? []) as Bid[], d.bids) }))
        break
      }
      case 'events': {
        const v = (must(await supabase.from('auction_events').select('*').eq('auction_id', id).order('id', { ascending: false }).limit(60)) ?? []) as AuctionEvent[]
        if (!fresh()) break
        setData(d => ({ ...d, events: mergeFetchedEvents(v, d.events) }))
        const maxId = v.length ? v[0].id : 0
        if (lastEventId.current === null) { lastEventId.current = maxId; break }     // first load: do not replay history as announcements
        const fresher = v.filter(e => e.id > (lastEventId.current ?? 0)).sort((a, b) => a.id - b.id)  // duplicate events cannot re-fire
        lastEventId.current = Math.max(lastEventId.current, maxId)
        for (const e of fresher) {
          if (e.kind === 'player_sold' || e.kind === 'player_unsold') {
            const p = e.payload as { auction_player_id?: string; team?: string | null; price?: number | null }
            if (p.auction_player_id) setAnnouncement({ eventId: e.id, kind: e.kind === 'player_sold' ? 'sold' : 'unsold', auctionPlayerId: p.auction_player_id, teamId: p.team ?? null, price: p.price ?? null })
          }
        }
        break
      }
      case 'history': {
        if (!isAdminRef.current) break
        const v = must(await supabase.from('auction_action_history').select('id, auction_id, user_id, action_type, reason, status, created_at').eq('auction_id', id).order('id', { ascending: false }).limit(80))
        if (fresh()) patch({ history: (v ?? []) as HistoryRow[] })
        break
      }
      case 'invitation': {
        if (!isAdminRef.current) break
        const v = must(await supabase.from('auction_invitations').select('*').eq('auction_id', id).maybeSingle())
        if (fresh()) patch({ invitation: v as Invitation | null })
        break
      }
    }
  }, [id, patch, putState])

  const refresh = useCallback(async (slices: Slice[] = ALL) => {
    try {
      // teams must be known before controllers can be scoped
      const first = slices.filter(s => s !== 'controllers')
      await Promise.all(first.map(fetchSlice))
      if (slices.includes('controllers')) await fetchSlice('controllers')
    } catch (e) { setError(errMsg(e)); throw e }
  }, [fetchSlice])

  const schedule = useCallback((slices: Slice[]) => {
    slices.forEach(s => dirty.current.add(s))
    if (timer.current) return
    // Coalesce only events received in the same browser task. Do not add a
    // fixed 20ms wait to Realtime updates; authoritative auction_state and
    // auction_players rows are applied directly in their handlers above.
    timer.current = window.setTimeout(() => {
      timer.current = null
      const s = Array.from(dirty.current)
      dirty.current.clear()
      if (s.length) void refresh(s).catch(() => setConnection('reconnecting'))
    }, 0)
  }, [refresh])

  /** The Undo/Redo label is the only thing a bid changes in the history, so during a burst of bids it is refreshed at most about once a second. */
  const scheduleHistory = useCallback(() => {
    if (!isAdminRef.current || historyTimer.current) return
    historyTimer.current = window.setTimeout(() => {
      historyTimer.current = null
      void refresh(['history']).catch(() => undefined)
    }, 800)
  }, [refresh])

  // ---- clock skew (display only; the database owns the deadline)
  const measureClock = useCallback(async () => {
    const samples: Array<{ rtt: number; offset: number }> = []
    for (let i = 0; i < 3; i++) {
      try {
        const t0 = Date.now(); const s = await api.serverNow(); const t1 = Date.now()
        samples.push({ rtt: t1 - t0, offset: new Date(s).getTime() - (t0 + t1) / 2 })
      } catch { /* offline: keep previous offset */ }
    }
    if (samples.length) setClockOffsetMs(Math.round(samples.sort((a, b) => a.rtt - b.rtt)[0].offset))
  }, [])

  // ---- initial load
  useEffect(() => {
    let live = true
    setLoading(true); setError(null); setData(EMPTY); setPending(null); lastEventId.current = null; seq.current = {}; teamIds.current = []
    ;(async () => {
      try {
        // Read the auction row directly and use that response immediately.
        // fetchSlice('auction') only schedules a React state update; dataRef.current
        // can still contain the previous EMPTY value until React renders.
        const { data: auctionRow, error: auctionError } = await supabase
          .from('auctions')
          .select('*')
          .eq('id', id)
          .maybeSingle()

        if (auctionError) throw auctionError
        if (!live) return

        if (!auctionRow) {
          setError('This auction does not exist, or you do not have access to it.')
          return
        }

        patch({ auction: auctionRow as Auction })
        isAdminRef.current =
          !!adminRole && (adminRole === 'owner' || auctionRow.created_by === userId)

        await Promise.all(ALL.filter(s => s !== 'auction' && s !== 'controllers').map(fetchSlice))
        if (!live) return
        await fetchSlice('controllers')
        if (!live) return
        void measureClock()
      } catch (e) { if (live) setError(errMsg(e)) }
      finally { if (live) setLoading(false) }
    })()
    return () => { live = false }
  }, [id, adminRole, userId, fetchSlice, measureClock])

  // ---- realtime + reconnection
  useEffect(() => {
    const channel = supabase.channel(`auction:${id}`, { config: { presence: { key: userId ?? 'anon' } } })
    channel.on('presence', { event: 'sync' }, () => setOnline(Object.keys(channel.presenceState())))
    const onTable = (table: string, filter: string | undefined, slices: Slice[]) =>
      channel.on('postgres_changes', { event: '*', schema: 'public', table, ...(filter ? { filter } : {}) }, payload => {
        if (table === 'auction_state' && payload.new && 'version' in payload.new) {
          // the event carries the complete row: apply it directly (stale-event protection by version), no refetch
          const next = payload.new
          putState(next as AuctionState)
          return
        }
        if (table === 'auction_players') {
          // Player presentation/sale/unsold updates are applied directly from the
          // Realtime row. Keep the already-loaded joined `player` object so the
          // participant screen can render the photo and player details immediately
          // without waiting for a full auction_players + players SELECT.
          if (payload.eventType === 'DELETE') {
            const oldRow = payload.old as { id?: string } | null
            if (oldRow?.id) {
              setData(d => {
                const next = d.pool.filter(p => p.id !== oldRow.id)
                return next.length === d.pool.length ? d : { ...d, pool: next }
              })
            }
            return
          }

          const row = payload.new as Partial<PoolPlayer> & { id?: string }
          if (row?.id) {
            const alreadyLoaded = dataRef.current.pool.some(p => p.id === row.id)
            setData(d => {
              const next = d.pool.map(existing =>
                existing.id === row.id
                  ? { ...existing, ...row, player: existing.player }
                  : existing,
              )
              return alreadyLoaded ? { ...d, pool: next } : d
            })
            // An unexpected new row is rare (e.g. admin adds a player). Fetch only
            // then; normal player changes never trigger a pool-wide refetch.
            if (!alreadyLoaded) schedule(['pool'])
          }
          return
        }
        if (table === 'bids' && payload.new && 'id' in payload.new) {
          // INSERT (a new bid), UPDATE (undo voids it, redo restores it): all handled in place, a bid never needs a round trip
          const b = payload.new
          setData(d => { const l = upsertBid(d.bids, b as Bid); return l === d.bids ? d : { ...d, bids: l } })
          return
        }
        if (table === 'bids' && payload.eventType === 'DELETE') {
          const gone = (payload.old as { id?: string } | null)?.id
          if (gone) setData(d => { const l = removeBid(d.bids, gone); return l === d.bids ? d : { ...d, bids: l } })
          return
        }
        if (table === 'auction_events' && payload.eventType === 'INSERT' && payload.new) {
          const e = payload.new as AuctionEvent
          if (e.kind === 'bid_placed') {
            // a bid event changes nothing but the event list and the Undo label: no controllers/invitation/history fan-out.
            // lastEventId is left alone on purpose: only the 'events' refetch decides which sold/unsold events to announce.
            setData(d => { const l = upsertEvent(d.events, e); return l === d.events ? d : { ...d, events: l } })
            scheduleHistory()
            return
          }
        }
        schedule(slices)
      })
    onTable('auctions', `id=eq.${id}`, ['auction'])
    onTable('auction_settings', `auction_id=eq.${id}`, ['settings'])
    onTable('auction_state', `auction_id=eq.${id}`, ['state'])
    onTable('auction_teams', `auction_id=eq.${id}`, ['teams'])
    onTable('auction_players', `auction_id=eq.${id}`, ['pool'])
    onTable('team_squads', `auction_id=eq.${id}`, ['squads'])
    onTable('team_controllers', undefined, ['controllers', 'participants'])
    onTable('participants', `auction_id=eq.${id}`, ['participants'])
    onTable('auction_invitations', `auction_id=eq.${id}`, ['invitation'])
    onTable('bids', `auction_id=eq.${id}`, ['bids'])
    onTable('auction_events', `auction_id=eq.${id}`, ['events', 'history', 'controllers'])
    onTable('auction_action_history', `auction_id=eq.${id}`, ['history'])
    channel.subscribe(status => {
      if (status === 'SUBSCRIBED') {
        setConnection('live')
        void channel.track({ at: Date.now() })
        // Always reconcile after the channel is ready. This closes the race where a
        // database change happens after the initial SELECT but before Realtime subscribes.
        void measureClock()
        schedule(ALL)
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') setConnection('reconnecting')
    })

    const onOnline = () => { void measureClock(); schedule(ALL) }
    const onOffline = () => setConnection('reconnecting')
    const onVisible = () => { if (document.visibilityState === 'visible') { void measureClock(); schedule(ALL) } }
    window.addEventListener('online', onOnline); window.addEventListener('offline', onOffline)
    document.addEventListener('visibilitychange', onVisible)

    // Safety net only: Realtime is primary; this version poll recovers missed state events.
    const poll = window.setInterval(async () => {
      const { data: row, error: e } = await supabase.from('auction_state').select('version').eq('auction_id', id).maybeSingle()
      if (e) { setConnection('reconnecting'); return }
      if (row && row.version > (dataRef.current.state?.version ?? -1)) schedule(ALL)
    }, 4000)
    const clockTick = window.setInterval(() => { void measureClock() }, 60000)

    return () => {
      window.removeEventListener('online', onOnline); window.removeEventListener('offline', onOffline)
      document.removeEventListener('visibilitychange', onVisible)
      window.clearInterval(poll); window.clearInterval(clockTick)
      if (timer.current) { window.clearTimeout(timer.current); timer.current = null }
      if (historyTimer.current) { window.clearTimeout(historyTimer.current); historyTimer.current = null }
      void supabase.removeChannel(channel)
    }
  }, [id, userId, schedule, scheduleHistory, putState, measureClock])

  // ---- expiry: any client may ask; the database only acts if the stored deadline has really passed.
  // This always follows the AUTHORITATIVE deadline (data.state), never the painted one.
  const st = data.state
  useEffect(() => {
    if (!st || st.status !== 'running' || !st.timer_ends_at) return
    const deadline = st.timer_ends_at
    const ends = new Date(deadline).getTime()
    let stop = false
    let inflight = false
    const attempt = async () => {
      if (stop || inflight) return
      const cur = dataRef.current.state
      if (!cur || cur.status !== 'running' || cur.timer_ends_at !== deadline) return   // a newer bid moved the deadline: this callback is stale
      inflight = true
      try { const r = await api.settleIfExpired(id); if (r !== 'noop') schedule(['state', 'pool', 'teams', 'squads', 'bids', 'events', 'history']) } catch { /* network: next tick retries */ }
      inflight = false
    }
    const first = window.setTimeout(attempt, Math.max(0, ends - (Date.now() + offsetRef.current)) + 350)
    const retry = window.setInterval(() => { if (Date.now() + offsetRef.current > ends + 350) void attempt() }, 1500)
    return () => { stop = true; window.clearTimeout(first); window.clearInterval(retry) }
  }, [id, st?.status, st?.timer_ends_at, st?.version, schedule])   // eslint-disable-line react-hooks/exhaustive-deps

  // what the screen shows: the authoritative state, with a not-yet-answered click painted over it
  const shownState = useMemo(() => withPendingBid(data.state, pending), [data.state, pending])
  const shownRef = useRef<AuctionState | null>(null); shownRef.current = shownState

  const remainingMs = useCallback((): number | null => {
    const s = shownRef.current
    if (!s) return null
    if (s.status === 'paused') return s.paused_remaining_ms
    if (s.status === 'running' && s.timer_ends_at) return Math.max(0, new Date(s.timer_ends_at).getTime() - (Date.now() + offsetRef.current))
    return null
  }, [])

  const value = useMemo<AuctionCtx>(() => {
    const myParticipant = data.participants.find(p => p.user_id === userId) ?? null
    const myTeamIds = myParticipant ? data.controllers.filter(c => c.participant_id === myParticipant.id).map(c => c.auction_team_id) : []
    const isAdmin = !!adminRole && !!data.auction && (adminRole === 'owner' || data.auction.created_by === userId)
    return {
      ...data, state: shownState, id, loading, error, connection, clockOffsetMs, isAdmin, myParticipant, myTeamIds, announcement, online,
      dismissAnnouncement: () => setAnnouncement(null), refresh, remainingMs, applyBid, setOptimisticBid, clearOptimisticBid,
    }
  }, [data, shownState, id, loading, error, connection, clockOffsetMs, userId, adminRole, announcement, online, refresh, remainingMs, applyBid, setOptimisticBid, clearOptimisticBid])

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useAuction(): AuctionCtx {
  const c = useContext(Ctx)
  if (!c) throw new Error('useAuction outside AuctionProvider')
  return c
}

/** Re-renders ~10x/s with the remaining time. Components that don't show a clock never subscribe to this. */
export function useRemainingMs(): number | null {
  const { remainingMs, state } = useAuction()
  const [v, setV] = useState<number | null>(remainingMs())
  useEffect(() => {
    setV(remainingMs())
    if (state?.status !== 'running') return
    const t = window.setInterval(() => setV(remainingMs()), 100)
    return () => window.clearInterval(t)
  }, [state?.status, state?.timer_ends_at, state?.paused_remaining_ms, state?.version, remainingMs])
  return v
}
