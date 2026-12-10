-- Pay Now tenant ownership and secret isolation.
create extension if not exists pgcrypto;

-- Add explicit user_id ownership to all merchant data tables.
alter table public.merchant_integrations add column if not exists user_id uuid references auth.users(id) on delete cascade;
alter table public.products add column if not exists user_id uuid references auth.users(id) on delete cascade;
alter table public.order_bumps add column if not exists user_id uuid references auth.users(id) on delete cascade;
alter table public.orders add column if not exists user_id uuid references auth.users(id) on delete cascade;
alter table public.customers add column if not exists user_id uuid references auth.users(id) on delete cascade;
alter table public.payouts add column if not exists user_id uuid references auth.users(id) on delete cascade;
alter table public.webhook_events add column if not exists user_id uuid references auth.users(id) on delete cascade;
alter table public.notification_settings add column if not exists user_id uuid references auth.users(id) on delete cascade;
alter table public.notification_logs add column if not exists user_id uuid references auth.users(id) on delete cascade;

-- Preserve existing tenant ownership when upgrading an existing installation.
update public.merchant_integrations set user_id=merchant_id where user_id is null;
update public.products set user_id=merchant_id where user_id is null;
update public.order_bumps set user_id=merchant_id where user_id is null;
update public.orders set user_id=merchant_id where user_id is null;
update public.customers set user_id=merchant_id where user_id is null;
update public.payouts set user_id=merchant_id where user_id is null;
update public.notification_settings set user_id=merchant_id where user_id is null;
update public.notification_logs set user_id=merchant_id where user_id is null;
-- Webhook rows without a merchant association remain service-role-only until reconciled.

alter table public.merchant_integrations alter column user_id set not null;
alter table public.products alter column user_id set not null;
alter table public.order_bumps alter column user_id set not null;
alter table public.orders alter column user_id set not null;
alter table public.customers alter column user_id set not null;
alter table public.payouts alter column user_id set not null;
alter table public.notification_settings alter column user_id set not null;
alter table public.notification_logs alter column user_id set not null;

create unique index if not exists merchant_integrations_user_id_uidx on public.merchant_integrations(user_id);
create index if not exists products_user_id_created_idx on public.products(user_id,created_at desc);
create index if not exists order_bumps_user_id_idx on public.order_bumps(user_id);
create index if not exists orders_user_id_created_idx on public.orders(user_id,created_at desc);
create index if not exists customers_user_id_idx on public.customers(user_id);
create index if not exists payouts_user_id_created_idx on public.payouts(user_id,created_at desc);
create index if not exists webhook_events_user_id_idx on public.webhook_events(user_id,received_at desc);
create index if not exists notification_logs_user_id_created_idx on public.notification_logs(user_id,created_at desc);

-- Keep legacy merchant_id values synchronized for existing Edge Functions during migration.
create or replace function public.sync_paynow_ownership()
returns trigger language plpgsql set search_path='' as $$
begin
  if new.user_id is null then new.user_id := coalesce(auth.uid(), new.merchant_id); end if;
  if new.user_id is not null then new.merchant_id := new.user_id; end if;
  return new;
end; $$;
do $$ declare t text; begin
 foreach t in array array['merchant_integrations','products','order_bumps','orders','customers','payouts','notification_settings','notification_logs'] loop
  execute format('drop trigger if exists sync_user_id_owner on public.%I',t);
  execute format('create trigger sync_user_id_owner before insert or update of user_id on public.%I for each row execute function public.sync_paynow_ownership()',t);
 end loop;
end $$;

-- Remove broad legacy policies and apply strict user_id ownership.
do $$ declare t text; begin
 foreach t in array array['products','order_bumps','customers','orders','payouts','notification_settings','notification_logs'] loop
  execute format('drop policy if exists merchant_isolation on public.%I',t);
  execute format('drop policy if exists user_owns_rows on public.%I',t);
  execute format('create policy user_owns_rows on public.%I for all to authenticated using (user_id=auth.uid()) with check (user_id=auth.uid())',t);
 end loop;
end $$;

-- Public checkout can only read active product details and bumps; it cannot access orders or secrets.
drop policy if exists public_active_product_read on public.products;
create policy public_active_product_read on public.products for select to anon,authenticated using (is_active=true);
drop policy if exists public_active_bump_read on public.order_bumps;
create policy public_active_bump_read on public.order_bumps for select to anon,authenticated using (
 exists(select 1 from public.products p where p.id=product_id and p.is_active=true)
);

