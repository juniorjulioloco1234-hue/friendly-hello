// ZumboPay webhook receiver. Deployed with verify_jwt = false (see supabase/config.toml);
// authenticity comes from the HMAC-SHA256 signature of the raw body in the x-zumbopay-signature header.
// ZumboPay does not document the payload fields, so the order is located defensively
// (our order id echoed as source_id, or the payment reference) and ONLY THEN is the signature checked
// against that order's merchant secret. Nothing is changed unless the signature matches.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { markOrderSuccessful } from "../_shared/order-paid.ts";
import { moneyOrNull } from "../_shared/zumbopay.ts";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-zumbopay-signature", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const hex = (b: Uint8Array) => Array.from(b).map((x) => x.toString(16).padStart(2, "0")).join("");
const safeEqual = (a: string, b: string) => { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };
const str = (v: unknown) => (typeof v === "string" || typeof v === "number" ? String(v).trim() : "");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  let eventKey = "";
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  try {
    const raw = await req.text();
    const signature = (req.headers.get("x-zumbopay-signature") || "").trim().toLowerCase().replace(/^sha256=/, "");
    if (!signature) return json({ error: "invalid_signature" }, 401);

    let payload: any;
    try { payload = JSON.parse(raw); } catch { return json({ error: "invalid_json" }, 400); }
    const event = str(payload.event || payload.type);
    const data = payload.data && typeof payload.data === "object" ? payload.data : payload;
    if (!event) return json({ error: "invalid_payload" }, 400);

    // 1) Locate the order (echoed source_id first, then the payment reference).
    const sourceId = [data.source_id, payload.source_id, data.metadata?.source_id].map(str).find((v) => UUID.test(v));
    const refs = [...new Set([data.reference, data.payment_reference, data.payment_id, data.charge_reference, payload.reference, data.payment?.reference].map(str).filter(Boolean))];
    let order: any = null;
    if (sourceId) order = (await sb.from("orders").select("*").eq("id", sourceId).eq("provider", "zumbo").maybeSingle()).data;
    if (!order && refs.length) order = (await sb.from("orders").select("*").in("reference", refs).eq("provider", "zumbo").limit(1)).data?.[0] ?? null;
    // Payments made on the same wallet outside this app are acknowledged and ignored.
    if (!order) return json({ received: true, ignored: "order_not_found" });

    // 2) Verify the signature with THAT merchant's webhook secret.
    const ownerId = order.merchant_id || order.user_id;
    const { data: secret } = await sb.from("merchant_secrets").select("zumbo_webhook_secret").eq("user_id", ownerId).maybeSingle();
    if (!secret?.zumbo_webhook_secret) return json({ error: "unknown_merchant" }, 401);
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret.zumbo_webhook_secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const expected = hex(new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(raw))));
    if (!safeEqual(expected, signature)) return json({ error: "invalid_signature" }, 401);

    // 3) If the payload names a merchant (MCH_…), it must be the one that owns the order.
    const payloadMerchant = str(data.merchant_id || payload.merchant_id);
    if (/^MCH_/i.test(payloadMerchant)) {
      const { data: integration } = await sb.from("merchant_integrations").select("zumbo_merchant_id").eq("user_id", ownerId).maybeSingle();
      if (integration?.zumbo_merchant_id && integration.zumbo_merchant_id.toUpperCase() !== payloadMerchant.toUpperCase()) return json({ received: true, ignored: "merchant_mismatch" });
    }

    // 4) Dedupe (ZumboPay may redeliver). The row is removed again if processing fails, so a retry still works.
    eventKey = "zumbo:" + (str(payload.id || payload.event_id) || event + ":" + (order.reference || order.id));
    const { error: dedupe } = await sb.from("webhook_events").insert({ user_id: ownerId, event_id: eventKey, event, payload });
    if (dedupe?.code === "23505") { eventKey = ""; return json({ received: true, duplicate: true }); }
    if (dedupe) { console.error("zumbo-webhook event store", dedupe); eventKey = ""; return json({ error: "event_store_failed" }, 500); }

    if (event === "payment.succeeded") {
      const gotAmount = moneyOrNull(data.amount);
      if (gotAmount !== null && Math.abs(gotAmount - Number(order.amount)) > 0.009) console.warn("zumbo-webhook amount differs", { order: order.id, got: gotAmount, expected: order.amount });
      // Use the real figures when ZumboPay reports them; otherwise keep the estimate made at creation.
      const fee = moneyOrNull(data.fee_amount ?? data.fee), net = moneyOrNull(data.net_amount ?? data.net);
      if (fee !== null && net !== null && net <= Number(order.amount)) await sb.from("orders").update({ fee, net }).eq("id", order.id);
      await markOrderSuccessful(sb, order.id);
    } else if (event === "payment.failed") {
      await sb.from("orders").update({ state: "failed", paid_at: null }).eq("id", order.id).neq("state", "successful");
    } else if (event === "payment.refunded") {
      await sb.from("orders").update({ state: "reversed" }).eq("id", order.id);
    }
    return json({ received: true });
  } catch (error) {
    console.error("zumbo-webhook", error);
    if (eventKey) await sb.from("webhook_events").delete().eq("event_id", eventKey).then(() => {}, () => {});
    return json({ error: "webhook_processing_failed" }, 500);
  }
});
