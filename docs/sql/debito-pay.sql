-- Débito Pay integration (additive and safe to re-run).
-- Run this in the Supabase SQL Editor BEFORE deploying the new/updated Edge Functions.

-- Which gateway created each order ('pay' = PAY, 'debito' = Débito Pay).
alter table public.orders add column if not exists provider text not null default 'pay';

-- Non-secret Débito Pay identifiers (readable only by Edge Functions, like the PAY ones).
alter table public.merchant_integrations add column if not exists debito_merchant_id text;
alter table public.merchant_integrations add column if not exists debito_wallet_code text;

-- Secrets (server-only table, no access for anon/authenticated).
alter table public.merchant_secrets add column if not exists debito_api_key text;
alter table public.merchant_secrets add column if not exists debito_webhook_secret text;
