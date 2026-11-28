
import { useEffect, useState } from 'react'
import type { ChangeEvent, FormEvent } from 'react'
import {
  Link,
  useLocation,
  useNavigate,
  useParams,
} from 'react-router-dom'

import { supabase } from '../lib/supabase'
import {
  adminResetPassword,
  adminSignIn,
  adminSignUp,
  joinWithCode,
} from '../services/auth'

import { useAuth } from '../state/AuthProvider'
import { Button } from '../components/ui/Button'
import { Field, Input, Segmented } from '../components/ui/Form'
import { useConfirm } from '../components/ui/Overlay'
import { Wordmark } from '../components/Wordmark'
import { TeamMark } from '../components/TeamMark'
import { errMsg } from '../lib/format'

import type { Team } from '../types/db'

type Tab = 'join' | 'admin'
type Mode = 'in' | 'up'

const JOIN_STORAGE_KEY = 'ipl-auction-join-form'
const INVITE_CODE_KEY = 'ipl-auction-invite-code'
const DISPLAY_NAME_KEY = 'ipl-auction-display-name'
const ACTIVE_TAB_KEY = 'ipl-auction-active-tab'

interface SavedJoinForm {
  code: string
  name: string
}

interface ParticipantAuction {
  id: string
  auction_id: string
  display_name: string
  status: string
  auctions: {
    name: string
    status: string
  } | null
}

function readJoinForm(): SavedJoinForm {
  try {
    const saved = window.sessionStorage.getItem(JOIN_STORAGE_KEY)

    if (saved) {
      return JSON.parse(saved) as SavedJoinForm
    }

    return {
      code: window.sessionStorage.getItem(INVITE_CODE_KEY) || '',
      name: window.sessionStorage.getItem(DISPLAY_NAME_KEY) || '',
    }
  } catch (error) {
    console.warn('Could not restore invite form:', error)
  }

  return { code: '', name: '' }
}

function Message({
  error,
  notice,
}: {
  error: string | null
  notice: string | null
}) {
  if (error) {
    return (
      <p
        role="alert"
        className="rounded border border-live/40 bg-live/10 px-3 py-2 text-[13px] text-live"
      >
        {error}
      </p>
    )
  }

  if (notice) {
    return (
      <p
        role="status"
        className="rounded border border-sold/40 bg-sold/10 px-3 py-2 text-[13px] text-sold"
      >
        {notice}
      </p>
    )
  }

  return null
}

function useRun() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const run = async (fn: () => Promise<string | void>) => {
    setBusy(true)
    setError(null)
    setNotice(null)

    try {
      const result = await fn()
      if (result) setNotice(result)
    } catch (e) {
      setError(errMsg(e))
    } finally {
      setBusy(false)
    }
  }

  return {
    busy,
    error,
    notice,
    run,
    clear: () => {
      setError(null)
      setNotice(null)
    },
  }
}

