
-- ============================================================
-- IPL 2025 MOCK AUCTION: IMPORT ALL 225 PLAYERS
-- All players are auctionable, including originally retained
-- players. Original retention information is kept as metadata.
-- ============================================================

-- 1. Store the original IPL roster information.
create table if not exists public.ipl_2025_player_roster (
  player_id text primary key,
  source_id text,
  player_uuid uuid not null references public.players(id) on delete cascade,
  full_name text not null,
  role text not null,
  batting_style text,
  bowling_style text,
  nationality text,
  player_type text,
  team text,
  team_code text,
  base_price text,
  base_price_unit text,
  base_price_type_original text,
  auction_status text,
  image_url text,
  country text,
  is_overseas boolean not null,
  base_price_lakh bigint not null,
  base_price_inr text,
  base_price_type text,
  base_price_note text,
  role_source text,
  raw_data jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists ipl_2025_roster_name_idx
  on public.ipl_2025_player_roster (lower(full_name));

create index if not exists ipl_2025_roster_team_idx
  on public.ipl_2025_player_roster (team_code);

-- 2. Secure the roster table.
alter table public.ipl_2025_player_roster enable row level security;

drop policy if exists ipl_2025_roster_read
  on public.ipl_2025_player_roster;

create policy ipl_2025_roster_read
  on public.ipl_2025_player_roster
  for select
  to authenticated
  using (true);

revoke all on public.ipl_2025_player_roster from anon, authenticated;
grant select on public.ipl_2025_player_roster to authenticated;

-- 3. Create the administrator-only import function.
create or replace function public.import_ipl_2025_players(p_players jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_record jsonb;
  v_player_uuid uuid;
  v_count integer := 0;
  v_player_id text;
  v_name text;
  v_role text;
  v_price bigint;
  v_invalid boolean;
begin

  -- Verify administrator access.
  if auth.uid() is null or not exists (
    select 1
    from public.admin_roles ar
    where ar.user_id = auth.uid()
  ) then
    raise exception 'Administrator access required';
  end if;

  -- Verify that the input is a JSON array.
  if jsonb_typeof(p_players) is distinct from 'array' then
    raise exception 'The import must be a JSON array';
  end if;

  -- This import expects exactly 225 records.
  if jsonb_array_length(p_players) <> 225 then
    raise exception 'Expected exactly 225 records. Received %',
      jsonb_array_length(p_players);
  end if;

  -- Validate all player records.
  select exists (
    select 1
    from jsonb_array_elements(p_players) as x(item)
    where
      nullif(trim(x.item->>'playerId'), '') is null
      or nullif(trim(x.item->>'name'), '') is null
      or coalesce(x.item->>'role', '') not in (
        'Batter',
        'Bowler',
        'All-Rounder',
        'Wicketkeeper-Batter'
      )
      or jsonb_typeof(x.item->'is_overseas') is distinct from 'boolean'
      or case
        when coalesce(x.item->>'base_price_lakh', '') ~ '^[0-9]+$'
        then (x.item->>'base_price_lakh')::numeric <= 0
          or (x.item->>'base_price_lakh')::numeric > 9223372036854775807
        else true
      end
  ) into v_invalid;

  if v_invalid then
    raise exception 'Invalid player data. Check playerId, name, role, is_overseas and base_price_lakh.';
  end if;

  -- Reject duplicate player IDs.
  if (
    select count(*)
    from jsonb_array_elements(p_players)
  ) <> (
    select count(distinct item->>'playerId')
    from jsonb_array_elements(p_players) as x(item)
  ) then
    raise exception 'Duplicate playerId values found';
  end if;

  -- Reject duplicate player names.
  if (
    select count(*)
    from jsonb_array_elements(p_players)
  ) <> (
    select count(distinct lower(trim(item->>'name')))
    from jsonb_array_elements(p_players) as x(item)
  ) then
    raise exception 'Duplicate player names found';
  end if;

  -- Import all 225 players.
  for v_record in
    select item
    from jsonb_array_elements(p_players) as x(item)
  loop

    v_player_id := trim(v_record->>'playerId');
    v_name := trim(v_record->>'name');
    v_role := v_record->>'role';
    v_price := (v_record->>'base_price_lakh')::bigint;

    -- Insert or update the auction-ready player.
    -- Every player is active, regardless of original auctionStatus.
    insert into public.players (
      full_name,
      country,
      nationality,
      role,
      batting_style,
      bowling_style,
      is_overseas,
      is_capped,
      category,
      previous_team,
      base_price_lakh,
      is_active,
      source_note,
      stats
    )
    values (
      v_name,
      coalesce(
        nullif(v_record->>'country', ''),
        nullif(v_record->>'nationality', '')
      ),
      coalesce(
        nullif(v_record->>'nationality', ''),
        nullif(v_record->>'country', '')
      ),
      v_role,
      nullif(v_record->>'battingStyle', ''),
      nullif(v_record->>'bowlingStyle', ''),
      (v_record->>'is_overseas')::boolean,
      null,
      null,
      nullif(v_record->>'teamCode', ''),
      v_price,
      true,
      nullif(v_record->>'base_price_note', ''),
      '{}'::jsonb
    )
    on conflict ((lower(full_name)))
    do update set
      country = excluded.country,
      nationality = excluded.nationality,
      role = excluded.role,
      batting_style = excluded.batting_style,
      bowling_style = excluded.bowling_style,
      is_overseas = excluded.is_overseas,
      previous_team = excluded.previous_team,
      base_price_lakh = excluded.base_price_lakh,
      is_active = true,
      source_note = excluded.source_note;

    -- Find the corresponding player UUID.
    select id
    into v_player_uuid
    from public.players
    where lower(full_name) = lower(v_name)
    limit 1;

    if v_player_uuid is null then
      raise exception 'Could not find player record for %', v_name;
    end if;

    -- Preserve the complete original JSON and its metadata.
    insert into public.ipl_2025_player_roster (
      player_id,
      source_id,
      player_uuid,
      full_name,
      role,
      batting_style,
      bowling_style,
      nationality,
      player_type,
      team,
      team_code,
      base_price,
      base_price_unit,
      base_price_type_original,
      auction_status,
      image_url,
      country,
      is_overseas,
      base_price_lakh,
      base_price_inr,
      base_price_type,
      base_price_note,
      role_source,
      raw_data,
      updated_at
    )
    values (
      v_player_id,
      nullif(v_record->>'sourceId', ''),
      v_player_uuid,
      v_name,
      v_role,
      nullif(v_record->>'battingStyle', ''),
      nullif(v_record->>'bowlingStyle', ''),
      nullif(v_record->>'nationality', ''),
      nullif(v_record->>'playerType', ''),
      nullif(v_record->>'team', ''),
      nullif(v_record->>'teamCode', ''),
      nullif(v_record->>'basePrice', ''),
      nullif(v_record->>'basePriceUnit', ''),
      nullif(v_record->>'basePriceType', ''),
      nullif(v_record->>'auctionStatus', ''),
      nullif(v_record->>'imageUrl', ''),
      nullif(v_record->>'country', ''),
      (v_record->>'is_overseas')::boolean,
      v_price,
      nullif(v_record->>'base_price_inr', ''),
      coalesce(
        nullif(v_record->>'base_price_type', ''),
        nullif(v_record->>'basePriceType', '')
      ),
      nullif(v_record->>'base_price_note', ''),
      nullif(v_record->>'role_source', ''),
      v_record,
      now()
    )
    on conflict (player_id)
    do update set
      source_id = excluded.source_id,
      player_uuid = excluded.player_uuid,
      full_name = excluded.full_name,
      role = excluded.role,
      batting_style = excluded.batting_style,
      bowling_style = excluded.bowling_style,
      nationality = excluded.nationality,
      player_type = excluded.player_type,
      team = excluded.team,
      team_code = excluded.team_code,
      base_price = excluded.base_price,
      base_price_unit = excluded.base_price_unit,
      base_price_type_original = excluded.base_price_type_original,
      auction_status = excluded.auction_status,
      image_url = excluded.image_url,
      country = excluded.country,
      is_overseas = excluded.is_overseas,
      base_price_lakh = excluded.base_price_lakh,
      base_price_inr = excluded.base_price_inr,
      base_price_type = excluded.base_price_type,
      base_price_note = excluded.base_price_note,
      role_source = excluded.role_source,
      raw_data = excluded.raw_data,
      updated_at = now();

    v_count := v_count + 1;

  end loop;

  return jsonb_build_object(
    'success', true,
    'roster_records_imported', v_count,
    'all_players_active', true,
    'retained_players_excluded', false
  );

end;
$function$;

-- 4. Only authenticated users can execute the function.
-- The function itself verifies administrator status.
revoke all on function public.import_ipl_2025_players(jsonb)
  from public, anon;

grant execute on function public.import_ipl_2025_players(jsonb)
  to authenticated;
