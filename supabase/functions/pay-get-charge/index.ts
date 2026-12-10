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
  const reference=new URL(req.url).searchParams.get("reference");if(!reference)return json({error:"reference_required"},400);
  const {data:order}=await sb.from("orders").select("id,reference,state,merchant_id").eq("reference",reference).eq("merchant_id",user.id).single();
  if(!order)return json({error:"not_found"},404);
  const [{data:integration},{data:secret}]=await Promise.all([sb.from("merchant_integrations").select("pay_merchant_id,pay_wallet_id").eq("merchant_id",user.id).single(),sb.from("merchant_secrets").select("pay_api_key").eq("user_id",user.id).maybeSingle()]);
  if(!secret?.pay_api_key||!integration?.pay_merchant_id)return json({error:"Credenciais PAY indisponíveis."},503);
  const response=await fetch("https://pay.co.mz/api/public/v1/charges?reference="+encodeURIComponent(reference),{headers:{"Authorization":"Bearer "+secret.pay_api_key,"X-Merchant-Id":integration.pay_merchant_id,"X-Wallet-Id":integration.pay_wallet_id}});
  const result=await response.json().catch(()=>({}));if(!response.ok)return json({error:result.error||"Falha ao consultar pagamento."},response.status);
  const state=result.status||order.state;await sb.from("orders").update({state}).eq("id",order.id);
  return json({reference,state,checkout_url:result.checkout_url});
 }catch(_){return json({error:"Erro ao consultar pagamento."},500)}
});
