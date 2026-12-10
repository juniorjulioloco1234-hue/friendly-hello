import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = {"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization,x-client-info,apikey,content-type","Access-Control-Allow-Methods":"POST,OPTIONS"};
const json = (body: unknown, status=200) => new Response(JSON.stringify(body), {status,headers:{...cors,"Content-Type":"application/json"}});
const db = () => createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {auth:{persistSession:false}});
const rules: Record<string,{currency:string;min:number;phone?:RegExp}> = {
  mpesa:{currency:"MZN",min:10,phone:/^2588[45]\d{7}$/},
  emola:{currency:"MZN",min:5,phone:/^2588[678]\d{7}$/},
  mkesh:{currency:"MZN",min:10,phone:/^2588[23]\d{7}$/},
  card:{currency:"MZN",min:50},
  payfast:{currency:"ZAR",min:27,phone:/^27\d{9}$/}
};

Deno.serve(async req => {
  if(req.method==="OPTIONS") return new Response("ok",{headers:cors});
  if(req.method!=="POST") return json({error:"Método não permitido."},405);
  try {
    const body=await req.json();
    const slug=String(body.slug ?? body.product_slug ?? "").trim();
    const name=String(body.nome ?? body.customer_name ?? "").trim();
    const email=String(body.email ?? body.customer_email ?? "").trim().toLowerCase();
    const phone=String(body.telefone ?? body.customer_contact ?? "").replace(/[\s()+-]/g,"");
    const method=String(body.metodo ?? body.method ?? "").toLowerCase();
    const chosen=Array.isArray(body.bumps_escolhidos ?? body.bumps) ? (body.bumps_escolhidos ?? body.bumps) : [];
    if(!slug || name.length<2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({error:"Introduza produto, nome e email válidos."},400);
    const rule=rules[method];
    if(!rule) return json({error:"Método de pagamento inválido."},400);
    if(rule.phone && !rule.phone.test(phone)) return json({error:"Número de telefone inválido para o método seleccionado."},400);

    const admin=db();
    const {data:product,error:productError}=await admin.from("products").select("id,user_id,merchant_id,name,price,currency,is_active").eq("slug",slug).eq("is_active",true).maybeSingle();
    if(productError || !product) return json({error:"Produto indisponível."},404);
    if(product.currency!==rule.currency) return json({error:"Método de pagamento incompatível com a moeda do produto."},400);

    const requestedIds=[...new Set(chosen.filter((x:unknown)=>typeof x==="string"))];
    const {data:validBumps,error:bumpError}=requestedIds.length
      ? await admin.from("order_bumps").select("id,name,price").eq("product_id",product.id).in("id",requestedIds)
      : {data:[],error:null};
    if(bumpError) throw bumpError;
    if((validBumps?.length ?? 0)!==requestedIds.length) return json({error:"Um ou mais order bumps já não estão disponíveis."},400);
    const amount=Number((Number(product.price)+(validBumps||[]).reduce((sum,b)=>sum+Number(b.price),0)).toFixed(2));
    if(!Number.isFinite(amount) || amount<rule.min || amount>10000000) return json({error:"O valor total não atinge o mínimo exigido pelo método."},400);

    const ownerId=product.user_id || product.merchant_id;
    const {data:customer,error:customerError}=await admin.from("customers").upsert({
      user_id:ownerId,merchant_id:ownerId,name,email,phone:phone||null
    },{onConflict:"merchant_id,email"}).select("id").single();
    if(customerError) throw customerError;

    const orderId=crypto.randomUUID();
    const fee=0;
    const net=amount;
    let eventSourceUrl:string|null=null;
    try{const origin=req.headers.get("origin")||Deno.env.get("APP_BASE_URL")||"";if(origin)eventSourceUrl=new URL("/pay/"+slug,origin).toString();}catch{/* tracking metadata must never block payment creation */}
    const {error:orderError}=await admin.from("orders").insert({
      id:orderId,user_id:ownerId,merchant_id:ownerId,product_id:product.id,customer_id:customer.id,
      idempotency_key:orderId,method,currency:rule.currency,amount,fee,net,state:"pending",
      bumps:validBumps||[],customer_name:name,customer_email:email,customer_contact:phone||null
    });
    if(orderError) throw orderError;
    if(eventSourceUrl){try{await admin.from("orders").update({event_source_url:eventSourceUrl}).eq("id",orderId);}catch{/* optional tracking metadata must not block payment */}}

    const [{data:integration,error:integrationError},{data:secret,error:secretError}]=await Promise.all([
      admin.from("merchant_integrations").select("pay_merchant_id,pay_wallet_id").eq("user_id",ownerId).maybeSingle(),
      admin.from("merchant_secrets").select("pay_api_key").eq("user_id",ownerId).maybeSingle()
    ]);
    if(integrationError) throw integrationError;
    if(secretError) throw secretError;
    if(!integration?.pay_merchant_id || !integration?.pay_wallet_id || !secret?.pay_api_key) {
      await admin.from("orders").update({state:"failed"}).eq("id",orderId);
      return json({error:"O comerciante ainda não configurou as credenciais da PAY."},503);
    }

    const headers:Record<string,string>={
      "Authorization":"Bearer "+secret.pay_api_key,
      "X-Merchant-Id":integration.pay_merchant_id,
      "X-Wallet-Id":integration.pay_wallet_id,
      "Idempotency-Key":orderId,
      "Content-Type":"application/json"
    };
    const chargeBody:Record<string,unknown>={method,amount,customer_name:name,customer_email:email};
    if(phone) chargeBody.customer_contact=phone;
    const response=await fetch("https://pay.co.mz/api/public/v1/charges",{method:"POST",headers,body:JSON.stringify(chargeBody)});
    const result=await response.json().catch(()=>({}));
    if(!response.ok) {
      await admin.from("orders").update({state:"failed"}).eq("id",orderId);
      return json({error:result.error || result.message || "Falha ao iniciar pagamento."},response.status);
    }
    const savedFee=Number(result.fee ?? fee);
    const savedNet=Number(result.net ?? (amount-savedFee));
    const {error:updateError}=await admin.from("orders").update({
      reference:result.reference ?? null,fee:savedFee,net:savedNet,
      checkout_url:result.checkout_url ?? null,state:"pending"
    }).eq("id",orderId);
    if(updateError) throw updateError;
    return json({order_id:orderId,reference:result.reference,fee:savedFee,net:savedNet,checkout_url:result.checkout_url??null,state:"pending"},202);
  } catch(error) {
    console.error("pay-create-charge",error);
    return json({error:"Erro interno ao iniciar pagamento."},500);
  }
});