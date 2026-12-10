import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization,x-client-info,apikey,content-type","Access-Control-Allow-Methods":"POST,OPTIONS"};
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{...cors,"Content-Type":"application/json"}});
Deno.serve(async req=>{
 if(req.method==="OPTIONS")return new Response("ok",{headers:cors});
 if(req.method!=="POST")return json({error:"Método não permitido."},405);
 try{
  const url=Deno.env.get("SUPABASE_URL")!,anon=Deno.env.get("SUPABASE_ANON_KEY")!,service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const token=req.headers.get("Authorization")?.replace(/^Bearer\\s+/i,"");
  if(!token)return json({error:"Sessão necessária."},401);
  const auth=createClient(url,anon,{global:{headers:{Authorization:"Bearer "+token}},auth:{persistSession:false}});
  const {data:{user},error:authError}=await auth.auth.getUser(token);
  if(authError||!user)return json({error:"Sessão inválida."},401);
  const admin=createClient(url,service,{auth:{persistSession:false}});
  const [{data:settings,error:settingsError},{data:secret,error:secretError}]=await Promise.all([
   admin.from("pixel_settings").select("pixel_id,test_event_code").eq("merchant_id",user.id).maybeSingle(),
   admin.from("merchant_secrets").select("meta_access_token").eq("user_id",user.id).maybeSingle()
  ]);
  if(settingsError||secretError)throw settingsError||secretError;
  const pixelId=String(settings?.pixel_id||"").trim(),accessToken=String(secret?.meta_access_token||"").trim();
  if(!/^\\d+$/.test(pixelId))return json({error:"Guarde primeiro um Pixel ID válido."},400);
  if(!accessToken)return json({error:"Guarde o Token da API de Conversões para enviar o teste."},400);
  const eventId=crypto.randomUUID(),sourceUrl=(req.headers.get("origin")||Deno.env.get("APP_BASE_URL")||"https://example.com")+"/";
  const {data:log,error:logError}=await admin.from("pixel_event_log").insert({merchant_id:user.id,event_name:"TestEvent",event_id:eventId,status:"processing"}).select("id").single();
  if(logError)throw logError;
  try{
   const body:any={data:[{event_name:"TestEvent",event_time:Math.floor(Date.now()/1000),event_id:eventId,action_source:"website",event_source_url:sourceUrl,user_data:{},custom_data:{currency:"MZN",value:1,content_name:"Teste Pay Now"}}]};
   if(settings?.test_event_code)body.test_event_code=settings.test_event_code;
   const response=await fetch("https://graph.facebook.com/v21.0/"+encodeURIComponent(pixelId)+"/events?access_token="+encodeURIComponent(accessToken),{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body),signal:AbortSignal.timeout(6000)});
   const result=await response.json().catch(()=>({}));
   if(!response.ok)throw new Error(String(result.error?.message||"Meta respondeu HTTP "+response.status).slice(0,500));
   await admin.from("pixel_event_log").update({status:"ok",error:null}).eq("id",log.id);
   return json({sent:true});
  }catch(error){
   const message=String(error instanceof Error?error.message:error).slice(0,500);
   await admin.from("pixel_event_log").update({status:"error",error:message}).eq("id",log.id);
   return json({error:message},502);
  }
 }catch(error){console.error("pixel-test-event",error);return json({error:"Não foi possível enviar o evento de teste."},500);}
});
