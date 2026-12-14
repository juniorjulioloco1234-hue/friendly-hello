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
  const {data:{user},error}=await auth.auth.getUser(token);
  if(error||!user)return json({error:"Sessão inválida."},401);
  const admin=createClient(url,service,{auth:{persistSession:false}});
  if(req.method==="GET"){
    const {data,error:lookupError}=await admin.from("merchant_secrets").select("*").eq("user_id",user.id).maybeSingle();
    if(lookupError)throw lookupError;
    return json({pay_api_key_configured:!!data?.pay_api_key,pay_webhook_secret_configured:!!data?.pay_webhook_secret,pushcut_url_configured:!!data?.pushcut_url,meta_access_token_configured:!!data?.meta_access_token,debito_api_key_configured:!!data?.debito_api_key,debito_webhook_secret_configured:!!data?.debito_webhook_secret,zumbo_api_key_configured:!!data?.zumbo_api_key,zumbo_webhook_secret_configured:!!data?.zumbo_webhook_secret});
  }
  const body=await req.json();
  const row:Record<string,unknown>={user_id:user.id};
  for(const key of ["pay_api_key","pay_webhook_secret","pushcut_url","meta_access_token","debito_api_key","debito_webhook_secret","zumbo_api_key","zumbo_webhook_secret"]){
    if(Object.prototype.hasOwnProperty.call(body,key)){
      const value=body[key];
      if(typeof value!=="string"||value.length>4096)return json({error:"Valor inválido."},400);
      if(key==="zumbo_api_key"&&value.trim()&&!/^zk_(live|test)_[A-Za-z0-9_-]+$/.test(value.trim()))return json({error:"A API key da ZumboPay deve começar por zk_live_ ou zk_test_."},400);
      if(value.trim())row[key]=value.trim();
    }
  }
  if(Object.keys(row).length===1)return json({error:"Não foram enviados segredos para guardar."},400);
  const {error:saveError}=await admin.from("merchant_secrets").upsert(row,{onConflict:"user_id"});
  if(saveError)throw saveError;
  return json({saved:true});
 }catch(error){console.error("save-integration-secrets",error);return json({error:"Não foi possível guardar as credenciais."},500);}
});