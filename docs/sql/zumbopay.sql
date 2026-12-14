-- ZumboPay integration (additive and safe to re-run).
-- Run this in the Supabase SQL Editor BEFORE deploying the new/updated Edge Functions.

-- Which gateway created each order ('pay' | 'debito' | 'zumbo'). Already added by debito-pay.sql.
alter table public.orders add column if not exists provider text not null default 'pay';

-- Non-secret ZumboPay identifiers (readable only by Edge Functions).
-- zumbo_wallets maps a payment method to its ZumboPay wallet_id: {"emola":"<uuid>","mkesh":"<uuid>","card":"<uuid>","mpesa":"<uuid>"}
alter table public.merchant_integrations add column if not exists zumbo_merchant_id text;
alter table public.merchant_integrations add column if not exists zumbo_wallets jsonb not null default '{}'::jsonb;

-- Secrets (server-only table, no access for anon/authenticated).
alter table public.merchant_secrets add column if not exists zumbo_api_key text;
alter table public.merchant_secrets add column if not exists zumbo_webhook_secret text;
