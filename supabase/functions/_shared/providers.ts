// Shared helpers for the payment gateways (PAY, Débito Pay and ZumboPay).
import { loadZumboCreds, zumboFetch } from "./zumbopay.ts";

export const PAY_API = "https://pay.co.mz/api/public/v1";
export const DEBITO_API = "https://gyqoaningqhurhvdugne.supabase.co/functions/v1";

export const PENDING_STATES = ["created", "pending", "processing"];
const PAID = ["paid", "successful", "succeeded", "completed", "success"];
const FAILED = ["failed", "cancelled", "expired", "reversed", "refunded", "chargeback"];

export type Provider = "pay" | "debito" | "zumbo";
// Only the exact values "debito" and "zumbo" select those gateways. Legacy values such as
// "Débito (M-Pesa + eMola)" keep using PAY, which is what those products always used.
export const resolveProvider = (value?: string | null): Provider => (value === "debito" ? "debito" : value === "zumbo" ? "zumbo" : "pay");

export const normalizeState = (raw: unknown, fallback = "pending") => {
  const s = String(raw ?? "").toLowerCase();
  if (PAID.includes(s)) return "successful";
  if (FAILED.includes(s)) return "failed";
  return s || fallback;
};

// Asks the gateway that created the order for its current state. Returns null when unknown.
export async function fetchRemoteState(sb: any, order: any): Promise<string | null> {
  const merchantId = order.merchant_id || order.user_id;
  if (!order.reference || !merchantId) return null;

  if (order.provider === "zumbo") {
    // STK-push charges (M-Pesa / e-Mola) have no status endpoint: their result only arrives by webhook.
    if (order.method === "mpesa" || order.method === "emola") return null;
    const creds = await loadZumboCreds(sb, merchantId);
    if (!creds) return null;
    const result = await zumboFetch(creds, "/payments/" + encodeURIComponent(order.reference)).catch(() => null);
    if (!result?.ok) return null;
    // Only a confirmed payment is reported here; failures/expiry are left to the webhook so a
    // lapsed link can never turn an order that was actually paid into a failed one.
    return normalizeState(result.body?.data?.status) === "successful" ? "successful" : null;
  }

  if (order.provider === "debito") {
    const { data: secret } = await sb.from("merchant_secrets").select("debito_api_key").eq("user_id", merchantId).maybeSingle();
    if (!secret?.debito_api_key) return null;
    const response = await fetch(DEBITO_API + "/payment-orchestrator", {
      method: "POST",
      headers: { Authorization: "Bearer " + secret.debito_api_key, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ action: "check-status", payment_id: order.reference }),
    });
    if (!response.ok) return null;
    const data = await response.json().catch(() => null);
    if (!data || data.success === false) return null;
    return normalizeState(data.payment?.status);
  }

  const [{ data: integration }, { data: secret }] = await Promise.all([
    sb.from("merchant_integrations").select("pay_merchant_id,pay_wallet_id").eq("merchant_id", merchantId).maybeSingle(),
    sb.from("merchant_secrets").select("pay_api_key").eq("user_id", merchantId).maybeSingle(),
  ]);
  if (!integration?.pay_merchant_id || !secret?.pay_api_key) return null;
  const response = await fetch(PAY_API + "/charges?reference=" + encodeURIComponent(order.reference), {
    headers: { Authorization: "Bearer " + secret.pay_api_key, "X-Merchant-Id": integration.pay_merchant_id, "X-Wallet-Id": integration.pay_wallet_id },
  });
  if (!response.ok) return null;
  const data = await response.json().catch(() => null);
  return data ? normalizeState(data.status) : null;
}
