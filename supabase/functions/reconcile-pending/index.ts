import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { sendMetaPurchase } from "../_shared/meta-purchase.ts";
import { markOrderSuccessful } from "../_shared/order-paid.ts";
import { fetchRemoteState, PENDING_STATES } from "../_shared/providers.ts";
declare const EdgeRuntime: { waitUntil(promise: Promise<unknown>): void };
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization,x-client-info,apikey,content-type","Access-Control-Allow-Methods":"POST,OPTIONS"};
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{...cors,"Content-Type":"application/json"}});
const admin=()=>createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,{auth:{persistSession:false}});
Deno.serve(async req=>{
 if(req.method==="OPTIONS")return new Response("ok",{headers:cors});
 if(req.method!=="POST")return json({error:"method_not_allowed"},405);
 if(req.headers.get("x-cron-secret")!==Deno.env.get("CRON_SECRET"))return json({error:"unauthorized"},401);
 const sb=admin();
 const {data:orders,error}=await sb.from("orders").select("*").in("state",PENDING_STATES).not("reference","is",null).limit(100);
 if(error)return json({error:"orders_lookup_failed"},500);
 let checked=0;
 for(const order of orders||[]){
  try{
   const remote=await fetchRemoteState(sb,order); // PAY or Débito Pay, depending on order.provider
   if(remote==="successful")await markOrderSuccessful(sb,order.id);
   else if(remote==="failed")await sb.from("orders").update({state:"failed",paid_at:null}).eq("id",order.id).in("state",PENDING_STATES);
   if(remote)checked++;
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