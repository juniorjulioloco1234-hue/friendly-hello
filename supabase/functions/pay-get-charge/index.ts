import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { fetchRemoteState, PENDING_STATES } from "../_shared/providers.ts";
import { markOrderSuccessful } from "../_shared/order-paid.ts";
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
  const {data:order,error}=await sb.from("orders").select("*").eq("id",id).maybeSingle();
  if(error)throw error;
  if(!order)return json({error:"Encomenda não encontrada."},404);
  if(!order.reference||!PENDING_STATES.includes(order.state))return json({state:order.state});
  // Ask the gateway that created this order (PAY or Débito Pay) and settle it through the shared helper.
  const remote=await fetchRemoteState(sb,order);
  if(remote==="successful"){await markOrderSuccessful(sb,order.id);return json({state:"successful"});}
  if(remote==="failed"){await sb.from("orders").update({state:"failed",paid_at:null}).eq("id",order.id).in("state",PENDING_STATES);return json({state:"failed"});}
  return json({state:order.state});
 }catch(error){console.error("pay-get-charge",error);return json({error:"Erro ao consultar pagamento."},500);}
});