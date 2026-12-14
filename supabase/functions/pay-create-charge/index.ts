import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { DEBITO_API, PAY_API, resolveProvider, type Provider } from "../_shared/providers.ts";
import { markOrderSuccessful } from "../_shared/order-paid.ts";
import { loadZumboCreds, zumboEstimate, zumboFetch, zumboMpesaEnabled } from "../_shared/zumbopay.ts";

const cors = {"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization,x-client-info,apikey,content-type","Access-Control-Allow-Methods":"POST,OPTIONS"};
const json = (body: unknown, status=200) => new Response(JSON.stringify(body), {status,headers:{...cors,"Content-Type":"application/json"}});
const db = () => createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {auth:{persistSession:false}});
type Rule={currency:string;min:number;phone?:RegExp};
const rulesByProvider: Record<Provider,Record<string,Rule>> = {
  pay:{
    mpesa:{currency:"MZN",min:10,phone:/^2588[45]\d{7}$/},
    emola:{currency:"MZN",min:5,phone:/^2588[678]\d{7}$/},
    mkesh:{currency:"MZN",min:10,phone:/^2588[23]\d{7}$/},
    card:{currency:"MZN",min:50},
    payfast:{currency:"ZAR",min:27,phone:/^27\d{9}$/}
  },
  // Minimums from the Débito Pay documentation (PayFast: 5 ZAR).
  debito:{
    mpesa:{currency:"MZN",min:10,phone:/^2588[45]\d{7}$/},
    emola:{currency:"MZN",min:5,phone:/^2588[678]\d{7}$/},
    mkesh:{currency:"MZN",min:10,phone:/^2588[23]\d{7}$/},
    card:{currency:"MZN",min:50},
    payfast:{currency:"ZAR",min:5,phone:/^27\d{9}$/}
  },
  // ZumboPay (MZN only). M-Pesa/e-Mola use STK push (/charges); mKesh and card use the hosted checkout (/payments).
  zumbo:{
    mpesa:{currency:"MZN",min:10,phone:/^2588[45]\d{7}$/},
    emola:{currency:"MZN",min:1,phone:/^2588[67]\d{7}$/},
    mkesh:{currency:"MZN",min:10,phone:/^2588[23]\d{7}$/},
    card:{currency:"MZN",min:50}
  }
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
    const admin=db();
    const {data:product,error:productError}=await admin.from("products").select("id,user_id,merchant_id,name,price,currency,is_active,mzn_provider").eq("slug",slug).eq("is_active",true).maybeSingle();
    if(productError || !product) return json({error:"Produto indisponível."},404);
    const provider=resolveProvider(product.mzn_provider);
    const rule=rulesByProvider[provider][method];
    if(!rule) return json({error:"Método de pagamento inválido."},400);
    if(provider==="zumbo" && method==="mpesa" && !zumboMpesaEnabled()) return json({error:"O M-Pesa está temporariamente indisponível. Escolha outro método de pagamento."},400);
    if(rule.phone && !rule.phone.test(phone)) return json({error:"Número de telefone inválido para o método seleccionado."},400);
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
      bumps:validBumps||[],customer_name:name,customer_email:email,customer_contact:phone||null,
      ...(provider!=="pay"?{provider}:{})
    });
    if(orderError) throw orderError;
    if(eventSourceUrl){try{await admin.from("orders").update({event_source_url:eventSourceUrl}).eq("id",orderId);}catch{/* optional tracking metadata must not block payment */}}

    if(provider==="debito"){
      const [{data:dIntegration,error:dIntegrationError},{data:dSecret,error:dSecretError}]=await Promise.all([
        admin.from("merchant_integrations").select("*").eq("user_id",ownerId).maybeSingle(),
        admin.from("merchant_secrets").select("debito_api_key").eq("user_id",ownerId).maybeSingle()
      ]);
      if(dIntegrationError) throw dIntegrationError;
      if(dSecretError) throw dSecretError;
      // Each Débito Pay wallet belongs to one method (M-Pesa, e-Mola, ...): use the wallet of this
      // method, falling back to the default wallet when the merchant only has one.
      const walletCode=String((dIntegration?.debito_wallets||{})[method]||dIntegration?.debito_wallet_code||"");
      if(!dIntegration?.debito_merchant_id || !walletCode || !dSecret?.debito_api_key) {
        await admin.from("orders").update({state:"failed"}).eq("id",orderId);
        return json({error:"O comerciante ainda não configurou a Débito Pay para este método de pagamento."},503);
      }
      // Cards and PayFast use the hosted checkout, which sends the buyer back to return_url.
      let returnUrl:string|undefined;
      if(eventSourceUrl){const u=new URL(eventSourceUrl);u.searchParams.set("order_id",orderId);returnUrl=u.toString();}
      if((method==="card"||method==="payfast") && !returnUrl){
        await admin.from("orders").update({state:"failed"}).eq("id",orderId);
        console.error("pay-create-charge: return_url unavailable (set APP_BASE_URL)");
        return json({error:"Erro interno ao iniciar pagamento."},500);
      }
      const clientIp=(req.headers.get("cf-connecting-ip")||req.headers.get("x-forwarded-for")||"").split(",")[0].trim();
      const dHeaders:Record<string,string>={
        "Authorization":"Bearer "+dSecret.debito_api_key,
        "Content-Type":"application/json",
        "Accept":"application/json",
        "X-Idempotency-Key":orderId
      };
      // Real buyer data for Débito Pay's anti-fraud (this call comes from our server, not the buyer).
      if(clientIp) dHeaders["X-Customer-IP"]=clientIp;
      const ua=req.headers.get("user-agent"); if(ua) dHeaders["X-Customer-User-Agent"]=ua;
      if(eventSourceUrl) dHeaders["X-Customer-Origin"]=eventSourceUrl;
      const dBody:Record<string,unknown>={
        action:"process",payment_method:method==="card"?"visa_mastercard":method,
        merchant_id:dIntegration.debito_merchant_id,wallet_code:walletCode,
        amount,currency:rule.currency,source:"gateway",source_id:orderId,
        customer_name:name,customer_email:email
      };
      if(phone){dBody.phone=method==="payfast"?"+"+phone:phone;dBody.customer_phone=method==="payfast"?"+"+phone:phone;}
      if(returnUrl&&(method==="card"||method==="payfast")) dBody.return_url=returnUrl;
      const dResponse=await fetch(DEBITO_API+"/payment-orchestrator",{method:"POST",headers:dHeaders,body:JSON.stringify(dBody)});
      const dResult=await dResponse.json().catch(()=>({}));
      const dStatus=String(dResult.status||"").toLowerCase();
      if(!dResponse.ok || dResult.success===false || !dResult.payment_id || dStatus==="failed" || dStatus==="expired") {
        console.error("pay-create-charge debito",dResponse.status,dResult.error||dResult.message||dStatus);
        await admin.from("orders").update({state:"failed"}).eq("id",orderId);
        // Credential/wallet problems are the merchant's, not the buyer's.
        if([401,403,404].includes(dResponse.status)) return json({error:"O comerciante ainda não configurou correctamente a Débito Pay."},503);
        return json({error:"Falha ao iniciar pagamento."},dResponse.status>=500?502:400);
      }
      const paymentId=String(dResult.payment_id);
      const {error:dUpdateError}=await admin.from("orders").update({reference:paymentId,fee:0,net:amount,checkout_url:dResult.checkout_url??null,state:"pending"}).eq("id",orderId);
      if(dUpdateError) throw dUpdateError;
      // M-Pesa answers synchronously: settle right away through the shared helper.
      if(dStatus==="success"){
        await markOrderSuccessful(admin,orderId);
        return json({order_id:orderId,reference:paymentId,fee:0,net:amount,checkout_url:null,state:"successful"},200);
      }
      return json({order_id:orderId,reference:paymentId,fee:0,net:amount,checkout_url:dResult.checkout_url??null,state:"pending"},202);
    }

    if(provider==="zumbo"){
      const failOrder=()=>admin.from("orders").update({state:"failed"}).eq("id",orderId);
      const creds=await loadZumboCreds(admin,ownerId);
      const walletId=String(creds?.wallets?.[method]||"");
      if(!creds || !walletId){
        await failOrder();
        return json({error:"O comerciante ainda não configurou a ZumboPay para este método de pagamento."},503);
      }
      const stk=method==="mpesa" || method==="emola";
      let result;
      try{
        result=stk
          ? await zumboFetch(creds,"/charges",{method:"POST",idempotencyKey:orderId,body:{wallet_id:walletId,amount,msisdn:phone,customer_name:name,source_id:orderId}})
          : await zumboFetch(creds,"/payments",{method:"POST",idempotencyKey:orderId,body:{title:String(product.name).slice(0,80),amount,currency:"MZN",channels:[method],wallet_id:walletId,description:"Pedido "+orderId,max_uses:1,expires_at:new Date(Date.now()+24*3600*1000).toISOString()}});
      }catch(networkError){
        console.error("pay-create-charge zumbo network",networkError);
        await failOrder();
        return json({error:"A ZumboPay demorou a responder. Tente novamente."},504);
      }
      if(!result.ok){
        console.error("pay-create-charge zumbo",result.status,result.errorCode,result.errorMessage);
        await failOrder();
        if(result.status===402) return json({error:"O pagamento foi recusado. Verifique o número e o saldo e tente novamente."},400);
        if([401,403,404].includes(result.status) || result.errorCode==="missing_wallet_id") return json({error:"O comerciante ainda não configurou correctamente a ZumboPay."},503);
        if(result.status===429) return json({error:"Demasiados pedidos em simultâneo. Tente novamente dentro de instantes."},429);
        return json({error:"Falha ao iniciar pagamento."},result.status>=500?502:400);
      }
      const d=result.body?.data||{};
      const remoteStatus=String(d.status||"").toLowerCase();
      if(["failed","declined","cancelled","expired"].includes(remoteStatus)){
        await failOrder();
        return json({error:"O pagamento foi recusado. Verifique o número e o saldo e tente novamente."},400);
      }
      const reference=String(d.reference||d.payment_id||"").trim()||null;
      const checkoutUrl=typeof d.checkout_url==="string" && d.checkout_url ? d.checkout_url : null;
      if(!stk && !checkoutUrl){
        console.error("pay-create-charge zumbo: checkout_url missing");
        await failOrder();
        return json({error:"Falha ao iniciar pagamento."},502);
      }
      // Estimate until the webhook (payment.succeeded) reports the real fee/net.
      const est=zumboEstimate(method,amount);
      const {error:zUpdateError}=await admin.from("orders").update({reference,fee:est.fee,net:est.net,checkout_url:checkoutUrl,state:"pending"}).eq("id",orderId);
      if(zUpdateError) throw zUpdateError;
      // M-Pesa can answer synchronously ("success"): settle right away. Otherwise the webhook settles it.
      if(stk && remoteStatus==="success"){
        await markOrderSuccessful(admin,orderId);
        return json({order_id:orderId,reference:reference||orderId,fee:est.fee,net:est.net,checkout_url:null,state:"successful"},200);
      }
      return json({order_id:orderId,reference:reference||orderId,fee:est.fee,net:est.net,checkout_url:checkoutUrl,state:"pending"},202);
    }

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
    const response=await fetch(PAY_API+"/charges",{method:"POST",headers,body:JSON.stringify(chargeBody)});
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