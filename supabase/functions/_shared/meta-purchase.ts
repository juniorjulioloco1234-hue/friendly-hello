import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";

const sha256=async(value:string)=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value)))).map(x=>x.toString(16).padStart(2,"0")).join("");

export async function sendMetaPurchase(admin:SupabaseClient, order:any):Promise<void>{
 let logId:string|undefined;
 try{
  const merchantId=String(order.user_id||order.merchant_id||"");
  if(!merchantId||!order.id)return;
  const [{data:product,error:productError},{data:settings,error:settingsError},{data:secret,error:secretError}]=await Promise.all([
   admin.from("products").select("id,name,slug,pixel_id").eq("id",order.product_id).maybeSingle(),
   admin.from("pixel_settings").select("pixel_id,enabled_events,test_event_code").eq("merchant_id",merchantId).maybeSingle(),
   admin.from("merchant_secrets").select("meta_access_token").eq("user_id",merchantId).maybeSingle()
  ]);
  if(productError||settingsError||secretError)throw productError||settingsError||secretError;
  const enabled=settings?.enabled_events??{PageView:true,InitiateCheckout:true,Purchase:true};
  if(enabled.Purchase===false)return;
  const pixelId=String(product?.pixel_id||settings?.pixel_id||"").trim();
  if(!pixelId)return;
  const token=String(secret?.meta_access_token||"").trim();
  if(!token)throw new Error("Token da API de Conversões não configurado.");
  const eventId=String(order.id);
  const {data:existing}=await admin.from("pixel_event_log").select("id,status").eq("order_id",eventId).eq("event_name","Purchase").maybeSingle();
  if(existing?.status==="ok"||existing?.status==="processing")return;
  if(existing?.status==="error"){
   const {data:claimed}=await admin.from("pixel_event_log").update({status:"processing",error:null,created_at:new Date().toISOString()}).eq("id",existing.id).eq("status","error").select("id").maybeSingle();
   if(!claimed)return;
   logId=claimed.id;
  }else{
   const {data:created,error:insertError}=await admin.from("pixel_event_log").insert({merchant_id:merchantId,order_id:eventId,event_name:"Purchase",event_id:eventId,status:"processing"}).select("id").single();
   if(insertError?.code==="23505")return;
   if(insertError)throw insertError;
   logId=created.id;
  }
  const email=String(order.customer_email||"").trim().toLowerCase().replace(/\\s+/g,"");
  const phone=String(order.customer_contact||"").replace(/\\D/g,"");
  const appBase=String(Deno.env.get("APP_BASE_URL")||"").replace(/\/$/,"");
  const sourceUrl=String(order.event_source_url||(appBase?appBase+"/pay/"+(product?.slug||""):""));
  if(!sourceUrl)throw new Error("URL de origem do checkout não disponível.");
  const userData:Record<string,string>={};
  if(email)userData.em=await sha256(email);
  if(phone)userData.ph=await sha256(phone);
  const eventData:any={
   data:[{
    event_name:"Purchase",event_time:Math.floor(Date.now()/1000),event_id:eventId,
    action_source:"website",event_source_url:sourceUrl,
    user_data:userData,
    custom_data:{
     value:Number(order.amount||0),currency:String(order.currency||"MZN").toUpperCase(),
     content_name:String(product?.name||"Produto"),content_ids:[String(product?.id||order.product_id)],
     content_type:"product"
    }
   }]
  };
  if(settings?.test_event_code)eventData.test_event_code=settings.test_event_code;
  const response=await fetch("https://graph.facebook.com/v21.0/"+encodeURIComponent(pixelId)+"/events?access_token="+encodeURIComponent(token),{
   method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(eventData),signal:AbortSignal.timeout(5000)
  });
  const result=await response.json().catch(()=>({}));
  if(!response.ok)throw new Error(String(result.error?.message||"Meta CAPI respondeu HTTP "+response.status).slice(0,500));
  if(logId)await admin.from("pixel_event_log").update({status:"ok",error:null}).eq("id",logId);
 }catch(error){
  const message=String(error instanceof Error?error.message:error).slice(0,500);
  console.error("meta-purchase-tracking",message);
  if(logId)await admin.from("pixel_event_log").update({status:"error",error:message}).eq("id",logId);
  else{
   const merchantId=String(order.user_id||order.merchant_id||"");
   if(merchantId&&order.id)await admin.from("pixel_event_log").insert({merchant_id:merchantId,order_id:order.id,event_name:"Purchase",event_id:String(order.id),status:"error",error:message});
  }
 }
}
