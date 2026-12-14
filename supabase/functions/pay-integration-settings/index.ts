import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { DEBITO_API } from "../_shared/providers.ts";
import { loadZumboCreds, zumboFetch } from "../_shared/zumbopay.ts";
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
   const {data,error}=await admin.from("merchant_integrations").select("*").eq("user_id",user.id).maybeSingle();
   if(error)throw error;
   return json({pay_merchant_id_configured:!!data?.pay_merchant_id,pay_merchant_id:data?.pay_merchant_id??"",pay_wallet_id_configured:!!data?.pay_wallet_id,pay_wallet_id:data?.pay_wallet_id??"",pushcut_enabled:!!data?.pushcut_enabled,debito_merchant_id:data?.debito_merchant_id??"",debito_wallet_code:data?.debito_wallet_code??"",debito_wallets:data?.debito_wallets??{},zumbo_merchant_id:data?.zumbo_merchant_id??"",zumbo_wallets:data?.zumbo_wallets??{}});
  }
  const body=await req.json();
  if(body.action==="test"&&body.provider==="zumbo"){
   const creds=await loadZumboCreds(admin,user.id);
   if(!creds)return json({error:"Configure primeiro as credenciais da ZumboPay."},400);
   const r=await zumboFetch(creds,"/merchant/validate").catch(()=>null);
   const d=r?.body?.data;
   return json({connected:!!r?.ok,status:r?.status??0,error:r&&!r.ok?(r.errorCode||undefined):"unreachable",ready:!!d?.ready,missing:Array.isArray(d?.missing)?d.missing:[],environment:d?.merchant?.environment??null}); // always 200 so the UI can show the status
  }
  if(body.action==="zumbo-import-wallets"){
   const creds=await loadZumboCreds(admin,user.id);
   if(!creds)return json({error:"Configure primeiro as credenciais da ZumboPay."},400);
   const r=await zumboFetch(creds,"/wallets").catch(()=>null);
   if(!r?.ok)return json({error:r?.errorCode==="insufficient_scope"?"A API key não tem o scope wallets:read.":"Não foi possível obter as carteiras da ZumboPay (HTTP "+(r?.status??"erro")+")."},400);
   const picked:Record<string,string>={};
   for(const w of Array.isArray(r.body?.data)?r.body.data:[]){
    const m=String(w?.method||"").toLowerCase(),method=m==="visa"||m==="visa_mastercard"?"card":m;
    if(w?.is_active===false||String(w?.currency||"MZN")!=="MZN"||!["mpesa","emola","mkesh","card"].includes(method)||picked[method]||!w?.id)continue;
    picked[method]=String(w.id);
   }
   if(!Object.keys(picked).length)return json({error:"Nenhuma carteira MZN activa encontrada na ZumboPay."},404);
   // Only fill methods that are not configured yet, so manual choices are never overwritten.
   const merged:Record<string,string>={...picked,...creds.wallets};
   const {error:importError}=await admin.from("merchant_integrations").upsert({user_id:user.id,merchant_id:user.id,zumbo_wallets:merged},{onConflict:"user_id"});
   if(importError)throw importError;
   return json({saved:true,wallets:merged,imported:Object.keys(picked).filter(k=>!creds.wallets[k])});
  }
  if(body.action==="test"&&body.provider==="debito"){
   const [{data:integration,error:iError},{data:secret,error:sError}]=await Promise.all([
    admin.from("merchant_integrations").select("*").eq("user_id",user.id).maybeSingle(),
    admin.from("merchant_secrets").select("*").eq("user_id",user.id).maybeSingle()
   ]);
   if(iError)throw iError;if(sError)throw sError;
   const codes=[...new Set([integration?.debito_wallet_code,...Object.values(integration?.debito_wallets||{})].filter(Boolean).map(String))];
   if(!codes.length||!secret?.debito_api_key)return json({error:"Configure primeiro as credenciais da Débito Pay."},400);
   // Test every configured wallet (one per method) with the same API key.
   const results=await Promise.all(codes.map(async code=>{const r=await fetch(DEBITO_API+"/wallet-balance?wallet_code="+encodeURIComponent(code),{headers:{Authorization:"Bearer "+secret.debito_api_key,Accept:"application/json"}});return {wallet_code:code,ok:r.ok,status:r.status};}));
   return json({connected:results.every(r=>r.ok),status:results.find(r=>!r.ok)?.status??200,wallets:results}); // always 200 so the UI can show the status
  }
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
  if(body.debito_merchant_id!==undefined&&!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(body.debito_merchant_id)))return json({error:"O Merchant ID da Débito Pay deve ser um UUID."},400);
  if(body.debito_wallet_code!==undefined&&!/^\d{5}$/.test(String(body.debito_wallet_code)))return json({error:"O wallet code da Débito Pay tem 5 dígitos."},400);
  if(body.zumbo_merchant_id!==undefined&&!/^MCH_[A-Za-z0-9]{6,32}$/.test(String(body.zumbo_merchant_id).trim()))return json({error:"O Merchant ID da ZumboPay tem o formato MCH_XXXXXXXXXX."},400);
  for(const key of ["pay_merchant_id","pay_wallet_id","pushcut_enabled","debito_merchant_id","debito_wallet_code","zumbo_merchant_id"]){
   if(Object.prototype.hasOwnProperty.call(body,key))row[key]=body[key];
  }
  if(body.debito_wallets!==undefined){
   const input=body.debito_wallets;
   if(typeof input!=="object"||input===null||Array.isArray(input))return json({error:"Carteiras inválidas."},400);
   const {data:current}=await admin.from("merchant_integrations").select("*").eq("user_id",user.id).maybeSingle();
   const merged:Record<string,string>={...(current?.debito_wallets||{})};
   for(const [method,value] of Object.entries(input as Record<string,unknown>)){
    if(!["mpesa","emola","mkesh","card","payfast"].includes(method))return json({error:"Método de carteira inválido."},400);
    const code=String(value??"").trim();
    if(code==="")delete merged[method];
    else if(!/^\d{5}$/.test(code))return json({error:"Cada wallet code da Débito Pay tem 5 dígitos."},400);
    else merged[method]=code;
   }
   row.debito_wallets=merged;
  }
  if(body.zumbo_wallets!==undefined){
   const input=body.zumbo_wallets;
   if(typeof input!=="object"||input===null||Array.isArray(input))return json({error:"Carteiras inválidas."},400);
   const {data:current}=await admin.from("merchant_integrations").select("*").eq("user_id",user.id).maybeSingle();
   const merged:Record<string,string>={...(current?.zumbo_wallets||{})};
   const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
   for(const [method,value] of Object.entries(input as Record<string,unknown>)){
    if(!["mpesa","emola","mkesh","card"].includes(method))return json({error:"Método de carteira inválido."},400);
    const id=String(value??"").trim();
    if(id==="")delete merged[method];
    // STK push (/charges) needs the wallet UUID; the hosted checkout (/payments) also accepts the 6-digit wallet code.
    else if(!(uuid.test(id)||((method==="mkesh"||method==="card")&&/^\d{6}$/.test(id))))return json({error:"Wallet ID inválido para "+method+" (use o UUID da carteira)."},400);
    else merged[method]=id;
   }
   row.zumbo_wallets=merged;
  }
  if(Object.keys(row).length===2)return json({error:"Não foram enviados dados de integração."},400);
  const {error}=await admin.from("merchant_integrations").upsert(row,{onConflict:"user_id"});
  if(error)throw error;
  return json({saved:true});
 }catch(error){console.error("pay-integration-settings",error);return json({error:"Não foi possível guardar as definições."},500);}
});