
import { useEffect, useRef } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { api } from '../../services/api'
import { useAuction } from '../../state/AuctionProvider'
import { useAdminActions } from '../../state/useAdminActions'
import { Button } from '../../components/ui/Button'
import { TeamMark } from '../../components/TeamMark'
import { formatLakh } from '../../lib/money'
import { cn } from '../../lib/cn'

export default function Lobby() {
  const {
    id,
    auction,
    settings,
    state,
    teams,
    participants,
    controllers,
    myParticipant,
    myTeamIds,
    online,
    isAdmin,
  } = useAuction()

  const { busy, run } = useAdminActions()
  const nav = useNavigate()
  const was = useRef(state?.status)

  useEffect(() => {
    // Enter the room automatically when the auctioneer starts.
    if (
      was.current === 'lobby' &&
      state &&
      state.status !== 'lobby' &&
      state.status !== 'ended' &&
      !isAdmin
    ) {
      nav(`/auction/${id}/live`)
    }

    was.current = state?.status
  }, [state, id, nav, isAdmin])

  if (!auction || !settings || !state) return null

  const approved = participants.filter(p => p.status === 'approved')

  const name = (pid: string) =>
    participants.find(p => p.id === pid)?.display_name ?? '—'

  const locked = state.status !== 'lobby'

  // Exactly one team per participant.
  const canClaimMore = myTeamIds.length === 0

  const allTaken =
    teams.length > 0 &&
    teams.every(t =>
      controllers.some(c => c.auction_team_id === t.id)
    )

  return (
    <main className="mx-auto max-w-[1280px] px-4 py-6">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="label mb-1.5">
            {auction.season} · {auction.auction_type}
          </p>

          <h1 className="display text-[32px]">
            Choose your franchise
          </h1>

          <p className="mt-1.5 text-[13px] text-slate-400">
            {myParticipant ? (
              <>
                You are in as{' '}
                <span className="text-slate-100">
                  {myParticipant.display_name}
                </span>
                .{' '}
              </>
            ) : null}

            {locked
              ? 'Team selection is locked.'
              : allTaken
                ? 'All teams are taken. Ask someone to release theirs if you still need one.'
                : `${teams.length - new Set(controllers.map(c => c.auction_team_id)).size} of ${teams.length} teams still open.`}
          </p>
        </div>

        {state.status !== 'lobby' &&
          state.status !== 'ended' && (
            <Link to={`/auction/${id}/live`}>
              <Button variant="primary" size="lg">
                Enter live auction
              </Button>
            </Link>
          )}

        {state.status === 'ended' && (
          <Link to={`/auction/${id}/results`}>
            <Button variant="primary" size="lg">
              View results
            </Button>
          </Link>
        )}
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <section
          aria-label="Teams"
          className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3"
        >
          {teams.map(t => {
            const owners = controllers.filter(
              c => c.auction_team_id === t.id
            )

            const mine = myTeamIds.includes(t.id)

            const taken = owners.length > 0 && !mine

            return (
              <article
                key={t.id}
                className={cn(
                  'relative overflow-hidden rounded border bg-ink-900',
                  mine
                    ? 'border-accent/70'
                    : 'border-line'
                )}
              >
                <span
                  className="absolute inset-x-0 top-0 h-[3px]"
                  style={{
                    background: t.team.primary_color,
                  }}
                  aria-hidden
                />

                <div className="flex items-center gap-3 px-4 pb-3 pt-4">
                  <TeamMark team={t.team} size="md" />

                  <div className="min-w-0">
                    <h2 className="truncate text-[14px] font-medium text-slate-100">
                      {t.team.name}
                    </h2>

                    <p className="text-xs text-slate-500">
                      {settings.max_squad} squad slots ·{' '}
                      {settings.max_overseas} overseas
                    </p>
                  </div>
                </div>

                <dl className="grid grid-cols-2 border-t border-line text-center">
                  <div className="border-r border-line px-2 py-2.5">
                    <dt className="label">Purse</dt>

                    <dd className="num mt-1 text-[22px] text-slate-50">
                      {formatLakh(t.budget_lakh)}
                    </dd>
                  </div>

                  <div className="px-2 py-2.5">
                    <dt className="label">Controlled by</dt>

                    <dd className="mt-1 truncate px-1 text-[13px] text-slate-200">
                      {owners.length ? (
                        owners
                          .map(o => name(o.participant_id))
                          .join(', ')
                      ) : (
                        <span className="text-slate-500">
                          Open
                        </span>
                      )}
                    </dd>
                  </div>
                </dl>

                <div className="border-t border-line px-4 py-2.5">
                  {mine ? (
                    <Button
                      size="sm"
                      block
                      disabled={locked}
                      loading={busy === `r${t.id}`}
                      onClick={() =>
                        void run(
                          `r${t.id}`,
                          () => api.releaseTeam(id, t.id),
                          `${t.team.code} released`
                        )
                      }
                    >
                      Release {t.team.code}
                    </Button>
                  ) : taken ? (
                    // Team is owned by another participant.
                    // Keep the button visible but disabled.
                    <Button
                      size="sm"
                      block
                      variant="secondary"
                      disabled
                    >
                      Taken by{' '}
                      {owners
                        .map(o => name(o.participant_id))
                        .join(', ')}
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      block
                      variant="primary"
                      disabled={
                        locked ||
                        !myParticipant ||
                        !canClaimMore
                      }
                      loading={busy === `c${t.id}`}
                      onClick={() =>
                        void run(
                          `c${t.id}`,
                          () => api.claimTeam(id, t.id),
                          `You are now ${t.team.code}`
                        )
                      }
                    >
                      {!myParticipant
                        ? 'Participants only'
                        : !canClaimMore
                          ? 'Release your team first'
                          : `Claim ${t.team.code}`}
                    </Button>
                  )}
                </div>
              </article>
            )
          })}
        </section>

        <aside className="space-y-4">
          <section className="panel">
            <div className="panel-head">
              <h2 className="label">Participants</h2>

              <span className="num text-[16px] text-slate-300">
                {approved.length}
                <span className="text-slate-600">
                  {' '}
                  / {settings.max_participants}
                </span>
              </span>
            </div>

            <ul className="divide-y divide-line">
              {participants
                .filter(
                  p =>
                    p.status !== 'removed' &&
                    p.status !== 'rejected'
                )
                .map(p => {
                  const owned = teams.filter(t =>
                    controllers.some(
                      c =>
                        c.participant_id === p.id &&
                        c.auction_team_id === t.id
                    )
                  )

                  return (
                    <li
                      key={p.id}
                      className="flex items-center justify-between gap-3 px-4 py-2.5"
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <span
                          className={cn(
                            'h-1.5 w-1.5 shrink-0 rounded-full',
                            online.includes(p.user_id)
                              ? 'bg-sold'
                              : 'bg-ink-500'
                          )}
                          title={
                            online.includes(p.user_id)
                              ? 'Online'
                              : 'Offline'
                          }
                        />

                        <span className="truncate text-[13px] text-slate-100">
                          {p.display_name}

                          {p.id === myParticipant?.id && (
                            <span className="ml-1.5 text-xs text-slate-500">
                              you
                            </span>
                          )}
                        </span>
                      </span>

                      <span className="flex shrink-0 items-center gap-1">
                        {p.status === 'pending' && (
                          <span className="text-[11px] uppercase tracking-wider text-warn">
                            pending
                          </span>
                        )}

                        {owned.map(t => (
                          <TeamMark
                            key={t.id}
                            team={t.team}
                            size="xs"
                          />
                        ))}
                      </span>
                    </li>
                  )
                })}

              {participants.length === 0 && (
                <li className="px-4 py-6 text-center text-[13px] text-slate-500">
                  No one else has joined yet.
                </li>
              )}
            </ul>
          </section>

          <section className="panel p-4 text-[13px] text-slate-400">
            <h2 className="label mb-2">
              Ground rules
            </h2>

            <p>
              Purse {formatLakh(settings.purse_lakh)} · squad{' '}
              {settings.min_squad}–{settings.max_squad} · overseas{' '}
              {settings.max_overseas} (XI{' '}
              {settings.max_overseas_xi}). Clock{' '}
              {settings.timer_seconds}s,{' '}
              {settings.timer_reset_seconds}s after each bid.
            </p>
          </section>

          {isAdmin && state.status === 'lobby' && (
            <Link
              to={`/admin/auctions/${id}`}
              className="block text-[13px] text-accent hover:underline"
            >
              Manage this auction →
            </Link>
          )}
        </aside>
      </div>
    </main>
  )
}
