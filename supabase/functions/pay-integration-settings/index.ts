import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "GET, POST, OPTIONS" };
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
  try {
    const url = Deno.env.get("SUPABASE_URL")!;
    const anon = Deno.env.get("SUPABASE_ANON_KEY")!;
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const token = req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");
    if (!token) return json({ error: "Sessão necessária." }, 401);
    const authClient = createClient(url, anon, { global: { headers: { Authorization: `Bearer ${token}` } }, auth: { persistSession: false } });
    const { data: { user }, error: authError } = await authClient.auth.getUser(token);
    if (authError || !user) return json({ error: "Sessão inválida." }, 401);
    const admin = createClient(url, serviceKey, { auth: { persistSession: false } });
    if (req.method === "GET") {
      const { data, error } = await admin.from("merchant_integrations").select("pay_merchant_id,pay_wallet_id,pay_api_key,pay_webhook_secret,pushcut_url,pushcut_enabled").eq("user_id", user.id).maybeSingle();
      if (error) throw error;
      const v = data;
      return json({
        pay_merchant_id_configured: !!v?.pay_merchant_id,
        pay_merchant_id_masked: v?.pay_merchant_id ? "••••••" + v.pay_merchant_id.slice(-4) : null,
        pay_wallet_id_configured: !!v?.pay_wallet_id,
        pay_wallet_id_masked: v?.pay_wallet_id ? "•••••" + v.pay_wallet_id.slice(-2) : null,
        pay_api_key_configured: !!v?.pay_api_key, pay_api_key_masked: v?.pay_api_key ? "sk_live_••••••••" : null,
        pay_webhook_secret_configured: !!v?.pay_webhook_secret, pay_webhook_secret_masked: v?.pay_webhook_secret ? "••••••••••••" : null,
        pushcut_url_configured: !!v?.pushcut_url, pushcut_url_masked: v?.pushcut_url ? "https://api.pushcut.io/••••••••" : null,
        pushcut_enabled: !!v?.pushcut_enabled
      });
    }
    if (req.method === "POST") {
      const body = await req.json();
      if (body.action === "test") {
        const { data: saved, error: lookupError } = await admin.from("merchant_integrations").select("pay_merchant_id,pay_wallet_id,pay_api_key").eq("user_id", user.id).maybeSingle();
        if (lookupError) throw lookupError;
        if (!saved?.pay_api_key || !saved?.pay_merchant_id) return json({ error: "Configure primeiro as credenciais PAY." }, 400);
        const headers: Record<string,string> = { Authorization: "Bearer " + saved.pay_api_key, "X-Merchant-Id": saved.pay_merchant_id };
        if (saved.pay_wallet_id) headers["X-Wallet-Id"] = saved.pay_wallet_id;
        const response = await fetch("https://pay.co.mz/api/public/v1/charges?limit=1", { headers });
        return json({ connected: response.ok, status: response.status }, response.ok ? 200 : 502);
      }
      const allowed = ["pay_merchant_id", "pay_wallet_id", "pay_api_key", "pay_webhook_secret", "pushcut_url", "pushcut_enabled"];
      const row: Record<string, unknown> = { user_id: user.id, merchant_id: user.id, updated_at: new Date().toISOString() };
      for (const key of allowed) if (Object.prototype.hasOwnProperty.call(body, key)) row[key] = body[key];
      const { error } = await admin.from("merchant_integrations").upsert(row, { onConflict: "user_id" });
      if (error) throw error;
      return json({ saved: true });
    }
    return json({ error: "Método não permitido." }, 405);
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : "Erro interno." }, 500);
  }
});
