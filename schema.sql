-- =====================================================================
-- LocalShop Finder - Supabase database schema
-- Run this ONCE in Supabase Dashboard -> SQL Editor -> New query -> Run.
-- It is safe to re-run on an empty project. It creates tables, security
-- (Row Level Security), triggers, search functions, admin functions,
-- the image storage bucket and default categories.
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------
-- 1. TABLES
-- ---------------------------------------------------------------------

create table if not exists public.profiles (
  id            uuid primary key references auth.users(id) on delete cascade,
  full_name     text not null default '' check (char_length(full_name) <= 100),
  phone         text not null default '' check (char_length(phone) <= 20),
  role          text not null default 'customer'
                check (role in ('customer', 'shop_owner', 'admin')),
  is_suspended  boolean not null default false,
  created_at    timestamptz not null default now()
);

create table if not exists public.categories (
  id         bigint generated always as identity primary key,
  name       text not null unique check (char_length(name) between 2 and 60),
  created_at timestamptz not null default now()
);

create table if not exists public.shops (
  id                  bigint generated always as identity primary key,
  owner_id            uuid not null unique references public.profiles(id) on delete cascade,
  shop_name           text not null check (char_length(shop_name) between 2 and 100),
  description         text not null default '' check (char_length(description) <= 500),
  address             text not null check (char_length(address) between 5 and 300),
  locality            text not null check (char_length(locality) between 2 and 80),
  city                text not null default 'Mangaluru' check (char_length(city) between 2 and 80),
  phone_number        text not null check (phone_number ~ '^[0-9+ -]{7,20}$'),
  whatsapp_number     text not null default '' check (whatsapp_number = '' or whatsapp_number ~ '^[0-9+ -]{7,20}$'),
  opening_hours       text not null default '' check (char_length(opening_hours) <= 120),
  latitude            double precision check (latitude between -90 and 90),
  longitude           double precision check (longitude between -180 and 180),
  image_url           text not null default '' check (image_url = '' or image_url like 'https://%'),
  verification_status text not null default 'pending'
                      check (verification_status in ('pending', 'approved', 'rejected', 'suspended')),
  status_reason       text not null default '' check (char_length(status_reason) <= 300),
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

create table if not exists public.products (
  id              bigint generated always as identity primary key,
  product_name    text not null check (char_length(product_name) between 2 and 120),
  brand           text not null default '' check (char_length(brand) <= 60),
  unit            text not null default '' check (char_length(unit) <= 30),
  category_id     bigint references public.categories(id) on delete set null,
  description     text not null default '' check (char_length(description) <= 500),
  image_url       text not null default '' check (image_url = '' or image_url like 'https://%'),
  -- "Tata Salt 1 kg" and "tata salt 1KG" produce the same key -> no duplicates
  normalized_key  text generated always as (
                    regexp_replace(lower(brand || product_name || unit), '[^a-z0-9]', '', 'g')
                  ) stored,
  created_by      uuid references public.profiles(id) on delete set null,
  created_at      timestamptz not null default now(),
  constraint products_normalized_key_unique unique (normalized_key)
);

create table if not exists public.inventory (
  id              bigint generated always as identity primary key,
  shop_id         bigint not null references public.shops(id) on delete cascade,
  product_id      bigint not null references public.products(id) on delete cascade,
  price           numeric(10, 2) not null check (price >= 0 and price <= 10000000),
  stock_quantity  integer not null default 0 check (stock_quantity >= 0 and stock_quantity <= 1000000),
  is_available    boolean not null default true,   -- owner can force "unavailable"
  last_updated    timestamptz not null default now(),
  created_at      timestamptz not null default now(),
  constraint inventory_shop_product_unique unique (shop_id, product_id)
);

create table if not exists public.enquiries (
  id             bigint generated always as identity primary key,
  customer_id    uuid not null references public.profiles(id) on delete cascade,
  shop_id        bigint not null references public.shops(id) on delete cascade,
  product_id     bigint references public.products(id) on delete set null,
  message        text not null check (char_length(message) between 3 and 1000),
  contact_phone  text not null default '' check (contact_phone = '' or contact_phone ~ '^[0-9+ -]{7,20}$'),
  status         text not null default 'new' check (status in ('new', 'replied', 'closed')),
  reply          text not null default '' check (char_length(reply) <= 1000),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

create table if not exists public.favourites (
  user_id    uuid not null references public.profiles(id) on delete cascade,
  shop_id    bigint not null references public.shops(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, shop_id)
);

create table if not exists public.stock_reports (
  id            bigint generated always as identity primary key,
  inventory_id  bigint not null references public.inventory(id) on delete cascade,
  reporter_id   uuid not null references public.profiles(id) on delete cascade,
  reason        text not null check (reason in ('out_of_stock', 'wrong_price', 'shop_closed', 'other')),
  note          text not null default '' check (char_length(note) <= 500),
  status        text not null default 'open' check (status in ('open', 'resolved', 'dismissed')),
  created_at    timestamptz not null default now()
);

create table if not exists public.admin_logs (
  id           bigint generated always as identity primary key,
  admin_id     uuid references public.profiles(id) on delete set null,
  action       text not null,
  target_type  text not null,
  target_id    text not null,
  details      text not null default '',
  created_at   timestamptz not null default now()
);

-- Indexes for search and dashboards
create index if not exists idx_products_name     on public.products (lower(product_name));
create index if not exists idx_products_category on public.products (category_id);
create index if not exists idx_inventory_product on public.inventory (product_id);
create index if not exists idx_inventory_shop    on public.inventory (shop_id);
create index if not exists idx_shops_status      on public.shops (verification_status);
create index if not exists idx_enquiries_shop    on public.enquiries (shop_id);
create index if not exists idx_enquiries_cust    on public.enquiries (customer_id);
create index if not exists idx_reports_status    on public.stock_reports (status);

-- ---------------------------------------------------------------------
-- 2. HELPER FUNCTIONS (security definer so they can be used inside RLS
--    without recursive policy checks)
-- ---------------------------------------------------------------------

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role = 'admin' and not is_suspended
  );
$$;

create or replace function public.is_active_user()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles where id = auth.uid() and not is_suspended
  );
