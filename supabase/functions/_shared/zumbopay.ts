// ZumboPay (https://zumbopay.com) helpers shared by the Edge Functions.
// Docs: base URL https://zumbopay.com/api/public/v1, Bearer API key (zk_live_… / zk_test_…) + X-Merchant-Id (MCH_…).
export const ZUMBO_API = (Deno.env.get("ZUMBO_API_URL") || "https://zumbopay.com/api/public/v1").replace(/\/$/, "");

// ZumboPay announced M-Pesa as temporarily unavailable. Keep it off until they confirm it is back
// (set ZUMBO_MPESA_ENABLED=true in the Edge Function secrets, and VITE_ZUMBO_MPESA=true for the checkout page).
export const zumboMpesaEnabled = () => Deno.env.get("ZUMBO_MPESA_ENABLED") === "true";

export type ZumboCreds = { merchantId: string; apiKey: string; wallets: Record<string, string> };

export async function loadZumboCreds(sb: any, ownerId: string): Promise<ZumboCreds | null> {
  const [{ data: integration }, { data: secret }] = await Promise.all([
    sb.from("merchant_integrations").select("zumbo_merchant_id,zumbo_wallets").eq("user_id", ownerId).maybeSingle(),
    sb.from("merchant_secrets").select("zumbo_api_key").eq("user_id", ownerId).maybeSingle(),
  ]);
  if (!integration?.zumbo_merchant_id || !secret?.zumbo_api_key) return null;
  return { merchantId: String(integration.zumbo_merchant_id), apiKey: String(secret.zumbo_api_key), wallets: integration.zumbo_wallets || {} };
}

export type ZumboResult = { status: number; ok: boolean; body: any; errorCode: string; errorMessage: string };

export async function zumboFetch(
  creds: ZumboCreds,
  path: string,
  init: { method?: string; body?: unknown; idempotencyKey?: string } = {},
): Promise<ZumboResult> {
  const headers: Record<string, string> = {
    Authorization: "Bearer " + creds.apiKey,
    "X-Merchant-Id": creds.merchantId,
    Accept: "application/json",
  };
  if (init.body !== undefined) headers["Content-Type"] = "application/json";
  if (init.idempotencyKey) headers["Idempotency-Key"] = init.idempotencyKey;
  const response = await fetch(ZUMBO_API + path, {
    method: init.method || "GET",
    headers,
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    signal: AbortSignal.timeout(25000),
  });
  const body = await response.json().catch(() => ({}));
  return { status: response.status, ok: response.ok, body, errorCode: String(body?.error?.code ?? ""), errorMessage: String(body?.error?.message ?? "") };
}

const round2 = (n: number) => Math.round(n * 100) / 100;

// Estimated split for the dashboard until the webhook confirms the real figures:
// platform commission 10% (+ 0.90 MT stamp duty on e-Mola).
export function zumboEstimate(method: string, amount: number) {
  const fee = Math.min(amount, round2(amount * 0.1 + (method === "emola" ? 0.9 : 0)));
  return { fee, net: round2(amount - fee) };
}

export const moneyOrNull = (v: unknown): number | null => {
  const n = typeof v === "string" || typeof v === "number" ? Number(v) : NaN;
  return Number.isFinite(n) && n >= 0 ? n : null;
};
