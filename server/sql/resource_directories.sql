begin;

create table if not exists public.hotlines (
    id uuid primary key default gen_random_uuid(),
    name text not null,
    number text not null,
    category text,
    active boolean not null default true,
    created_by uuid references auth.users(id) on delete set null,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

alter table public.hotlines
    add column if not exists id uuid default gen_random_uuid(),
    add column if not exists category text,
    add column if not exists active boolean not null default true,
    add column if not exists created_by uuid references auth.users(id) on delete set null,
    add column if not exists created_at timestamptz not null default now(),
    add column if not exists updated_at timestamptz not null default now();

update public.hotlines set active = true where active is null;
alter table public.hotlines alter column active set default true;
alter table public.hotlines alter column active set not null;

create table if not exists public.evacuation_centers (
    id uuid primary key default gen_random_uuid(),
    name text not null,
    address text not null,
    latitude double precision not null check (latitude between -90 and 90),
    longitude double precision not null check (longitude between -180 and 180),
    capacity integer check (capacity is null or capacity > 0),
    occupied integer check (occupied is null or occupied >= 0),
    status text not null default 'closed' check (status in ('open', 'closed')),
    created_by uuid references auth.users(id) on delete set null,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    constraint evacuation_centers_occupancy_within_capacity
        check (capacity is null or occupied is null or occupied <= capacity)
);

alter table public.evacuation_centers
    add column if not exists id uuid default gen_random_uuid(),
    add column if not exists name text,
    add column if not exists address text,
    add column if not exists latitude double precision,
    add column if not exists longitude double precision,
    add column if not exists capacity integer,
    add column if not exists occupied integer,
    add column if not exists status text not null default 'closed',
    add column if not exists created_by uuid references auth.users(id) on delete set null,
    add column if not exists created_at timestamptz not null default now(),
    add column if not exists updated_at timestamptz not null default now();

create or replace function public.is_resource_directory_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
    select exists (
        select 1
        from public.profiles
        where id = auth.uid()
          and lower(coalesce(role, '')) in ('admin', 'administrator', 'super_admin')
    );
$$;

revoke all on function public.is_resource_directory_admin() from public;
grant execute on function public.is_resource_directory_admin() to anon, authenticated;

alter table public.hotlines enable row level security;
alter table public.evacuation_centers enable row level security;

grant select on public.hotlines, public.evacuation_centers to anon, authenticated;
grant insert, update, delete on public.hotlines, public.evacuation_centers to authenticated;

drop policy if exists "Public can read active hotlines" on public.hotlines;
create policy "Public can read active hotlines"
    on public.hotlines for select
    to anon, authenticated
    using (active = true);

drop policy if exists "Admins can manage hotlines" on public.hotlines;
create policy "Admins can manage hotlines"
    on public.hotlines for all
    to authenticated
    using (public.is_resource_directory_admin())
    with check (public.is_resource_directory_admin());

drop policy if exists "Public can read open evacuation centers" on public.evacuation_centers;
create policy "Public can read open evacuation centers"
    on public.evacuation_centers for select
    to anon, authenticated
    using (status = 'open');

drop policy if exists "Admins can manage evacuation centers" on public.evacuation_centers;
create policy "Admins can manage evacuation centers"
    on public.evacuation_centers for all
    to authenticated
    using (public.is_resource_directory_admin())
    with check (public.is_resource_directory_admin());

create or replace function public.set_resource_directory_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
    new.updated_at = now();
    return new;
end;
$$;

drop trigger if exists hotlines_set_updated_at on public.hotlines;
create trigger hotlines_set_updated_at
    before update on public.hotlines
    for each row execute function public.set_resource_directory_updated_at();

drop trigger if exists evacuation_centers_set_updated_at on public.evacuation_centers;
create trigger evacuation_centers_set_updated_at
    before update on public.evacuation_centers
    for each row execute function public.set_resource_directory_updated_at();

insert into public.hotlines (name, number, category, active)
select seed.name, seed.number, seed.category, true
from (values
    ('CDRRMO', '(043) 702-3902', 'Emergency'),
    ('Mayor''s Action Center', '(043) 723-1511', 'Government'),
    ('24/7 EBD Emergency Health Hotline', '0999-222-6626', 'Health')
) as seed(name, number, category)
where not exists (
    select 1
    from public.hotlines existing
    where lower(existing.name) = lower(seed.name)
);

insert into public.evacuation_centers (
    name, address, latitude, longitude, capacity, occupied, status
)
select seed.name, seed.address, seed.latitude, seed.longitude,
       null, null, 'closed'
from (values
    ('Batangas City Sports Coliseum', 'Batangas City', 13.7569, 121.0583),
    ('Sta. Rita Covered Court', 'Sta. Rita, Batangas City', 13.7418, 121.0627),
    ('Batangas National High School', 'Batangas City', 13.7564, 121.0628),
    ('University of Batangas', 'Batangas City', 13.7528, 121.0581)
) as seed(name, address, latitude, longitude)
where not exists (
    select 1
    from public.evacuation_centers existing
    where lower(existing.name) = lower(seed.name)
);

do $$
begin
    if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
        if not exists (
            select 1 from pg_publication_tables
            where pubname = 'supabase_realtime'
              and schemaname = 'public'
              and tablename = 'hotlines'
        ) then
            execute 'alter publication supabase_realtime add table public.hotlines';
        end if;
        if not exists (
            select 1 from pg_publication_tables
            where pubname = 'supabase_realtime'
              and schemaname = 'public'
              and tablename = 'evacuation_centers'
        ) then
            execute 'alter publication supabase_realtime add table public.evacuation_centers';
        end if;
    end if;
end;
$$;

commit;