$$;

create or replace function public.is_shop_owner()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role in ('shop_owner', 'admin') and not is_suspended
  );
$$;

create or replace function public.owns_shop(p_shop_id bigint)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.shops s
    join public.profiles p on p.id = s.owner_id
    where s.id = p_shop_id and s.owner_id = auth.uid() and not p.is_suspended
  );
$$;

create or replace function public.has_approved_shop()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.shops
    where owner_id = auth.uid() and verification_status = 'approved'
  ) and public.is_active_user();
$$;

create or replace function public.shop_is_public(p_shop_id bigint)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.shops where id = p_shop_id and verification_status = 'approved'
  );
$$;

-- ---------------------------------------------------------------------
-- 3. TRIGGERS
-- ---------------------------------------------------------------------

-- 3a. Create a profile automatically when someone signs up.
--     Role can ONLY be 'customer' or 'shop_owner'. Nobody can sign up as admin.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_role text := coalesce(new.raw_user_meta_data ->> 'role', 'customer');
begin
  if v_role not in ('customer', 'shop_owner') then
    v_role := 'customer';
  end if;
  insert into public.profiles (id, full_name, phone, role)
  values (
    new.id,
    left(coalesce(new.raw_user_meta_data ->> 'full_name', ''), 100),
    case when coalesce(new.raw_user_meta_data ->> 'phone', '') ~ '^[0-9+ -]{0,20}$'
         then coalesce(new.raw_user_meta_data ->> 'phone', '') else '' end,
    v_role
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- 3b. Shop owners cannot approve their own shop. Any edit by a non-admin
--     to an approved/rejected shop sends it back to 'pending' for review
--     ONLY if critical identity fields change (name, address, phone).
create or replace function public.protect_shop_fields()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  -- Admins, and trusted server-side SQL (SQL editor / service role, no user), skip the checks
  if public.is_admin() or auth.uid() is null then
    new.updated_at := now();
    return new;
  end if;

  if tg_op = 'INSERT' then
    new.owner_id := auth.uid();
    new.verification_status := 'pending';
    new.status_reason := '';
  else
    new.owner_id := old.owner_id;
    new.verification_status := old.verification_status;
    new.status_reason := old.status_reason;
    -- Changing identity fields of a verified shop requires re-verification
    if old.verification_status in ('approved', 'rejected') and (
         new.shop_name is distinct from old.shop_name or
         new.address is distinct from old.address or
         new.phone_number is distinct from old.phone_number) then
      new.verification_status := 'pending';
      new.status_reason := 'Profile changed - awaiting re-verification';
    end if;
  end if;
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists trg_protect_shop_fields on public.shops;
create trigger trg_protect_shop_fields
  before insert or update on public.shops
  for each row execute function public.protect_shop_fields();

-- 3c. Every stock/price change refreshes last_updated (stock freshness).
create or replace function public.touch_inventory()
returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE' then
    new.shop_id := old.shop_id;       -- inventory row cannot be moved to another shop
    new.product_id := old.product_id;
  end if;
  new.last_updated := now();
  return new;
end;
$$;

drop trigger if exists trg_touch_inventory on public.inventory;
create trigger trg_touch_inventory
  before insert or update on public.inventory
  for each row execute function public.touch_inventory();

-- 3d. Enquiries: fix ownership fields so nobody can forge them.
create or replace function public.protect_enquiry_fields()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.customer_id := auth.uid();
    new.status := 'new';
    new.reply := '';
  else
    new.customer_id := old.customer_id;
    new.shop_id := old.shop_id;
    new.product_id := old.product_id;
    new.message := old.message;
    new.contact_phone := old.contact_phone;
    if new.reply is distinct from old.reply and new.reply <> '' and new.status = 'new' then
      new.status := 'replied';
    end if;
  end if;
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists trg_protect_enquiry on public.enquiries;
create trigger trg_protect_enquiry
  before insert or update on public.enquiries
  for each row execute function public.protect_enquiry_fields();

-- 3e. Stock reports: reporter is always the logged-in user.
create or replace function public.protect_report_fields()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.reporter_id := auth.uid();
    new.status := 'open';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_protect_report on public.stock_reports;
create trigger trg_protect_report
  before insert on public.stock_reports
  for each row execute function public.protect_report_fields();

-- 3f. Products: creator is always the logged-in user.
create or replace function public.protect_product_fields()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.created_by := auth.uid();
  end if;
  return new;
end;
$$;

drop trigger if exists trg_protect_product on public.products;
create trigger trg_protect_product
  before insert on public.products
  for each row execute function public.protect_product_fields();

-- ---------------------------------------------------------------------
-- 4. ROW LEVEL SECURITY
-- ---------------------------------------------------------------------

alter table public.profiles      enable row level security;
alter table public.categories    enable row level security;
alter table public.shops         enable row level security;
alter table public.products      enable row level security;
alter table public.inventory     enable row level security;
alter table public.enquiries     enable row level security;
alter table public.favourites    enable row level security;
alter table public.stock_reports enable row level security;
alter table public.admin_logs    enable row level security;

-- Start from zero privileges, then grant only what each role needs.
revoke all on all tables in schema public from anon, authenticated;
grant select on public.categories, public.shops, public.products, public.inventory to anon;
grant select, insert, update, delete on public.categories, public.shops, public.products,
  public.inventory, public.favourites to authenticated;
grant select, insert, update on public.enquiries to authenticated;
grant select, insert on public.stock_reports to authenticated;

-- Column-level privileges: users may only edit their name and phone.
-- role and is_suspended can only be changed by admin functions below.
revoke all on public.profiles from anon, authenticated;
grant select on public.profiles to authenticated;
grant update (full_name, phone) on public.profiles to authenticated;

revoke all on public.admin_logs from anon, authenticated;
grant select on public.admin_logs to authenticated;

-- PROFILES
drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles for select to authenticated
  using (id = auth.uid() or public.is_admin());
drop policy if exists profiles_update on public.profiles;
create policy profiles_update on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

-- CATEGORIES
drop policy if exists categories_select on public.categories;
create policy categories_select on public.categories for select to anon, authenticated using (true);
drop policy if exists categories_admin on public.categories;
create policy categories_admin on public.categories for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- SHOPS
drop policy if exists shops_select on public.shops;
create policy shops_select on public.shops for select to anon, authenticated
  using (verification_status = 'approved' or owner_id = auth.uid() or public.is_admin());
drop policy if exists shops_insert on public.shops;
create policy shops_insert on public.shops for insert to authenticated
  with check (public.is_shop_owner() and owner_id = auth.uid());
drop policy if exists shops_update on public.shops;
create policy shops_update on public.shops for update to authenticated
  using ((owner_id = auth.uid() and public.is_active_user()) or public.is_admin())
  with check ((owner_id = auth.uid() and public.is_active_user()) or public.is_admin());
drop policy if exists shops_delete on public.shops;
create policy shops_delete on public.shops for delete to authenticated
  using (public.is_admin());

-- PRODUCTS (shared catalogue)
drop policy if exists products_select on public.products;
create policy products_select on public.products for select to anon, authenticated using (true);
drop policy if exists products_insert on public.products;
create policy products_insert on public.products for insert to authenticated
  with check (public.has_approved_shop() or public.is_admin());
drop policy if exists products_update on public.products;
create policy products_update on public.products for update to authenticated
  using (public.is_admin()) with check (public.is_admin());
drop policy if exists products_delete on public.products;
create policy products_delete on public.products for delete to authenticated
  using (public.is_admin());

-- INVENTORY
drop policy if exists inventory_select on public.inventory;
create policy inventory_select on public.inventory for select to anon, authenticated
  using (public.shop_is_public(shop_id) or public.owns_shop(shop_id) or public.is_admin());
drop policy if exists inventory_insert on public.inventory;
create policy inventory_insert on public.inventory for insert to authenticated
  with check (public.owns_shop(shop_id));
drop policy if exists inventory_update on public.inventory;
create policy inventory_update on public.inventory for update to authenticated
  using (public.owns_shop(shop_id)) with check (public.owns_shop(shop_id));
drop policy if exists inventory_delete on public.inventory;
create policy inventory_delete on public.inventory for delete to authenticated
  using (public.owns_shop(shop_id) or public.is_admin());

-- ENQUIRIES
drop policy if exists enquiries_select on public.enquiries;
create policy enquiries_select on public.enquiries for select to authenticated
  using (customer_id = auth.uid() or public.owns_shop(shop_id) or public.is_admin());
drop policy if exists enquiries_insert on public.enquiries;
create policy enquiries_insert on public.enquiries for insert to authenticated
  with check (public.is_active_user() and public.shop_is_public(shop_id) and customer_id = auth.uid());
drop policy if exists enquiries_update on public.enquiries;
create policy enquiries_update on public.enquiries for update to authenticated
  using (public.owns_shop(shop_id)) with check (public.owns_shop(shop_id));

-- FAVOURITES
drop policy if exists favourites_all on public.favourites;
create policy favourites_all on public.favourites for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid() and public.is_active_user());

