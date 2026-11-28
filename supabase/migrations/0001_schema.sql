-- IPL Auction Platform: core schema
-- All money is stored as integer LAKH (1 crore = 100 lakh) to avoid float errors.

create extension if not exists pgcrypto;

-- ---------- identity ----------
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text,
  email text,
  created_at timestamptz not null default now()
);

create table public.admin_roles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  role text not null default 'admin' check (role in ('owner','admin')),
  granted_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);

-- The first real (non-anonymous) sign-up becomes owner; everyone else needs a grant.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(new.is_anonymous, false) then
    return new;
  end if;
  insert into public.profiles(id, full_name, email)
  values (new.id, new.raw_user_meta_data->>'full_name', new.email)
  on conflict (id) do nothing;
  if not exists (select 1 from public.admin_roles) then
    insert into public.admin_roles(user_id, role) values (new.id, 'owner');
  end if;
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
for each row execute function public.handle_new_user();

-- ---------- reference data ----------
create table public.teams (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null,
  primary_color text not null,
  secondary_color text,
  logo_path text
);

create table public.players (
  id uuid primary key default gen_random_uuid(),
  full_name text not null,
  country text,
  nationality text,
  role text not null check (role in ('Batter','Bowler','All-Rounder','Wicketkeeper-Batter')),
  batting_style text,
  bowling_style text,
  is_overseas boolean not null,
  is_capped boolean,
  category text,                       -- Marquee, Capped Indian, Uncapped Indian, Overseas, Emerging, ...
  ipl_experience_years int,
  previous_team text,
  base_price_lakh bigint not null check (base_price_lakh > 0),
  image_path text,                     -- Supabase Storage path
  stats jsonb not null default '{}',   -- missing values simply absent -> UI shows N/A
  source_note text,                    -- where this record was verified from
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);
create index players_name_idx on public.players (lower(full_name));

-- ---------- auctions ----------
create table public.auctions (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  description text,
  season text not null default 'IPL 2025',
  auction_type text not null default 'Mega Auction',
  created_by uuid not null references auth.users(id),
  status text not null default 'lobby'
    check (status in ('lobby','running','paused','ended')),
  created_at timestamptz not null default now()
);

create table public.auction_settings (
  auction_id uuid primary key references public.auctions(id) on delete cascade,
  purse_lakh bigint not null default 12000 check (purse_lakh > 0),
  min_squad int not null default 18,
  max_squad int not null default 25,
  max_overseas int not null default 8,
  max_overseas_xi int not null default 4,
  max_wicketkeepers int,
  max_batters int,
  max_bowlers int,
  max_all_rounders int,
  max_participants int not null default 4,
  allow_multi_team boolean not null default false,
  allow_shared_team boolean not null default false,
  require_approval boolean not null default false,
  timer_seconds int not null default 30 check (timer_seconds between 3 and 600),
  timer_reset_seconds int not null default 15 check (timer_reset_seconds between 3 and 600),
  auto_increment boolean not null default true,
  manual_increment_lakh bigint,
  -- ordered ascending by "from": increment applies when current bid >= from
  bid_increments jsonb not null default
    '[{"from":0,"inc":10},{"from":100,"inc":20},{"from":200,"inc":25},{"from":500,"inc":50},{"from":1000,"inc":100}]'
);

