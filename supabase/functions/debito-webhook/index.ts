// Débito Pay webhook receiver. Deployed with verify_jwt = false (see supabase/config.toml);
// authenticity comes from the HMAC-SHA256 signature in the x-webhook-signature header.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { markOrderSuccessful } from "../_shared/order-paid.ts";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-webhook-signature", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const hex = (b: Uint8Array) => Array.from(b).map((x) => x.toString(16).padStart(2, "0")).join("");
const safeEqual = (a: string, b: string) => { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  try {
    const raw = await req.text();
    const signature = (req.headers.get("x-webhook-signature") || "").trim().toLowerCase().replace(/^sha256=/, "");
    if (!signature) return json({ error: "invalid_signature" }, 401);

    let payload: any;
    try { payload = JSON.parse(raw); } catch { return json({ error: "invalid_json" }, 400); }
    const event = String(payload.event || payload.type || "");
    const data = payload.data || {};
    const debitoMerchantId = String(data.merchant_id || "");
    const paymentId = String(data.payment_id || "");
    if (!debitoMerchantId || !paymentId) return json({ error: "invalid_payload" }, 400);

    const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

    // The merchant is resolved from our own stored credentials, never trusted from the payload alone:
    // nothing is processed unless the signature matches that merchant's webhook secret.
    const { data: integration } = await sb.from("merchant_integrations").select("user_id,merchant_id").eq("debito_merchant_id", debitoMerchantId).maybeSingle();
    const ownerId = integration?.user_id || integration?.merchant_id;
    if (!ownerId) return json({ error: "unknown_merchant" }, 401);
    const { data: secret } = await sb.from("merchant_secrets").select("debito_webhook_secret").eq("user_id", ownerId).maybeSingle();
    if (!secret?.debito_webhook_secret) return json({ error: "unknown_merchant" }, 401);

    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret.debito_webhook_secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const expected = hex(new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(raw))));
    if (!safeEqual(expected, signature)) return json({ error: "invalid_signature" }, 401);

    // Débito Pay retries for up to 24h and may deliver an event twice: dedupe per event + payment.
    const { error: dedupe } = await sb.from("webhook_events").insert({ user_id: ownerId, event_id: "debito:" + event + ":" + paymentId, event, payload });
    if (dedupe?.code === "23505") return json({ received: true, duplicate: true });
    if (dedupe) { console.error("debito-webhook event store", dedupe); return json({ error: "event_store_failed" }, 500); }

    const { data: order } = await sb.from("orders").select("*").eq("reference", paymentId).eq("merchant_id", ownerId).maybeSingle();
    // Payments made on the same wallet outside this app are acknowledged and ignored.
    if (!order) return json({ received: true, ignored: "order_not_found" });

    if (event === "payment.completed") {
      if (Number(data.amount) !== Number(order.amount) || (data.currency && String(data.currency).toUpperCase() !== String(order.currency).toUpperCase())) {
        console.error("debito-webhook amount/currency mismatch", { order: order.id, got: data.amount, currency: data.currency, expected: order.amount });
        return json({ received: true, ignored: "amount_mismatch" });
      }
      await markOrderSuccessful(sb, order.id);
    } else if (event === "payment.failed") {
      await sb.from("orders").update({ state: "failed", paid_at: null }).eq("id", order.id).neq("state", "successful");
    } else if (event === "payment.refunded" || event === "payment.chargeback") {
      await sb.from("orders").update({ state: "reversed" }).eq("id", order.id);
    }
    return json({ received: true });
  } catch (error) {
    console.error("debito-webhook", error);
    return json({ error: "webhook_processing_failed" }, 500);
  }
});
