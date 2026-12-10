import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization,x-client-info,apikey,content-type","Access-Control-Allow-Methods":"GET,OPTIONS"};
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{...cors,"Content-Type":"application/json"}});
const admin=()=>createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,{auth:{persistSession:false}});
Deno.serve(async req=>{
 if(req.method==="OPTIONS")return new Response("ok",{headers:cors});
 if(req.method!=="GET")return json({error:"Método não permitido."},405);
 try{
  const id=new URL(req.url).searchParams.get("order_id");
  if(!id)return json({error:"order_id obrigatório."},400);
  const sb=admin();
  // The order UUID is a high-entropy checkout capability. Only payment state is exposed.
  const {data:order,error}=await sb.from("orders").select("id,reference,state,merchant_id").eq("id",id).maybeSingle();
  if(error)throw error;
  if(!order)return json({error:"Encomenda não encontrada."},404);
  if(!order.reference)return json({state:order.state});
  const [{data:integration},{data:secret}]=await Promise.all([
   sb.from("merchant_integrations").select("pay_merchant_id,pay_wallet_id").eq("merchant_id",order.merchant_id).maybeSingle(),
   sb.from("merchant_secrets").select("pay_api_key").eq("user_id",order.merchant_id).maybeSingle()
  ]);
  if(!integration?.pay_merchant_id||!secret?.pay_api_key)return json({state:order.state});
  const response=await fetch("https://pay.co.mz/api/public/v1/charges?reference="+encodeURIComponent(order.reference),{headers:{
   Authorization:"Bearer "+secret.pay_api_key,"X-Merchant-Id":integration.pay_merchant_id,"X-Wallet-Id":integration.pay_wallet_id
  }});
  if(!response.ok)return json({state:order.state});
  const result=await response.json().catch(()=>({}));
  const providerState=String(result.status||order.state).toLowerCase();
  const normalized=["paid","successful","succeeded","completed"].includes(providerState)?"successful":
   ["failed","cancelled","expired","reversed"].includes(providerState)?"failed":providerState;
  if(normalized!==order.state)await sb.from("orders").update({state:normalized,paid_at:normalized==="successful"?new Date().toISOString():null}).eq("id",order.id);
  return json({state:normalized});
 }catch(error){console.error("pay-get-charge",error);return json({error:"Erro ao consultar pagamento."},500);}
});