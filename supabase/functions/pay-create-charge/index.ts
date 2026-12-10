import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization,x-client-info,apikey,content-type","Access-Control-Allow-Methods":"POST,OPTIONS"};
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{...cors,"Content-Type":"application/json"}});
const sb=()=>createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const rules:Record<string,{currency:string;min:number;prefix?:RegExp;contact:boolean}>={mpesa:{currency:"MZN",min:10,prefix:/^2588[45]\d{7}$/,contact:true},emola:{currency:"MZN",min:5,prefix:/^2588[678]\d{7}$/,contact:true},mkesh:{currency:"MZN",min:10,prefix:/^2588[23]\d{7}$/,contact:true},card:{currency:"MZN",min:50,contact:false},payfast:{currency:"ZAR",min:5,prefix:/^27\d{9}$/,contact:true}};
Deno.serve(async req=>{
 if(req.method==="OPTIONS")return new Response("ok",{headers:cors});
 if(req.method!=="POST")return json({error:"method_not_allowed"},405);
 try{
  const db=sb();const body=await req.json();const {product_slug,method,customer_name,customer_email,customer_contact,bumps=[]}=body;
  if(typeof product_slug!=="string"||!customer_name||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customer_email||""))return json({error:"Preencha nome, email e produto."},400);
  const {data:product}=await db.from("products").select("*").eq("slug",product_slug).eq("is_active",true).single();
  if(!product)return json({error:"Produto indisponível."},404);
  const rule=rules[method];if(!rule||rule.currency!==product.currency)return json({error:"Método de pagamento inválido para esta moeda."},400);
  if(rule.contact&&(!customer_contact||!rule.prefix!.test(customer_contact)))return json({error:"Número de telefone inválido para o método seleccionado."},400);
  const {data:integration}=await db.from("merchant_integrations").select("pay_merchant_id,pay_wallet_id,pay_api_key").eq("merchant_id",product.merchant_id).single();
  if(!integration?.pay_api_key||!integration.pay_merchant_id)return json({error:"O comerciante ainda não configurou a PAY."},503);
  const ids=Array.isArray(bumps)?bumps.filter((x:unknown)=>typeof x==="string"):[];
  const {data:validBumps}=await db.from("order_bumps").select("id,name,price").eq("product_id",product.id).in("id",ids);
  const bumpTotal=(validBumps||[]).reduce((n,b)=>n+Number(b.price),0),amount=Number((Number(product.price)+bumpTotal).toFixed(2));
  if(amount<rule.min||amount>10000000||!Number.isFinite(amount))return json({error:"Valor fora dos limites permitidos."},400);
  const id=crypto.randomUUID(),fee=Number((amount*.1).toFixed(2)),net=Number((amount-fee).toFixed(2));
  const returnUrl=body.return_url;
  if((method==="card"||method==="payfast")&&(!returnUrl||!/^https:\/\//.test(returnUrl)))return json({error:"O URL de retorno deve usar HTTPS."},400);
  const {error:insertError}=await db.from("orders").insert({id,merchant_id:product.merchant_id,product_id:product.id,idempotency_key:id,method,currency:rule.currency,amount,fee,net,state:"pending",bumps:validBumps||[],customer_name,customer_email,customer_contact});
  if(insertError)return json({error:"Não foi possível criar a encomenda."},400);
  const headers:Record<string,string>={"Authorization":"Bearer "+integration.pay_api_key,"X-Merchant-Id":integration.pay_merchant_id,"Content-Type":"application/json","Idempotency-Key":id};
  if(integration.pay_wallet_id)headers["X-Wallet-Id"]=integration.pay_wallet_id;
  const response=await fetch("https://pay.co.mz/api/public/v1/charges",{method:"POST",headers,body:JSON.stringify({method,amount,customer_name,customer_contact,customer_email,...(returnUrl?{return_url:returnUrl}:{})})});
  const result=await response.json().catch(()=>({}));
  if(!response.ok){await db.from("orders").update({state:"failed"}).eq("id",id);return json({error:result.error||"Falha ao iniciar pagamento."},response.status);}
  await db.from("orders").update({reference:result.reference,checkout_url:result.checkout_url,state:response.status===201?"successful":"pending"}).eq("id",id);
  return json({order_id:id,reference:result.reference,checkout_url:result.checkout_url,state:response.status===201?"successful":"pending",fee:result.fee??fee,net:result.net??net},response.status===201?201:202);
 }catch(_){return json({error:"Erro interno ao iniciar pagamento."},500)}
});