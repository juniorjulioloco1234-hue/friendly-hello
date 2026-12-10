import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization,x-client-info,apikey,content-type","Access-Control-Allow-Methods":"GET,POST,OPTIONS"};
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{...cors,"Content-Type":"application/json"}});
Deno.serve(async req=>{
 if(req.method==="OPTIONS")return new Response("ok",{headers:cors});
 if(req.method!=="GET"&&req.method!=="POST")return json({error:"Método não permitido."},405);
 try{
  const url=Deno.env.get("SUPABASE_URL")!,anon=Deno.env.get("SUPABASE_ANON_KEY")!,service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const token=req.headers.get("Authorization")?.replace(/^Bearer\s+/i,"");
  if(!token)return json({error:"Sessão necessária."},401);
  const auth=createClient(url,anon,{global:{headers:{Authorization:"Bearer "+token}},auth:{persistSession:false}});
  const {data:{user},error:authError}=await auth.auth.getUser(token);
  if(authError||!user)return json({error:"Sessão inválida."},401);
  const admin=createClient(url,service,{auth:{persistSession:false}});
  if(req.method==="GET"){
   const {data,error}=await admin.from("merchant_integrations").select("pay_merchant_id,pay_wallet_id,pushcut_enabled").eq("user_id",user.id).maybeSingle();
   if(error)throw error;
   return json({pay_merchant_id_configured:!!data?.pay_merchant_id,pay_merchant_id:data?.pay_merchant_id??"",pay_wallet_id_configured:!!data?.pay_wallet_id,pay_wallet_id:data?.pay_wallet_id??"",pushcut_enabled:!!data?.pushcut_enabled});
  }
  const body=await req.json();
  if(body.action==="test"){
   const [{data:integration,error:iError},{data:secret,error:sError}]=await Promise.all([
    admin.from("merchant_integrations").select("pay_merchant_id,pay_wallet_id").eq("user_id",user.id).maybeSingle(),
    admin.from("merchant_secrets").select("pay_api_key").eq("user_id",user.id).maybeSingle()
   ]);
   if(iError)throw iError;if(sError)throw sError;
   if(!integration?.pay_merchant_id||!integration?.pay_wallet_id||!secret?.pay_api_key)return json({error:"Configure primeiro as credenciais PAY."},400);
   const response=await fetch("https://pay.co.mz/api/public/v1/charges?limit=1",{headers:{Authorization:"Bearer "+secret.pay_api_key,"X-Merchant-Id":integration.pay_merchant_id,"X-Wallet-Id":integration.pay_wallet_id}});
   return json({connected:response.ok,status:response.status},response.ok?200:502);
  }
  const row:Record<string,unknown>={user_id:user.id,merchant_id:user.id};
  for(const key of ["pay_merchant_id","pay_wallet_id","pushcut_enabled"]){
   if(Object.prototype.hasOwnProperty.call(body,key))row[key]=body[key];
  }
  if(Object.keys(row).length===2)return json({error:"Não foram enviados dados de integração."},400);
  const {error}=await admin.from("merchant_integrations").upsert(row,{onConflict:"user_id"});
  if(error)throw error;
  return json({saved:true});
 }catch(error){console.error("pay-integration-settings",error);return json({error:"Não foi possível guardar as definições."},500);}
});