-- Integration credentials are service-role-only. No authenticated/anon policy is created.
alter table public.merchant_integrations enable row level security;
drop policy if exists no_client_secrets on public.merchant_integrations;
drop policy if exists no_client_secret_writes on public.merchant_integrations;
drop policy if exists user_owns_rows on public.merchant_integrations;
revoke all on public.merchant_integrations from anon, authenticated;
grant all on public.merchant_integrations to service_role;

-- Safe status view: contains no secret material, only configured flags and masked labels.
drop view if exists public.merchant_integration_status;
create view public.merchant_integration_status as
select user_id,
       (coalesce(pay_merchant_id,'') <> '') as pay_merchant_id_configured,
       case when coalesce(pay_merchant_id,'')='' then null else '••••••'||right(pay_merchant_id,4) end as pay_merchant_id_masked,
       (coalesce(pay_wallet_id,'') <> '') as pay_wallet_id_configured,
       case when coalesce(pay_wallet_id,'')='' then null else '•••••'||right(pay_wallet_id,2) end as pay_wallet_id_masked,
       (coalesce(pay_api_key,'') <> '') as pay_api_key_configured,
       case when coalesce(pay_api_key,'')='' then null else 'sk_live_••••••••' end as pay_api_key_masked,
       (coalesce(pay_webhook_secret,'') <> '') as pay_webhook_secret_configured,
       case when coalesce(pay_webhook_secret,'')='' then null else '••••••••••••' end as pay_webhook_secret_masked,
       (coalesce(pushcut_url,'') <> '') as pushcut_url_configured,
       case when coalesce(pushcut_url,'')='' then null else 'https://api.pushcut.io/••••••••' end as pushcut_url_masked,
       pushcut_enabled, updated_at
from public.merchant_integrations
where user_id=auth.uid();
grant select on public.merchant_integration_status to authenticated;

-- Webhook event IDs are globally unique and webhook payloads are backend-only.
alter table public.webhook_events alter column event_id set not null;
create unique index if not exists webhook_events_event_id_uidx on public.webhook_events(event_id);
drop policy if exists webhook_service_only on public.webhook_events;
drop policy if exists webhook_owner_read on public.webhook_events;
create policy webhook_service_only on public.webhook_events for all to authenticated using (false) with check (false);
create policy webhook_owner_read on public.webhook_events for select to authenticated using (user_id=auth.uid());
revoke all on public.webhook_events from anon,authenticated;
grant select on public.webhook_events to authenticated;
grant all on public.webhook_events to service_role;

-- Notification preferences are private to each account.
create unique index if not exists notification_settings_user_id_uidx on public.notification_settings(user_id);
drop policy if exists user_owns_rows on public.notification_settings;
create policy user_owns_rows on public.notification_settings for all to authenticated using (user_id=auth.uid()) with check (user_id=auth.uid());

-- Trigger-created profiles remain keyed to auth.users.id.

-- Product media storage (public read for checkout, owner-only writes).
insert into storage.buckets (id,name,public,file_size_limit,allowed_mime_types)
values ('pay-now-assets','pay-now-assets',true,2097152,array['image/jpeg','image/png','image/webp'])
on conflict (id) do update set public=true,file_size_limit=2097152,allowed_mime_types=array['image/jpeg','image/png','image/webp'];
drop policy if exists pay_now_assets_public_read on storage.objects;
create policy pay_now_assets_public_read on storage.objects for select to anon,authenticated using (bucket_id='pay-now-assets');
drop policy if exists pay_now_assets_owner_insert on storage.objects;
create policy pay_now_assets_owner_insert on storage.objects for insert to authenticated with check (bucket_id='pay-now-assets' and (storage.foldername(name))[1]=auth.uid()::text);
drop policy if exists pay_now_assets_owner_update on storage.objects;
create policy pay_now_assets_owner_update on storage.objects for update to authenticated using (bucket_id='pay-now-assets' and (storage.foldername(name))[1]=auth.uid()::text) with check (bucket_id='pay-now-assets' and (storage.foldername(name))[1]=auth.uid()::text);
drop policy if exists pay_now_assets_owner_delete on storage.objects;
create policy pay_now_assets_owner_delete on storage.objects for delete to authenticated using (bucket_id='pay-now-assets' and (storage.foldername(name))[1]=auth.uid()::text);
