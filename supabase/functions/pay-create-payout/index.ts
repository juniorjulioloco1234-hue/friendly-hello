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
  const {amount}=await req.json();if(!Number.isFinite(amount)||amount<1000||amount>10000000)return json({error:"O saque mínimo é 1.000 MZN."},400);
  const {data:integration}=await sb.from("merchant_integrations").select("pay_merchant_id,pay_wallet_id").eq("merchant_id",user.id).single();
  const {data:secret}=await sb.from("merchant_secrets").select("pay_api_key").eq("user_id",user.id).maybeSingle();
  if(!secret?.pay_api_key||!integration?.pay_wallet_id||!integration?.pay_merchant_id)return json({error:"Configure a PAY antes de pedir um saque."},503);
  const {data:orders}=await sb.from("orders").select("net").eq("merchant_id",user.id).eq("state","successful");
  const {data:payouts}=await sb.from("payouts").select("amount").eq("merchant_id",user.id).in("state",["pending_manual_approval","paid"]);
  const available=(orders||[]).reduce((s,o)=>s+Number(o.net),0)-(payouts||[]).reduce((s,p)=>s+Number(p.amount),0);
  if(amount>available)return json({error:"Saldo disponível insuficiente."},400);
  const id=crypto.randomUUID();const {data:payout,error}=await sb.from("payouts").insert({merchant_id:user.id,amount,state:"pending_manual_approval"}).select().single();if(error)return json({error:"Não foi possível registar o saque."},400);
  const response=await fetch("https://pay.co.mz/api/public/v1/payouts",{method:"POST",headers:{"Authorization":"Bearer "+secret.pay_api_key,"X-Merchant-Id":integration.pay_merchant_id,"X-Wallet-Id":integration.pay_wallet_id,"Content-Type":"application/json","Idempotency-Key":id},body:JSON.stringify({amount})});
  const result=await response.json().catch(()=>({}));if(!response.ok){await sb.from("payouts").delete().eq("id",payout.id);return json({error:result.error||"Falha ao pedir saque."},response.status);}
  await sb.from("payouts").update({pay_reference:result.reference,state:result.status||"pending_manual_approval"}).eq("id",payout.id);
  return json({payout_id:payout.id,state:"pending_manual_approval",reference:result.reference},202);
 }catch(_){return json({error:"Erro interno ao pedir saque."},500)}
});
