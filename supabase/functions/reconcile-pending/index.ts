// Supabase Edge Function. Deploy with --no-verify-jwt only for public webhook endpoints.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
const cors = { "Access-Control-Allow-Origin":"*", "Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods":"POST, GET, OPTIONS" };
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{...cors,"Content-Type":"application/json"}});
const supabase=()=>createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

Deno.serve(async req=>{
 if(req.method!=="POST")return json({error:"method_not_allowed"},405);
 if(req.headers.get("x-cron-secret")!==Deno.env.get("CRON_SECRET"))return json({error:"unauthorized"},401);
 const sb=supabase();const {data:orders}=await sb.from("orders").select("id,merchant_id,reference,state").in("state",["created","pending","processing"]).not("reference","is",null).limit(100);
 let checked=0;
 for(const order of orders||[]){
  const {data:i}=await sb.from("merchant_integrations").select("pay_api_key,pay_merchant_id").eq("merchant_id",order.merchant_id).single();if(!i?.pay_api_key)continue;
  try{const r=await fetch("https://pay.co.mz/api/public/v1/charges?reference="+encodeURIComponent(order.reference),{headers:{"Authorization":"Bearer "+i.pay_api_key,"X-Merchant-Id":i.pay_merchant_id}});if(r.ok){const d=await r.json();if(["successful","failed","cancelled","expired","reversed"].includes(d.status))await sb.from("orders").update({state:d.status,paid_at:d.status==="successful"?new Date().toISOString():null}).eq("id",order.id);checked++;}}catch(_){/* retry on next cron tick */}
 }
 return json({checked});
});
