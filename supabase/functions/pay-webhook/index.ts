// Supabase Edge Function. Deploy with --no-verify-jwt only for public webhook endpoints.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { sendMetaPurchase } from "../_shared/meta-purchase.ts";
declare const EdgeRuntime: { waitUntil(promise: Promise<unknown>): void };
const cors = { "Access-Control-Allow-Origin":"*", "Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods":"POST, GET, OPTIONS" };
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{...cors,"Content-Type":"application/json"}});
const supabase=()=>createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

const hex=(b:Uint8Array)=>Array.from(b).map(x=>x.toString(16).padStart(2,"0")).join("");
const safeEqual=(a:string,b:string)=>{if(a.length!==b.length)return false;let d=0;for(let i=0;i<a.length;i++)d|=a.charCodeAt(i)^b.charCodeAt(i);return d===0};
Deno.serve(async req=>{
 if(req.method==="OPTIONS")return new Response("ok",{headers:cors});
 try{
  const raw=await req.text(); const signature=req.headers.get("X-Pay-Signature")||"";const eventId=req.headers.get("X-Pay-Event-Id")||"";
  const match=signature.match(/^t=(\d+),v1=([a-f0-9]+)$/i);if(!match||!eventId)return json({error:"invalid_signature"},401);
  const ts=Number(match[1]);if(Math.abs(Date.now()/1000-ts)>300)return json({error:"stale_signature"},401);
  const sb=supabase();const payload=JSON.parse(raw);const event=payload.event||payload.type;
  // Resolve merchant by PAY merchant id from event metadata/reference; never trust payload merchant_id without matching a stored credential.
  const merchantId=payload.data?.merchant_id||payload.merchant_id;
  if(!merchantId)return json({error:"merchant_not_found"},400);
  // payload.data.merchant_id is the PAY merchant id (10 digits), stored in merchant_integrations.pay_merchant_id.
  const isUuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(merchantId));
  const {data:integration,error:lookupError}=await sb.from("merchant_integrations").select("user_id").eq("pay_merchant_id",String(merchantId)).maybeSingle();
  if(lookupError)console.error("pay-webhook merchant lookup",lookupError);
  const ownerId=integration?.user_id||(isUuid?String(merchantId):null);
  if(!ownerId)return json({error:"unknown_merchant"},401);
  const {data:secret}=await sb.from("merchant_secrets").select("pay_webhook_secret").eq("user_id",ownerId).maybeSingle();
  if(!secret?.pay_webhook_secret)return json({error:"unknown_merchant"},401);
  const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(secret.pay_webhook_secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
  const expected=hex(new Uint8Array(await crypto.subtle.sign("HMAC",key,new TextEncoder().encode(ts+"."+raw))));
  if(!safeEqual(expected,match[2].toLowerCase()))return json({error:"invalid_signature"},401);
  const reference=payload.data?.reference;
  const {data:linkedOrder}=reference?await sb.from("orders").select("user_id,merchant_id").eq("reference",reference).maybeSingle():{data:null};
  const {error:dedupe}=await sb.from("webhook_events").insert({user_id:linkedOrder?.user_id||linkedOrder?.merchant_id||null,event_id:eventId,event,payload});
  if(dedupe?.code==="23505")return json({received:true,duplicate:true});
  if(dedupe)return json({error:"event_store_failed"},500);
  if(event==="payment.succeeded"||event==="payment.failed"){
   const state=event==="payment.succeeded"?"successful":"failed";
   const {data:order}=await sb.from("orders").update({state,paid_at:state==="successful"?new Date().toISOString():null}).eq("reference",reference).select("*").single();
   if(order&&state==="successful"){
    const {data:customer}=await sb.from("customers").upsert({merchant_id:order.merchant_id,name:order.customer_name,email:order.customer_email,phone:order.customer_contact,total_spent:order.amount,purchases:1},{onConflict:"merchant_id,email"}).select("id").single();
    if(customer)await sb.from("orders").update({customer_id:customer.id}).eq("id",order.id);
    // Meta CAPI is best-effort and runs outside the payment/webhook response path.
    EdgeRuntime.waitUntil(sendMetaPurchase(sb,order).catch(error=>console.error("meta-purchase-dispatch",error)));
    // Delivery and Pushcut remain unchanged and independent.
   }
  }else if(event==="payout.paid"){
   await sb.from("payouts").update({state:"paid",updated_at:new Date().toISOString()}).eq("pay_reference",reference);
  }
  return json({received:true});
 }catch(error){console.error("pay-webhook",error);return json({error:"webhook_processing_failed"},500)}
});