-- STOCK REPORTS
drop policy if exists reports_select on public.stock_reports;
create policy reports_select on public.stock_reports for select to authenticated
  using (
    reporter_id = auth.uid() or public.is_admin()
    or exists (select 1 from public.inventory i where i.id = inventory_id and public.owns_shop(i.shop_id))
  );
drop policy if exists reports_insert on public.stock_reports;
create policy reports_insert on public.stock_reports for insert to authenticated
  with check (public.is_active_user() and reporter_id = auth.uid());

-- ADMIN LOGS (read only, written by admin functions)
drop policy if exists admin_logs_select on public.admin_logs;
create policy admin_logs_select on public.admin_logs for select to authenticated
  using (public.is_admin());

-- ---------------------------------------------------------------------
-- 5. PUBLIC SEARCH FUNCTION (runs with caller's rights -> RLS applies)
-- ---------------------------------------------------------------------

create or replace function public.search_inventory(
  p_query       text default '',
  p_category_id bigint default null,
  p_locality    text default '',
  p_lat         double precision default null,
  p_lng         double precision default null,
  p_limit       integer default 60
)
returns table (
  inventory_id    bigint,
  product_id      bigint,
  product_name    text,
  brand           text,
  unit            text,
  category_name   text,
  product_image   text,
  shop_id         bigint,
  shop_name       text,
  locality        text,
  address         text,
  phone_number    text,
  whatsapp_number text,
  price           numeric,
  stock_quantity  integer,
  is_available    boolean,
  last_updated    timestamptz,
  distance_km     double precision
)
language sql stable security invoker set search_path = public as $$
  with params as (
    select
      '%' || replace(replace(replace(left(trim(coalesce(p_query, '')), 80), '\', '\\'), '%', '\%'), '_', '\_') || '%' as pattern,
      trim(coalesce(p_locality, '')) as loc,
      least(greatest(coalesce(p_limit, 60), 1), 200) as lim
  )
  select
    i.id, p.id, p.product_name, p.brand, p.unit, c.name, p.image_url,
    s.id, s.shop_name, s.locality, s.address, s.phone_number, s.whatsapp_number,
    i.price, i.stock_quantity, i.is_available, i.last_updated,
    case
      when p_lat is null or p_lng is null or s.latitude is null or s.longitude is null then null
      else 6371 * 2 * asin(sqrt(
        power(sin(radians(s.latitude - p_lat) / 2), 2) +
        cos(radians(p_lat)) * cos(radians(s.latitude)) *
        power(sin(radians(s.longitude - p_lng) / 2), 2)
      ))
    end as distance_km
  from params, public.inventory i
  join public.products p on p.id = i.product_id
  join public.shops s on s.id = i.shop_id
  left join public.categories c on c.id = p.category_id
  where s.verification_status = 'approved'
    and (p.product_name ilike params.pattern or p.brand ilike params.pattern or c.name ilike params.pattern)
    and (p_category_id is null or p.category_id = p_category_id)
    and (params.loc = '' or lower(s.locality) = lower(params.loc))
  order by
    (i.is_available and i.stock_quantity > 0) desc,
    distance_km asc nulls last,
    i.price asc
  limit (select lim from params);
$$;

-- Distinct localities of approved shops (for the location selector)
create or replace function public.list_localities()
returns table (locality text, shop_count bigint)
language sql stable security invoker set search_path = public as $$
  select s.locality, count(*) from public.shops s
  where s.verification_status = 'approved'
  group by s.locality order by s.locality;
$$;

-- Shop owner: "Everything is still correct" - refreshes last_updated on all
-- of the caller's own inventory in one click (RLS limits it to their rows).
create or replace function public.confirm_all_stock()
returns integer language plpgsql security invoker set search_path = public as $$
declare v_count integer;
begin
  update public.inventory set stock_quantity = stock_quantity
   where shop_id in (select id from public.shops where owner_id = auth.uid());
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- Admin dashboard statistics
create or replace function public.admin_stats()
returns json language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then
    raise exception 'Not authorised';
  end if;
  return json_build_object(
    'total_shops',      (select count(*) from public.shops),
    'pending_shops',    (select count(*) from public.shops where verification_status = 'pending'),
    'approved_shops',   (select count(*) from public.shops where verification_status = 'approved'),
    'total_products',   (select count(*) from public.products),
    'inventory_rows',   (select count(*) from public.inventory),
    'stale_inventory',  (select count(*) from public.inventory where last_updated < now() - interval '3 days'),
    'customers',        (select count(*) from public.profiles where role = 'customer'),
    'shop_owners',      (select count(*) from public.profiles where role = 'shop_owner'),
    'open_reports',     (select count(*) from public.stock_reports where status = 'open'),
    'total_enquiries',  (select count(*) from public.enquiries)
  );
end;
$$;

-- Admin user list with e-mail (emails live in auth.users, not readable by clients)
create or replace function public.admin_list_users()
returns table (id uuid, email text, full_name text, phone text, role text, is_suspended boolean, created_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then
    raise exception 'Not authorised';
  end if;
  return query
    select p.id, u.email::text, p.full_name, p.phone, p.role, p.is_suspended, p.created_at
    from public.profiles p join auth.users u on u.id = p.id
    order by p.created_at desc;
end;
$$;

-- ---------------------------------------------------------------------
-- 6. ADMIN ACTIONS (every action is written to admin_logs)
-- ---------------------------------------------------------------------

create or replace function public.admin_set_shop_status(p_shop_id bigint, p_status text, p_reason text default '')
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Not authorised'; end if;
  if p_status not in ('pending', 'approved', 'rejected', 'suspended') then
    raise exception 'Invalid status';
  end if;
  update public.shops
     set verification_status = p_status, status_reason = left(coalesce(p_reason, ''), 300)
   where id = p_shop_id;
  if not found then raise exception 'Shop not found'; end if;
  insert into public.admin_logs (admin_id, action, target_type, target_id, details)
  values (auth.uid(), 'shop_status_' || p_status, 'shop', p_shop_id::text, left(coalesce(p_reason, ''), 300));
end;
$$;

create or replace function public.admin_set_user_suspended(p_user_id uuid, p_suspended boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Not authorised'; end if;
  if p_user_id = auth.uid() then raise exception 'You cannot suspend yourself'; end if;
  update public.profiles set is_suspended = p_suspended where id = p_user_id;
  if not found then raise exception 'User not found'; end if;
  -- A suspended owner's shop disappears from public search
  if p_suspended then
    update public.shops set verification_status = 'suspended', status_reason = 'Owner account suspended'
     where owner_id = p_user_id;
  end if;
  insert into public.admin_logs (admin_id, action, target_type, target_id)
  values (auth.uid(), case when p_suspended then 'user_suspended' else 'user_unsuspended' end, 'user', p_user_id::text);
end;
$$;

create or replace function public.admin_set_user_role(p_user_id uuid, p_role text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Not authorised'; end if;
  if p_role not in ('customer', 'shop_owner', 'admin') then raise exception 'Invalid role'; end if;
  if p_user_id = auth.uid() then raise exception 'You cannot change your own role'; end if;
  update public.profiles set role = p_role where id = p_user_id;
  if not found then raise exception 'User not found'; end if;
  insert into public.admin_logs (admin_id, action, target_type, target_id, details)
  values (auth.uid(), 'user_role_changed', 'user', p_user_id::text, p_role);
end;
$$;

create or replace function public.admin_set_report_status(p_report_id bigint, p_status text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Not authorised'; end if;
  if p_status not in ('open', 'resolved', 'dismissed') then raise exception 'Invalid status'; end if;
  update public.stock_reports set status = p_status where id = p_report_id;
  if not found then raise exception 'Report not found'; end if;
  insert into public.admin_logs (admin_id, action, target_type, target_id)
  values (auth.uid(), 'report_' || p_status, 'stock_report', p_report_id::text);
end;
$$;

create or replace function public.admin_delete_product(p_product_id bigint)
returns void language plpgsql security definer set search_path = public as $$
declare v_name text;
begin
  if not public.is_admin() then raise exception 'Not authorised'; end if;
  delete from public.products where id = p_product_id returning product_name into v_name;
  if v_name is null then raise exception 'Product not found'; end if;
  insert into public.admin_logs (admin_id, action, target_type, target_id, details)
  values (auth.uid(), 'product_deleted', 'product', p_product_id::text, v_name);
end;
$$;

create or replace function public.admin_delete_shop(p_shop_id bigint)
returns void language plpgsql security definer set search_path = public as $$
declare v_name text;
begin
  if not public.is_admin() then raise exception 'Not authorised'; end if;
  delete from public.shops where id = p_shop_id returning shop_name into v_name;
  if v_name is null then raise exception 'Shop not found'; end if;
  insert into public.admin_logs (admin_id, action, target_type, target_id, details)
  values (auth.uid(), 'shop_deleted', 'shop', p_shop_id::text, v_name);
end;
$$;

-- Function permissions: helpers and admin functions are not callable by anon.
revoke execute on all functions in schema public from public, anon;
grant execute on function public.search_inventory(text, bigint, text, double precision, double precision, integer) to anon, authenticated;
grant execute on function public.list_localities() to anon, authenticated;
grant execute on function public.is_admin() to anon, authenticated;
grant execute on function public.is_active_user() to anon, authenticated;
grant execute on function public.is_shop_owner() to anon, authenticated;
grant execute on function public.owns_shop(bigint) to anon, authenticated;
grant execute on function public.has_approved_shop() to anon, authenticated;
grant execute on function public.shop_is_public(bigint) to anon, authenticated;
grant execute on function public.confirm_all_stock() to authenticated;
grant execute on function public.admin_stats() to authenticated;
grant execute on function public.admin_list_users() to authenticated;
grant execute on function public.admin_set_shop_status(bigint, text, text) to authenticated;
grant execute on function public.admin_set_user_suspended(uuid, boolean) to authenticated;
grant execute on function public.admin_set_user_role(uuid, text) to authenticated;
grant execute on function public.admin_set_report_status(bigint, text) to authenticated;
grant execute on function public.admin_delete_product(bigint) to authenticated;
grant execute on function public.admin_delete_shop(bigint) to authenticated;
-- Trigger functions (run by the database itself, never by clients)
grant execute on function public.handle_new_user() to supabase_auth_admin;

-- ---------------------------------------------------------------------
-- 7. DEFAULT CATEGORIES
-- ---------------------------------------------------------------------

insert into public.categories (name) values
  ('Groceries'), ('Fruits & Vegetables'), ('Dairy & Bakery'), ('Snacks & Beverages'),
  ('Personal Care'), ('Household & Cleaning'), ('Stationery'), ('Electronics & Accessories'),
  ('Hardware & Tools'), ('Pharmacy & Wellness'), ('Clothing'), ('Kitchenware')
on conflict (name) do nothing;

-- ---------------------------------------------------------------------
-- 8. IMAGE STORAGE (kept last: if your project blocks this part, everything
--    above is already installed - create the bucket in Dashboard -> Storage) (public bucket, 2 MB, images only).
--    Users can only upload into a folder named after their own user id.
-- ---------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('images', 'images', true, 2097152, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = true, file_size_limit = 2097152,
      allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp'];

drop policy if exists "images_public_read" on storage.objects;
create policy "images_public_read" on storage.objects for select to anon, authenticated
  using (bucket_id = 'images');
drop policy if exists "images_owner_insert" on storage.objects;
create policy "images_owner_insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'images' and (storage.foldername(name))[1] = auth.uid()::text and public.is_active_user());
drop policy if exists "images_owner_update" on storage.objects;
create policy "images_owner_update" on storage.objects for update to authenticated
  using (bucket_id = 'images' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "images_owner_delete" on storage.objects;
create policy "images_owner_delete" on storage.objects for delete to authenticated
  using (bucket_id = 'images' and (storage.foldername(name))[1] = auth.uid()::text);
