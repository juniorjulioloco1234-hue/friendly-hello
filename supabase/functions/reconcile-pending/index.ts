import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { sendMetaPurchase } from "../_shared/meta-purchase.ts";
declare const EdgeRuntime: { waitUntil(promise: Promise<unknown>): void };
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization,x-client-info,apikey,content-type","Access-Control-Allow-Methods":"POST,OPTIONS"};
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{...cors,"Content-Type":"application/json"}});
const admin=()=>createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,{auth:{persistSession:false}});
Deno.serve(async req=>{
 if(req.method==="OPTIONS")return new Response("ok",{headers:cors});
 if(req.method!=="POST")return json({error:"method_not_allowed"},405);
 if(req.headers.get("x-cron-secret")!==Deno.env.get("CRON_SECRET"))return json({error:"unauthorized"},401);
 const sb=admin();
 const {data:orders,error}=await sb.from("orders").select("id,user_id,merchant_id,product_id,reference,state").in("state",["created","pending","processing"]).not("reference","is",null).limit(100);
 if(error)return json({error:"orders_lookup_failed"},500);
 let checked=0;
 for(const order of orders||[]){
  const [{data:integration},{data:secret}]=await Promise.all([
   sb.from("merchant_integrations").select("pay_merchant_id,pay_wallet_id").eq("merchant_id",order.merchant_id).maybeSingle(),
   sb.from("merchant_secrets").select("pay_api_key").eq("user_id",order.merchant_id).maybeSingle()
  ]);
  if(!integration?.pay_merchant_id||!secret?.pay_api_key)continue;
  try{
   const response=await fetch("https://pay.co.mz/api/public/v1/charges?reference="+encodeURIComponent(order.reference),{headers:{
    Authorization:"Bearer "+secret.pay_api_key,"X-Merchant-Id":integration.pay_merchant_id,"X-Wallet-Id":integration.pay_wallet_id
   }});
   if(response.ok){
    const data=await response.json();
    const status=String(data.status||"").toLowerCase();
    const normalized=["paid","successful","succeeded","completed"].includes(status)?"successful":
      ["failed","cancelled","expired","reversed"].includes(status)?"failed":status;
    if(["successful","failed"].includes(normalized)){\n     const {data:updated,error:updateError}=await sb.from("orders").update({state:normalized,paid_at:normalized==="successful"?new Date().toISOString():null}).eq("id",order.id).in("state",["created","pending","processing"]).select("*").maybeSingle();\n     if(updateError)throw updateError;\n     if(updated&&normalized==="successful")EdgeRuntime.waitUntil(sendMetaPurchase(sb,updated).catch(error=>console.error("meta-purchase-dispatch",error)));\n    }
    checked++;
   }
  }catch{/* retry on next cron tick */}
 }
 // Retry failed Meta Purchase deliveries without touching the already-paid order.
 const {data:failedPixelLogs}=await sb.from("pixel_event_log").select("order_id").eq("event_name","Purchase").eq("status","error").not("order_id","is",null).limit(100);
 for(const log of failedPixelLogs||[]){
  const {data:paidOrder}=await sb.from("orders").select("*").eq("id",log.order_id).in("state",["successful","paid","succeeded","completed"]).maybeSingle();
  if(paidOrder)EdgeRuntime.waitUntil(sendMetaPurchase(sb,paidOrder).catch(error=>console.error("meta-purchase-retry",error)));
 }
 return json({checked});
});