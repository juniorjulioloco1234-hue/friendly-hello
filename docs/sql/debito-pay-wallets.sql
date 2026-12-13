-- Débito Pay: one wallet per payment method (M-Pesa, e-Mola, mKesh, card, PayFast).
-- Run in the Supabase SQL Editor. Additive and safe to re-run.
alter table public.merchant_integrations add column if not exists debito_wallets jsonb not null default '{}'::jsonb;
