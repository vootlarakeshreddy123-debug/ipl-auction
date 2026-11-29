as $$
begin
  if coalesce(new.is_anonymous, false) then
    return new;
  end if;

  if old.email_confirmed_at is null and new.email_confirmed_at is not null then
    insert into public.profiles (id, full_name, email)
    values (new.id, new.raw_user_meta_data ->> 'full_name', new.email)
    on conflict (id) do nothing;

    insert into public.admin_roles (user_id, role, granted_by)
    select new.id, 'admin', owner.user_id
    from public.admin_roles as owner
    where owner.role = 'owner'
    on conflict (user_id) do nothing;
  end if;

  return new;
end;
$$;

-- One-time backfill for existing confirmed email accounts (including Surya)
-- that were created before this migration and therefore will not fire the
-- confirmation trigger again. Anonymous invite participants are excluded.
insert into public.admin_roles (user_id, role, granted_by)
select u.id, 'admin', owner.user_id
from auth.users as u
cross join (
  select user_id
  from public.admin_roles
  where role = 'owner'
) as owner
where u.email_confirmed_at is not null
  and not coalesce(u.is_anonymous, false)
on conflict (user_id) do nothing;

-- Trigger functions are callable by the auth.users triggers, not by API users.
revoke all on function public.handle_new_user() from public, anon, authenticated;
revoke all on function public.handle_user_confirmed() from public, anon, authenticated;

commit;