function JoinForm({ initialCode }: { initialCode: string }) {
  const nav = useNavigate()
  const confirm = useConfirm()

  const [saved] = useState(readJoinForm)

  const [code, setCode] = useState(() => {
    const savedCode = sessionStorage.getItem(INVITE_CODE_KEY)

    return (
      initialCode ||
      savedCode ||
      saved.code ||
      ''
    ).toUpperCase()
  })

  const [name, setName] = useState(() => {
    return (
      sessionStorage.getItem(DISPLAY_NAME_KEY) ||
      saved.name ||
      ''
    )
  })

  const { busy, error, run } = useRun()

  useEffect(() => {
    try {
      sessionStorage.setItem(INVITE_CODE_KEY, code)
      sessionStorage.setItem(DISPLAY_NAME_KEY, name)

      sessionStorage.setItem(
        JOIN_STORAGE_KEY,
        JSON.stringify({ code, name })
      )
    } catch (error) {
      console.warn('Could not save invite form:', error)
    }
  }, [code, name])

  useEffect(() => {
    if (initialCode) {
      setCode(initialCode.toUpperCase())
    }
  }, [initialCode])

  const submit = (e: FormEvent) => {
    e.preventDefault()

    void run(async () => {
      let result = await joinWithCode(code, name)

      if (
        result.returning &&
        result.display_name.trim().toLowerCase() !==
          name.trim().toLowerCase()
      ) {
        const asNew = await confirm({
          title: `This browser is already joined as ${result.display_name}`,
          body: (
            <>
              Joining again here would reuse{' '}
              <strong className="text-slate-100">
                {result.display_name}
              </strong>
              . If you are a different person, join as{' '}
              <strong className="text-slate-100">
                {name.trim()}
              </strong>{' '}
              instead. This changes the identity in this tab only.
            </>
          ),
          confirmLabel: `Join as ${name.trim()}`,
          cancelLabel: `Continue as ${result.display_name}`,
        })

        if (asNew) {
          result = await joinWithCode(code, name, {
            forceNew: true,
          })
        }
      }

      nav(`/auction/${result.auction_id}/lobby`)
    })
  }

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <Field
        label="Invite code"
        htmlFor="code"
        hint="Eight characters, from your auctioneer."
      >
        <Input
          id="code"
          value={code}
          onChange={e =>
            setCode(
              e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '')
            )
          }
          maxLength={8}
          className="h-11 font-display text-[22px] font-semibold tracking-[0.28em]"
          placeholder="IPL25X92"
          autoComplete="off"
          autoCapitalize="characters"
          required
        />
      </Field>

      <Field
        label="Display name"
        htmlFor="dname"
        hint="Shown to everyone in the auction."
      >
        <Input
          id="dname"
          value={name}
          onChange={e => setName(e.target.value)}
          maxLength={40}
          placeholder="e.g. Asha"
          autoComplete="nickname"
          required
        />
      </Field>

      <Message error={error} notice={null} />

      <Button
        type="submit"
        variant="primary"
        size="lg"
        block
        loading={busy}
        disabled={code.length < 6 || name.trim().length === 0}
      >
        Join auction
      </Button>
    </form>
  )
}

function AdminForm({ initialMode }: { initialMode: Mode }) {
  const nav = useNavigate()
  const loc = useLocation()

  const [mode, setMode] = useState<Mode>(initialMode)

  const [f, setF] = useState({
    name: '',
    email: '',
    pw: '',
    pw2: '',
  })

  const { busy, error, notice, run, clear } = useRun()

  const set = (k: keyof typeof f) =>
    (e: ChangeEvent<HTMLInputElement>) =>
      setF(x => ({ ...x, [k]: e.target.value }))

  const submit = (e: FormEvent) => {
    e.preventDefault()

    void run(async () => {
      if (mode === 'in') {
        await adminSignIn(f.email.trim(), f.pw)

        nav(
          (loc.state as { from?: string } | null)?.from ?? '/admin',
          { replace: true }
        )

        return
      }

      if (f.name.trim().length < 2) {
        throw new Error('Enter your full name')
      }

      if (f.pw.length < 8) {
        throw new Error('Password must be at least 8 characters')
      }

      if (f.pw !== f.pw2) {
        throw new Error('Passwords do not match')
      }

      await adminSignUp(
        f.name.trim(),
        f.email.trim(),
        f.pw
      )

      return 'Account created. Open the confirmation email we just sent, then come back and sign in.'
    })
  }

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <Segmented
        value={mode}
        onChange={m => {
          setMode(m)
          clear()
        }}
        options={[
          { value: 'in', label: 'Sign in' },
          { value: 'up', label: 'Register' },
        ]}
      />

      {mode === 'up' && (
        <Field label="Full name" htmlFor="fn">
          <Input
            id="fn"
            value={f.name}
            onChange={set('name')}
            autoComplete="name"
            required
          />
        </Field>
      )}

      <Field label="Email" htmlFor="em">
        <Input
          id="em"
          type="email"
          value={f.email}
          onChange={set('email')}
          autoComplete="email"
          required
        />
      </Field>

      <Field
        label="Password"
        htmlFor="pw"
        hint={mode === 'up' ? 'At least 8 characters.' : undefined}
      >
        <Input
          id="pw"
          type="password"
          value={f.pw}
          onChange={set('pw')}
          autoComplete={
            mode === 'in' ? 'current-password' : 'new-password'
          }
          required
        />
      </Field>

      {mode === 'up' && (
        <Field label="Confirm password" htmlFor="pw2">
          <Input
            id="pw2"
            type="password"
            value={f.pw2}
            onChange={set('pw2')}
            autoComplete="new-password"
            required
          />
        </Field>
      )}

      <Message error={error} notice={notice} />

      <Button
        type="submit"
        variant="primary"
        size="lg"
        block
        loading={busy}
      >
        {mode === 'in'
          ? 'Sign in'
          : 'Create administrator account'}
      </Button>

      {mode === 'in' && (
        <button
          type="button"
          disabled={!f.email || busy}
          className="text-[12px] text-slate-400 underline-offset-2 hover:text-white hover:underline disabled:opacity-40"
          onClick={() =>
            void run(async () => {
              await adminResetPassword(f.email.trim())
              return 'Password reset email sent. Check your inbox.'
            })
          }
        >
          Forgot password?
        </button>
      )}

      {mode === 'up' && (
        <p className="text-xs text-slate-500">
          New accounts can sign in after confirming their email.
          The system owner grants administrator rights.
        </p>
      )}
    </form>
  )
}

