create table if not exists public.push_subscriptions (
    id uuid primary key default gen_random_uuid(),
    user_id uuid references auth.users(id) on delete set null,
    endpoint text not null unique,
    p256dh text not null,
    auth text not null,
    user_agent text,
    created_at timestamptz not null default now()
);

grant select, insert, update, delete on public.push_subscriptions to authenticated;
grant insert, update on public.push_subscriptions to anon;

alter table public.push_subscriptions enable row level security;

drop policy if exists "Users can read their push subscriptions" on public.push_subscriptions;
create policy "Users can read their push subscriptions"
    on public.push_subscriptions for select
    to authenticated
    using (auth.uid() = user_id);

drop policy if exists "Users can create their push subscriptions" on public.push_subscriptions;
create policy "Users can create their push subscriptions"
    on public.push_subscriptions for insert
    to authenticated
    with check (auth.uid() = user_id);

drop policy if exists "Users can update their push subscriptions" on public.push_subscriptions;
create policy "Users can update their push subscriptions"
    on public.push_subscriptions for update
    to authenticated
    using (user_id is null or auth.uid() = user_id)
    with check (auth.uid() = user_id);

drop policy if exists "Anonymous visitors can register push subscriptions" on public.push_subscriptions;
create policy "Anonymous visitors can register push subscriptions"
    on public.push_subscriptions for insert
    to anon
    with check (user_id is null);

drop policy if exists "Anonymous visitors can refresh anonymous subscriptions" on public.push_subscriptions;
create policy "Anonymous visitors can refresh anonymous subscriptions"
    on public.push_subscriptions for update
    to anon
    using (user_id is null)
    with check (user_id is null);

drop policy if exists "Users can delete their push subscriptions" on public.push_subscriptions;
create policy "Users can delete their push subscriptions"
    on public.push_subscriptions for delete
    to authenticated
    using (auth.uid() = user_id);
