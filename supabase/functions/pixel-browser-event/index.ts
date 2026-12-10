import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization,x-client-info,apikey,content-type","Access-Control-Allow-Methods":"POST,OPTIONS"};
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{...cors,"Content-Type":"application/json"}});
Deno.serve(async req=>{
 if(req.method==="OPTIONS")return new Response("ok",{headers:cors});
 if(req.method!=="POST")return json({error:"Método não permitido."},405);
 try{
  const body=await req.json(),slug=String(body.slug||""),eventName=String(body.event_name||""),eventId=String(body.event_id||"");
  if(!slug||!["PageView","InitiateCheckout"].includes(eventName)||!eventId)return json({error:"Evento inválido."},400);
  const admin=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,{auth:{persistSession:false}});
  const {data:product,error:productError}=await admin.from("products").select("id,user_id,merchant_id,pixel_id").eq("slug",slug).eq("is_active",true).maybeSingle();
  if(productError||!product)return json({error:"Produto indisponível."},404);
  const merchantId=String(product.user_id||product.merchant_id);
  const {data:settings}=await admin.from("pixel_settings").select("pixel_id,enabled_events").eq("merchant_id",merchantId).maybeSingle();
  const enabled=settings?.enabled_events??{PageView:true,InitiateCheckout:true,Purchase:true};
  if(enabled[eventName]===false||!(product.pixel_id||settings?.pixel_id))return json({logged:false});
  const {error}=await admin.from("pixel_event_log").insert({merchant_id:merchantId,event_name:eventName,event_id:eventId,status:"ok"});
  if(error)throw error;
  return json({logged:true});
 }catch(error){console.error("pixel-browser-event",error);return json({logged:false});}
});