create table public.auction_invitations (
  id uuid primary key default gen_random_uuid(),
  auction_id uuid not null references public.auctions(id) on delete cascade,
  code text not null unique,
  enabled boolean not null default true,
  expires_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index one_active_invite_per_auction
  on public.auction_invitations(auction_id) where enabled;

create table public.auction_teams (
  id uuid primary key default gen_random_uuid(),
  auction_id uuid not null references public.auctions(id) on delete cascade,
  team_id uuid not null references public.teams(id),
  budget_lakh bigint not null check (budget_lakh >= 0),
  spent_lakh bigint not null default 0,
  unique (auction_id, team_id),
  unique (id, auction_id),
  constraint purse_never_negative check (spent_lakh >= 0 and spent_lakh <= budget_lakh)
);

create table public.participants (
  id uuid primary key default gen_random_uuid(),
  auction_id uuid not null references public.auctions(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  display_name text not null,
  status text not null default 'approved' check (status in ('pending','approved','rejected','removed')),
  joined_at timestamptz not null default now(),
  last_seen_at timestamptz,
  unique (auction_id, user_id),
  unique (id, auction_id)
);

-- which participant controls which team
create table public.team_controllers (
  auction_team_id uuid not null references public.auction_teams(id) on delete cascade,
  participant_id uuid not null references public.participants(id) on delete cascade,
  primary key (auction_team_id, participant_id)
);

create table public.auction_players (
  id uuid primary key default gen_random_uuid(),
  auction_id uuid not null references public.auctions(id) on delete cascade,
  player_id uuid not null references public.players(id),
  seq int not null,
  base_price_lakh bigint not null check (base_price_lakh > 0),
  status text not null default 'upcoming'
    check (status in ('upcoming','live','sold','unsold','removed')),
  sold_to uuid references public.auction_teams(id),
  sold_price_lakh bigint,
  unique (auction_id, player_id),
  unique (id, auction_id),
  constraint sold_consistency check (
    (status = 'sold' and sold_to is not null and sold_price_lakh is not null)
    or (status <> 'sold' and sold_to is null and sold_price_lakh is null))
);
create index auction_players_status_idx on public.auction_players(auction_id, status, seq);

create table public.team_squads (
  auction_id uuid not null,
  auction_team_id uuid not null references public.auction_teams(id) on delete cascade,
  auction_player_id uuid not null,
  price_lakh bigint not null,
  acquired_at timestamptz not null default now(),
  primary key (auction_player_id),                -- a player can be in at most one squad
  foreign key (auction_player_id, auction_id) references public.auction_players(id, auction_id)
);
create index team_squads_team_idx on public.team_squads(auction_team_id);

-- exactly one row per auction: the authoritative live state
create table public.auction_state (
  auction_id uuid primary key references public.auctions(id) on delete cascade,
  status text not null default 'lobby' check (status in ('lobby','running','paused','ended')),
  current_auction_player_id uuid references public.auction_players(id),
  current_bid_lakh bigint,
  current_bidder_team_id uuid references public.auction_teams(id),
  timer_ends_at timestamptz,          -- set only while running
  paused_remaining_ms bigint,         -- set only while paused
  version bigint not null default 0,  -- bumps on every change; clients ignore stale events
  updated_at timestamptz not null default now()
);

create table public.bids (
  id uuid primary key default gen_random_uuid(),
  auction_id uuid not null references public.auctions(id) on delete cascade,
  auction_player_id uuid not null references public.auction_players(id),
  auction_team_id uuid not null references public.auction_teams(id),
  amount_lakh bigint not null,
  placed_by uuid references auth.users(id),
  client_bid_id uuid not null,        -- idempotency key: retries never double-bid
  is_void boolean not null default false,
  created_at timestamptz not null default now(),
  unique (auction_id, client_bid_id)
);
create index bids_player_idx on public.bids(auction_player_id, created_at desc);

create table public.auction_events (
  id bigint generated always as identity primary key,
  auction_id uuid not null references public.auctions(id) on delete cascade,
  kind text not null,
  payload jsonb not null default '{}',
  actor uuid,
  created_at timestamptz not null default now()
);
create index auction_events_idx on public.auction_events(auction_id, id desc);

-- undo/redo log. Each row holds full before/after snapshots of every affected record.
create table public.auction_action_history (
  id bigint generated always as identity primary key,
  auction_id uuid not null references public.auctions(id) on delete cascade,
  user_id uuid,
  action_type text not null,
  previous_state jsonb not null,
  new_state jsonb not null,
  reason text,
  status text not null default 'applied' check (status in ('applied','undone','superseded')),
  created_at timestamptz not null default now()
);
create index action_history_idx on public.auction_action_history(auction_id, id desc);

-- realtime
alter publication supabase_realtime add table
  public.auction_state, public.auction_players, public.auction_teams,
  public.team_squads, public.bids, public.participants, public.team_controllers,
  public.auction_events;
