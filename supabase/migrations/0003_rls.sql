-- Row Level Security.
-- Principle: clients can READ what they are entitled to; all auction WRITES go through RPCs
-- in 0002_engine.sql. No insert/update/delete policies exist on auction_state, bids,
-- auction_teams, team_squads, auction_action_history, auction_events, participants,
-- team_controllers, auction_invitations, or auction_players, so direct writes are denied.

alter table public.profiles                enable row level security;
alter table public.admin_roles             enable row level security;
alter table public.teams                   enable row level security;
alter table public.players                 enable row level security;
alter table public.auctions                enable row level security;
alter table public.auction_settings        enable row level security;
alter table public.auction_invitations     enable row level security;
alter table public.auction_teams           enable row level security;
alter table public.participants            enable row level security;
alter table public.team_controllers        enable row level security;
alter table public.auction_players         enable row level security;
alter table public.team_squads             enable row level security;
alter table public.auction_state           enable row level security;
alter table public.bids                    enable row level security;
alter table public.auction_events          enable row level security;
alter table public.auction_action_history  enable row level security;

-- profiles / admin roles
create policy profiles_self on public.profiles for select to authenticated using (id = auth.uid());
create policy profiles_self_update on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());
create policy admin_roles_read on public.admin_roles for select to authenticated
  using (user_id = auth.uid() or public._is_owner());
create policy admin_roles_owner_write on public.admin_roles for all to authenticated
  using (public._is_owner()) with check (public._is_owner());

-- reference data: teams are public; players are readable by any signed-in user, written by admins
create policy teams_read on public.teams for select to anon, authenticated using (true);
create policy players_read on public.players for select to authenticated using (true);
create policy players_admin_write on public.players for all to authenticated
  using (exists (select 1 from public.admin_roles r where r.user_id = auth.uid()))
  with check (exists (select 1 from public.admin_roles r where r.user_id = auth.uid()));

-- per-auction data: visible to the auction's admin and approved participants only
create policy auctions_read on public.auctions for select to authenticated using (public._is_member(id));
create policy settings_read on public.auction_settings for select to authenticated using (public._is_member(auction_id));
create policy settings_admin_update on public.auction_settings for update to authenticated
  using (public._is_auction_admin(auction_id)) with check (public._is_auction_admin(auction_id));
create policy invites_admin_read on public.auction_invitations for select to authenticated
  using (public._is_auction_admin(auction_id));
create policy auction_teams_read on public.auction_teams for select to authenticated using (public._is_member(auction_id));
create policy participants_read on public.participants for select to authenticated using (public._is_member(auction_id));
create policy controllers_read on public.team_controllers for select to authenticated
  using (exists (select 1 from public.auction_teams t where t.id = auction_team_id and public._is_member(t.auction_id)));
create policy auction_players_read on public.auction_players for select to authenticated using (public._is_member(auction_id));
create policy squads_read on public.team_squads for select to authenticated using (public._is_member(auction_id));
create policy state_read on public.auction_state for select to authenticated using (public._is_member(auction_id));
create policy bids_read on public.bids for select to authenticated using (public._is_member(auction_id));
create policy events_read on public.auction_events for select to authenticated using (public._is_member(auction_id));
create policy history_admin_read on public.auction_action_history for select to authenticated
  using (public._is_auction_admin(auction_id));

-- belt and braces: strip table-level write privileges from API roles on engine-owned tables
revoke insert, update, delete, truncate on
  public.auctions, public.auction_invitations, public.auction_teams, public.participants,
  public.team_controllers, public.auction_players, public.team_squads, public.auction_state,
  public.bids, public.auction_events, public.auction_action_history
from anon, authenticated;

-- ---------- seed: the ten IPL franchises (reference data, not player data) ----------
insert into public.teams(code, name, primary_color, secondary_color) values
 ('CSK','Chennai Super Kings','#F9CD05','#0081E9'),
 ('MI','Mumbai Indians','#004BA0','#D1AB3E'),
 ('RCB','Royal Challengers Bengaluru','#D1171B','#1F1F1F'),
 ('KKR','Kolkata Knight Riders','#3A225D','#B3A123'),
 ('SRH','Sunrisers Hyderabad','#F7A721','#E95E0D'),
 ('RR','Rajasthan Royals','#EA1A85','#254AA5'),
 ('DC','Delhi Capitals','#17449B','#EF1B23'),
 ('PBKS','Punjab Kings','#D71920','#A7A9AC'),
 ('LSG','Lucknow Super Giants','#A72056','#FFCC00'),
 ('GT','Gujarat Titans','#1B2133','#B59B66')
on conflict (code) do nothing;
