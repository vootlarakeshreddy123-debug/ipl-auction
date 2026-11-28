-- 0008_explicit_owner.sql
--
-- Until now the FIRST confirmed e-mail sign-up automatically became the platform owner (0001/0004). On a public
-- sign-up form that is a race anyone can win on a fresh project. From this migration nobody becomes owner by
-- signing up. The owner is established explicitly, by you, with the service-role key (or the SQL editor):
--
--     npm run owner:set -- you@example.com                (local script, recommended)
--     select public.assign_platform_owner('you@example.com');      (Supabase SQL editor, runs as postgres)
--
-- An existing owner row is left exactly as it is. Group administrators are still created only by the owner
-- (grant_admin); an administrator can only operate auctions whose created_by is themselves (_is_auction_admin).

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(new.is_anonymous, false) then return new; end if;
  insert into public.profiles(id, full_name, email)
  values (new.id, new.raw_user_meta_data->>'full_name', new.email)
  on conflict (id) do nothing;
  return new;                                   -- no role is ever granted here
end $$;

create or replace function public.handle_user_confirmed() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(new.is_anonymous, false) then return new; end if;
  if old.email_confirmed_at is null and new.email_confirmed_at is not null then
    insert into public.profiles(id, full_name, email)
    values (new.id, new.raw_user_meta_data->>'full_name', new.email)
    on conflict (id) do nothing;
  end if;
  return new;
end $$;

drop function if exists public._maybe_make_owner(uuid);

create or replace function public.assign_platform_owner(p_email text, p_replace boolean default false) returns jsonb
language plpgsql security definer set search_path = public, auth as $$
declare u auth.users; cur uuid;
begin
  select * into u from auth.users
   where lower(email) = lower(trim(coalesce(p_email, ''))) and not coalesce(is_anonymous, false);
  if not found then
    raise exception 'no account with that e-mail. Sign up on the site first, confirm the e-mail, then run this again';
  end if;
  if u.email_confirmed_at is null then raise exception 'that e-mail address has not been confirmed yet'; end if;

  perform pg_advisory_xact_lock(hashtext('ipl_owner_assignment'));
  select user_id into cur from admin_roles where role = 'owner';
  if cur = u.id then return jsonb_build_object('owner', u.email, 'changed', false); end if;
  if cur is not null and not p_replace then
    raise exception 'an owner already exists. To transfer ownership call assign_platform_owner(email, true)';
  end if;
  if cur is not null then update admin_roles set role = 'admin' where user_id = cur; end if;   -- old owner stays an administrator

  insert into profiles(id, full_name, email) values (u.id, u.raw_user_meta_data->>'full_name', u.email) on conflict (id) do nothing;
  insert into admin_roles(user_id, role, granted_by) values (u.id, 'owner', null)
  on conflict (user_id) do update set role = 'owner';
  return jsonb_build_object('owner', u.email, 'changed', true, 'transferred_from', cur);
end $$;

-- Only the service_role key (your local script) or a direct database connection (SQL editor) may run it.
-- Signed-in users, including every group administrator, cannot execute it through the API.
revoke all on function public.assign_platform_owner(text, boolean) from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.assign_platform_owner(text, boolean) to service_role;
  end if;
end $$;
revoke all on function public.handle_new_user(), public.handle_user_confirmed() from public, anon, authenticated;