const STEPS: Array<[string, string]> = [
  [
    'Create',
    'The auctioneer sets purses, squad rules and the player pool, and gets an invite code.',
  ],
  [
    'Join',
    'Participants enter the code and a display name. No account or email needed.',
  ],
  [
    'Claim',
    'Each participant takes a franchise. Ten teams can be offered to as few as two people.',
  ],
  [
    'Bid',
    'The auctioneer presents players. The server runs the clock and checks every bid.',
  ],
]

export default function Landing({
  initialTab = 'join',
  initialMode = 'in',
}: {
  initialTab?: Tab
  initialMode?: Mode
}) {
  const { code } = useParams()
  const location = useLocation()
  const navigate = useNavigate()

  const { session, isAnonymous, adminRole } = useAuth()

  const [tab, setTab] = useState<Tab>(() => {
    if (code || initialTab === 'admin') return initialTab

    if (location.pathname.startsWith('/admin/')) {
      return 'admin'
    }

    const saved = sessionStorage.getItem(ACTIVE_TAB_KEY)

    return saved === 'admin' ? 'admin' : 'join'
  })

  useEffect(() => {
    sessionStorage.setItem(ACTIVE_TAB_KEY, tab)
  }, [tab])

  // Keep tab selection synchronized when navigation changes the route.
  useEffect(() => {
    if (location.pathname.startsWith('/admin/')) {
      setTab('admin')
    } else if (
      location.pathname === '/join' ||
      location.pathname === '/'
    ) {
      setTab('join')
    }
  }, [location.pathname])

  const [teams, setTeams] = useState<Team[]>([])
  const [mine, setMine] = useState<ParticipantAuction[]>([])

  useEffect(() => {
    let active = true

    void supabase
      .from('teams')
      .select('*')
      .order('code')
      .then(result => {
        if (active) {
          setTeams((result.data ?? []) as Team[])
        }
      })

    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    let active = true

    if (!session || !isAnonymous) {
      setMine([])
      return
    }

    void supabase
      .from('participants')
      .select(
        'id, auction_id, display_name, status, auctions(name, status)'
      )
      .order('joined_at', { ascending: false })
      .then(result => {
        if (active) {
          setMine(
            (result.data ?? []) as unknown as ParticipantAuction[]
          )
        }
      })

    return () => {
      active = false
    }
  }, [session, isAnonymous])

  return (
    <div className="flex min-h-screen flex-col">
      <header className="mx-auto flex w-full max-w-6xl items-center justify-between px-5 py-5">
        <Wordmark />

        {adminRole && (
          <Link
            to="/admin"
            className="text-[13px] text-slate-400 hover:text-white"
          >
            Open dashboard →
          </Link>
        )}
      </header>

      <main className="mx-auto grid w-full max-w-6xl flex-1 gap-10 px-5 pb-14 pt-6 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,420px)] lg:gap-16 lg:pt-14">
        <section className="animate-rise">
          <p className="label text-accent">IPL 2025 Mega Auction</p>

          <h1 className="display mt-3 text-[44px] sm:text-[60px]">
            Run the room.
            <br />
            Own the squad.
          </h1>

          <p className="mt-5 max-w-lg text-[15px] leading-relaxed text-slate-400">
            A live franchise auction for your own group. Purses,
            squad limits and overseas quotas are enforced by the
            database, the clock is kept on the server, and the
            auctioneer can pause, undo and resume at any moment.
          </p>

          <ol className="mt-9 max-w-xl divide-y divide-line border-y border-line">
            {STEPS.map(([title, description], index) => (
              <li
                key={title}
                className="grid grid-cols-[2rem_4.5rem_minmax(0,1fr)] items-baseline gap-2 py-3 sm:grid-cols-[2.25rem_5rem_minmax(0,1fr)]"
              >
                <span className="num text-[15px] text-accent">
                  {String(index + 1).padStart(2, '0')}
                </span>

                <span className="display text-[16px] text-slate-100">
                  {title}
                </span>

                <span className="text-[13px] text-slate-400">
                  {description}
                </span>
              </li>
            ))}
          </ol>

          {teams.length > 0 && (
            <div className="mt-8">
              <p className="label mb-2.5">Ten franchises</p>

              <div className="flex flex-wrap gap-1.5">
                {teams.map(team => (
                  <TeamMark
                    key={team.id}
                    team={team}
                    size="sm"
                  />
                ))}
              </div>
            </div>
          )}
        </section>

        <section
          className="animate-rise self-start"
          style={{ animationDelay: '60ms' }}
        >
          <div className="panel">
            <div className="flex border-b border-line" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'join'}
                onClick={() => {
                  setTab('join')
                  sessionStorage.setItem(ACTIVE_TAB_KEY, 'join')
                  navigate('/join')
                }}
                className={`flex-1 border-b-2 px-4 py-3.5 text-[13px] font-medium transition-colors ${
                  tab === 'join'
                    ? 'border-accent text-white'
                    : 'border-transparent text-slate-500 hover:text-slate-300'
                }`}
              >
                Join an auction
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={tab === 'admin'}
                onClick={() => {
                  setTab('admin')
                  sessionStorage.setItem(ACTIVE_TAB_KEY, 'admin')
                  navigate('/admin/login')
                }}
                className={`flex-1 border-b-2 px-4 py-3.5 text-[13px] font-medium transition-colors ${
                  tab === 'admin'
                    ? 'border-accent text-white'
                    : 'border-transparent text-slate-500 hover:text-slate-300'
                }`}
              >
                Administrator
              </button>
            </div>

            <div className="p-5">
              {tab === 'join' ? (
                <JoinForm initialCode={code ?? ''} />
              ) : (
                <AdminForm initialMode={initialMode} />
              )}
            </div>
          </div>

          {mine.length > 0 && (
            <div className="panel mt-4">
              <div className="panel-head">
                <span className="label">
                  Your auctions on this device
                </span>
              </div>

              <ul className="divide-y divide-line">
                {mine.map(participant => (
                  <li key={participant.id}>
                    <Link
                      to={`/auction/${participant.auction_id}/lobby`}
                      className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-ink-850"
                    >
                      <span className="min-w-0">
                        <span className="block truncate text-[13px] text-slate-100">
                          {participant.auctions?.name ??
                            'Awaiting approval'}
                        </span>

                        <span className="text-xs text-slate-500">
                          as {participant.display_name}
                        </span>
                      </span>

                      <span className="text-xs capitalize text-slate-400">
                        {participant.status === 'approved'
                          ? participant.auctions?.status ?? ''
                          : participant.status}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      </main>

      <footer className="mx-auto w-full max-w-6xl border-t border-line px-5 py-5 text-xs text-slate-600">
        Team marks are text monograms. Player details and photographs
        come from the shared master database kept by the platform owner;
        every auction runs independently on top of it.
      </footer>
    </div>
  )
}
