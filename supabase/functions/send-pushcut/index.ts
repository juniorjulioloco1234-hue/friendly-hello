// Supabase Edge Function. Deploy with --no-verify-jwt only for public webhook endpoints.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
const cors = { "Access-Control-Allow-Origin":"*", "Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods":"POST, GET, OPTIONS" };
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{...cors,"Content-Type":"application/json"}});
const supabase=()=>createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

Deno.serve(async req=>{
 if(req.method==="OPTIONS")return new Response("ok",{headers:cors});
 try{
  const auth=req.headers.get("Authorization");if(!auth)return json({error:"unauthorized"},401);
  const sb=supabase();const {data:{user}}=await sb.auth.getUser(auth.replace(/^Bearer\s+/i,""));if(!user)return json({error:"unauthorized"},401);
  const body=await req.json();const {data:i}=await sb.from("merchant_integrations").select("pushcut_enabled").eq("merchant_id",user.id).single();
  const {data:secret}=await sb.from("merchant_secrets").select("pushcut_url").eq("user_id",user.id).maybeSingle();
  if(!secret?.pushcut_url)return json({error:"Pushcut não configurado."},400);
  const {data:s}=await sb.from("notification_settings").select("title,body").eq("merchant_id",user.id).single();
  const render=(v:string)=>v.replaceAll("{amount}",String(body.amount||"")).replaceAll("{product}",String(body.product||"")).replaceAll("{customer}",String(body.customer||""));
  const r=await fetch(secret.pushcut_url,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({title:render(s?.title||"💰 VENDA REALIZADA from Pay Now"),text:render(s?.body||"Você recebeu {amount}")})});
  await sb.from("notification_logs").insert({merchant_id:user.id,destination:"pushcut",status_code:r.status,error:r.ok?null:"Pushcut HTTP "+r.status});
  return json({sent:r.ok,status:r.status},r.ok?200:502);
 }catch(_){return json({error:"Falha ao enviar notificação."},500)}
});
