import { createFileRoute } from "@tanstack/react-router";
import { useEffect,useMemo,useState } from "react";
import { ShieldCheck,LoaderCircle,CheckCircle2,AlertCircle,Wallet,ShoppingCart,Lock,Clock3,Smartphone,Mail,UserRound,ChevronRight } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { methodLogos } from "@/lib/method-logos";

export const Route=createFileRoute("/pay/$slug")({
 head:()=>({meta:[
  {title:"Checkout seguro | Pay Now"},
  {name:"description",content:"Finalize a sua compra com segurança através do checkout Pay Now."},
  {property:"og:title",content:"Checkout seguro | Pay Now"},
  {property:"og:description",content:"Finalize a sua compra com segurança através do checkout Pay Now."}
 ]}),
 component:PublicCheckout
});
type Bump={id:string;name:string;price:number;description?:string|null;image_url?:string|null};
type Product={id:string;merchant_id:string;pixel_id?:string|null;user_id?:string;name:string;description:string|null;price:number;currency:string;image_url:string|null;banner_url:string|null;checkout_language:string;store_name?:string;merchant_name?:string;countdown_minutes:number|null;delivery_url:string|null;redirect_url:string|null;payment_methods?:string[];allowed_methods?:string[];allow_mkesh?:boolean;allow_card?:boolean;mzn_provider?:string|null;order_bumps?:Bump[]};
const metaEventKeys=new Set<string>();
// ZumboPay products: M-Pesa is hidden until ZumboPay confirms it is back (also set ZUMBO_MPESA_ENABLED on the Edge Functions).
const zumboMethods=()=>[...(import.meta.env["VITE_ZUMBO_MPESA"]==="true"?["mpesa"]:[]),"emola","mkesh","card"];
function getMetaFbq(pixelId:string){
 const w=window as any;
 if(!w.fbq){
  const n:any=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};
  if(!w._fbq)w._fbq=n;n.push=n;n.loaded=true;n.version="2.0";n.queue=[];w.fbq=n;
  const script=document.createElement("script");script.async=true;script.src="https://connect.facebook.net/en_US/fbevents.js";document.head.appendChild(script);
 }
 w.__payNowPixels=w.__payNowPixels||{};
 if(!w.__payNowPixels[pixelId]){w.fbq("init",pixelId);w.__payNowPixels[pixelId]=true;}
 return w.fbq;
}
const copy={
 pt:{secure:"Pagamento seguro por Pay Now",contact:"Informações de contacto",name:"Nome completo",email:"Email",phone:"Telefone",phoneMpesa:"Ex.: 841234567 (84 ou 85)",phoneEmola:"Ex.: 861234567 (86 ou 87)",phoneMkesh:"Ex.: 821234567 (82 ou 83)",method:"Pagamento",mpesa:"M-Pesa",emola:"e-Mola",mkesh:"mKesh",card:"Cartão",bumps:"Oferta especial",one:"Oferta única",summary:"Resumo da encomenda",subtotal:"Subtotal",total:"Total",pay:"FINALIZAR COMPRA",loading:"A processar...",confirm:"Confirme no seu telemóvel",check:"Verifique o seu telemóvel e aprove a solicitação de pagamento.",expired:"Oferta terminada",timer:"Corre, o tempo está a acabar!",notFound:"Produto não encontrado ou inactivo",invalidName:"Introduza o seu nome completo.",invalidEmail:"Introduza um email válido.",invalidPhone:"Introduza um número válido para o método seleccionado.",minCard:"O valor mínimo para cartão é 50 MZN.",error:"Não foi possível iniciar o pagamento.",terms:"Termos",refund:"Reembolso",privacy:"Privacidade",footer:"Pagamento seguro por Pay Now",secureTitle:"Pagamento seguro",success:"Pagamento confirmado!",thanks:"Obrigado pela sua compra."},
 en:{secure:"Secure payment by Pay Now",contact:"Contact information",name:"Full name",email:"Email",phone:"Phone",phoneMpesa:"e.g. 841234567 (84 or 85)",phoneEmola:"e.g. 861234567 (86 or 87)",phoneMkesh:"e.g. 821234567 (82 or 83)",method:"Payment method",mpesa:"M-Pesa",emola:"e-Mola",mkesh:"mKesh",card:"Card",bumps:"Special offer",one:"One-time offer",summary:"Order summary",subtotal:"Subtotal",total:"Total",pay:"COMPLETE PURCHASE",loading:"Processing...",confirm:"Confirm on your phone",check:"Check your phone and approve the payment request.",expired:"Offer ended",timer:"Hurry, time is running out!",notFound:"Product not found or inactive",invalidName:"Enter your full name.",invalidEmail:"Enter a valid email address.",invalidPhone:"Enter a valid number for the selected method.",minCard:"The minimum card amount is 50 MZN.",error:"Could not start the payment.",terms:"Terms",refund:"Refunds",privacy:"Privacy",footer:"Secure payment by Pay Now",secureTitle:"Secure payment",success:"Payment confirmed!",thanks:"Thank you for your purchase."},
 es:{secure:"Pago seguro por Pay Now",contact:"Información de contacto",name:"Nombre completo",email:"Correo electrónico",phone:"Teléfono",phoneMpesa:"Ej.: 841234567 (84 o 85)",phoneEmola:"Ej.: 861234567 (86 o 87)",phoneMkesh:"Ej.: 821234567 (82 o 83)",method:"Método de pago",mpesa:"M-Pesa",emola:"e-Mola",mkesh:"mKesh",card:"Tarjeta",bumps:"Oferta especial",one:"Oferta única",summary:"Resumen del pedido",subtotal:"Subtotal",total:"Total",pay:"FINALIZAR COMPRA",loading:"Procesando...",confirm:"Confirma en tu teléfono",check:"Revisa tu teléfono y aprueba la solicitud de pago.",expired:"Oferta terminada",timer:"¡Corre, el tiempo se está acabando!",notFound:"Producto no encontrado o inactivo",invalidName:"Introduce tu nombre completo.",invalidEmail:"Introduce un correo válido.",invalidPhone:"Introduce un número válido para el método seleccionado.",minCard:"El importe mínimo para tarjeta es 50 MZN.",error:"No se pudo iniciar el pago.",terms:"Términos",refund:"Reembolsos",privacy:"Privacidad",footer:"Pago seguro por Pay Now",secureTitle:"Pago seguro",success:"¡Pago confirmado!",thanks:"Gracias por tu compra."}
};
function PublicCheckout(){
 const {slug}=Route.useParams();
 const [product,setProduct]=useState<Product|null>(null),[bumps,setBumps]=useState<Bump[]>([]),[selected,setSelected]=useState<string[]>([]);
 const [name,setName]=useState(""),[email,setEmail]=useState(""),[phone,setPhone]=useState(""),[method,setMethod]=useState("mpesa");
 const [busy,setBusy]=useState(false),[error,setError]=useState(""),[loading,setLoading]=useState(true),[pending,setPending]=useState(false),[done,setDone]=useState(false),[remaining,setRemaining]=useState<number|null>(null);
 const [touched,setTouched]=useState({name:false,email:false,phone:false});
 const [pixelConfig,setPixelConfig]=useState<any>(null),[paidOrderId,setPaidOrderId]=useState("");
 const base=import.meta.env["VITE_SUPABASE_URL"] as string|undefined;
 const anon=import.meta.env["VITE_SUPABASE_ANON_KEY"] as string|undefined;
 const language=product?.checkout_language==="en"?"en":product?.checkout_language==="es"?"es":"pt";
 const t=copy[language];
 useEffect(()=>{
  let live=true;
  (async()=>{
   try{
    if(!supabase)throw new Error("Supabase indisponível");
    const {data,error:rpcError}=await supabase.rpc("get_checkout",{p_slug:slug});
    if(rpcError||!data){if(live)setProduct(null);return;}
    const row=Array.isArray(data)?data[0]:data;
    const p=(row?.product??row) as Product;
    if(!p?.id){if(live)setProduct(null);return;}
    const rawBumps=row?.order_bumps??row?.bumps??p?.order_bumps??[];
    if(live){
     setProduct(p);
     const {data:pixelData}=await supabase.rpc("get_checkout_pixel",{p_slug:slug});
     const pixelRow=Array.isArray(pixelData)?pixelData[0]:pixelData;
     if(live)setPixelConfig(pixelRow||null);
     setBumps(Array.isArray(rawBumps)?rawBumps.map((b:any)=>({id:b.id,name:b.name,price:Number(b.price),description:b.description??null,image_url:b.image_url??null})):[]);
     const available=Array.isArray(p.payment_methods)?p.payment_methods:Array.isArray(p.allowed_methods)?p.allowed_methods:[];
     const defaults=["mpesa","emola",...(p.allow_mkesh||available.includes("mkesh")?["mkesh"]:[]),...(p.allow_card||available.includes("card")?["card"]:[])];
     setMethod(p.currency==="ZAR"?"payfast":p.currency==="MZN"&&p.mzn_provider==="zumbo"?(zumboMethods()[0]||"emola"):defaults[0]||"mpesa");
     if(p.countdown_minutes){
      const key="pay-countdown:"+slug;
      let deadline=0;
      try{deadline=Number(sessionStorage.getItem(key)||0)}catch{}
      if(!deadline||!Number.isFinite(deadline)){deadline=Date.now()+Number(p.countdown_minutes)*60000;try{sessionStorage.setItem(key,String(deadline))}catch{}}
      setRemaining(Math.max(0,Math.ceil((deadline-Date.now())/1000)));
     }else setRemaining(null);
    }
   }catch{if(live)setProduct(null);}
   finally{if(live)setLoading(false);}
  })();
  return()=>{live=false};
 },[slug]);
 useEffect(()=>{if(remaining===null||remaining<=0)return;const id=window.setInterval(()=>setRemaining(v=>v===null?null:Math.max(0,v-1)),1000);return()=>window.clearInterval(id)},[remaining!==null&&remaining>0]);
 const activePixelId=String(product?.pixel_id||pixelConfig?.product_pixel_id||pixelConfig?.merchant_pixel_id||"").trim();
 const enabledPixelEvents=pixelConfig?.enabled_events||{PageView:true,InitiateCheckout:true,Purchase:true};
 const total=useMemo(()=>Number(product?.price||0)+bumps.filter(b=>selected.includes(b.id)).reduce((sum,b)=>sum+Number(b.price),0),[product,bumps,selected]);
 useEffect(()=>{if(!activePixelId||!product)return;try{const key="PageView:"+slug+":"+activePixelId;if(enabledPixelEvents.PageView!==false&&!metaEventKeys.has(key)){getMetaFbq(activePixelId)("track","PageView");metaEventKeys.add(key);if(base&&anon)void fetch(base+"/functions/v1/pixel-browser-event",{method:"POST",headers:{apikey:anon,Authorization:"Bearer "+anon,"Content-Type":"application/json"},body:JSON.stringify({slug,event_name:"PageView",event_id:key})}).catch(()=>{});}}catch(error){console.warn("Meta Pixel PageView indisponível",error);}},[activePixelId,product,slug,pixelConfig]);
 useEffect(()=>{if(!done||!paidOrderId||!product||!activePixelId||enabledPixelEvents.Purchase===false)return;try{const key="Purchase:"+paidOrderId;if(metaEventKeys.has(key))return;getMetaFbq(activePixelId)("track","Purchase",{value:Number(total),currency:String(product.currency||"MZN").toUpperCase(),content_name:product.name,content_ids:[product.id],content_type:"product"},{eventID:paidOrderId});metaEventKeys.add(key);}catch(error){console.warn("Meta Pixel Purchase indisponível",error);}},[done,paidOrderId,product,activePixelId,total,pixelConfig]);
 const methods=useMemo(()=>{if(!product)return [];if(product.currency==="ZAR")return ["payfast"];if(product.currency!=="MZN")return [];if(product.mzn_provider==="zumbo")return zumboMethods();const listed=Array.isArray(product.payment_methods)?product.payment_methods:Array.isArray(product.allowed_methods)?product.allowed_methods:null;return ["mpesa","emola",...(product.mzn_provider==="debito"||product.allow_mkesh||listed?.includes("mkesh")?["mkesh"]:[]),...(product.mzn_provider==="debito"||product.allow_card||listed?.includes("card")?["card"]:[])];},[product]);
 const nameError=touched.name&&name.trim().split(/\s+/).filter(Boolean).length<2?t.invalidName:"";
 const emailError=touched.email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)?t.invalidEmail:"";
 const digits=phone.replace(/\D/g,"");
 const phoneValid=method==="mpesa"?/^8[45]\d{7}$/.test(digits):method==="emola"?/^8[67]\d{7}$/.test(digits):method==="mkesh"?/^8[23]\d{7}$/.test(digits):method==="card"?true:method==="payfast"?/^\d{9}$/.test(digits):false;
 const phoneError=touched.phone&&method!=="card"&&!phoneValid?t.invalidPhone:"";
 const formValid=name.trim().split(/\s+/).filter(Boolean).length>=2&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)&&(method==="card"||phoneValid)&&!(method==="card"&&total<50);
 const methodLabel=method==="mpesa"?t.phoneMpesa:method==="emola"?t.phoneEmola:method==="mkesh"?t.phoneMkesh:"";
 const startPolling=(orderId:string)=>{
  setPending(true);let tries=0;
  const poll=window.setInterval(async()=>{
   tries++;
   try{
    const r=await fetch(String(base)+"/functions/v1/pay-get-charge?order_id="+encodeURIComponent(orderId),{headers:{apikey:String(anon),Authorization:"Bearer "+anon}});
    const status=await r.json();
    if(["successful","paid","succeeded","completed"].includes(String(status.state).toLowerCase())){window.clearInterval(poll);setDone(true);setPending(false);}
    else if(["failed","cancelled","expired","reversed"].includes(String(status.state).toLowerCase())||tries>=40){window.clearInterval(poll);setPending(false);setError(t.error);}
   }catch{if(tries>=40){window.clearInterval(poll);setPending(false);setError(t.error);}}
  },4000);
 };
 // Card/PayFast payments return from the gateway to /pay/:slug?order_id=...: resume checking that order.
 useEffect(()=>{if(!base||!anon||!product)return;let id:string|null=null;try{id=new URLSearchParams(window.location.search).get("order_id")}catch{}if(!id||!/^[0-9a-f-]{36}$/i.test(id))return;setPaidOrderId(id);startPolling(id);},[product]);
 const submit=async()=>{
  setTouched({name:true,email:true,phone:true});setError("");
  if(!formValid){setError(method==="card"&&total<50?t.minCard:!name.trim()||name.trim().split(/\s+/).length<2?t.invalidName:! /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)?t.invalidEmail:t.invalidPhone);return;}
  if(!product||!base||!anon)return;
  setBusy(true);
  try{
   if(activePixelId&&enabledPixelEvents.InitiateCheckout!==false){try{const key="InitiateCheckout:"+slug+":"+crypto.randomUUID();getMetaFbq(activePixelId)("track","InitiateCheckout",{value:Number(total),currency:String(product.currency||"MZN").toUpperCase(),content_name:product.name,content_ids:[product.id],content_type:"product"});if(base&&anon)void fetch(base+"/functions/v1/pixel-browser-event",{method:"POST",headers:{apikey:anon,Authorization:"Bearer "+anon,"Content-Type":"application/json"},body:JSON.stringify({slug,event_name:"InitiateCheckout",event_id:key})}).catch(()=>{});}catch(pixelError){console.warn("Meta Pixel InitiateCheckout indisponível",pixelError);}}
   const fullPhone=method==="card"?"":method==="payfast"?"27"+digits:"258"+digits;
   const response=await fetch(base+"/functions/v1/pay-create-charge",{method:"POST",headers:{apikey:anon,Authorization:"Bearer "+anon,"Content-Type":"application/json"},body:JSON.stringify({slug,nome:name,email,telefone:fullPhone,metodo:method,bumps_escolhidos:selected})});
   const data=await response.json();
   if(!response.ok)throw new Error(data.error||t.error);
   if(data.order_id)setPaidOrderId(String(data.order_id));
   if(data.checkout_url){window.location.assign(data.checkout_url);return;}
   if(data.state==="successful"){setDone(true);return;}
   if(!data.reference)throw new Error("Payment reference missing");
   startPolling(String(data.order_id));
  }catch(e){setError(e instanceof Error?e.message:t.error);}finally{setBusy(false);}
 };
 const fmt=(value:number)=>new Intl.NumberFormat("en-US",{minimumFractionDigits:2,maximumFractionDigits:2}).format(value)+" "+(product?.currency||"MZN");
 if(loading)return <div className="checkout-shell"><div className="checkout-skeleton"><div className="sk sk-brand"/><div className="sk sk-title"/><div className="sk sk-line"/><div className="sk sk-card"/><div className="sk sk-card"/><div className="sk sk-button"/></div></div>;
 if(!product)return <div className="checkout-shell"><div className="checkout-empty"><div className="checkout-brand-mark">PN</div><h1>{t.notFound}</h1></div></div>;
 if(done)return <div className="checkout-shell"><div className="checkout-empty"><CheckCircle2 size={48}/><h1>{t.success}</h1><p>{t.thanks}</p>{product.redirect_url&&<a href={product.redirect_url}>Continuar <ChevronRight size={15}/></a>}{!product.redirect_url&&product.delivery_url&&<a href={product.delivery_url}>Aceder ao produto <ChevronRight size={15}/></a>}</div></div>;
 return <main className="checkout-shell">
  <div className="checkout-frame">
   {remaining!==null&&<div className="checkout-countdown"><div className="countdown-label"><Clock3 size={15}/><span>{remaining>0?t.timer:t.expired}</span></div>{remaining>0&&<strong>{String(Math.floor(remaining/3600)).padStart(2,"0")}:{String(Math.floor((remaining%3600)/60)).padStart(2,"0")}:{String(remaining%60).padStart(2,"0")}</strong>}</div>}
   <article className="checkout-card">
    {product.banner_url&&<img className="checkout-cover" src={product.banner_url} alt=""/>}
    <div className="checkout-inner">
     <div className="checkout-brand"><span className="checkout-brand-mark">PN</span><span>PAY NOW</span><span className="checkout-brand-lock"><Lock size={13}/> {t.secureTitle}</span></div>
     <div className="checkout-product-card"><div className="checkout-product-image">{product.image_url?<img src={product.image_url} alt={product.name}/>:<Wallet size={29}/>}</div><div className="checkout-product-info"><h1>{product.name}</h1><strong>{fmt(Number(product.price))}</strong><span>{product.store_name||product.merchant_name||"Pay Now"}</span></div></div>
     <section className="checkout-block">
      <h2>{t.contact}</h2>
      <label className="checkout-field"><span><UserRound size={14}/>{t.name}</span><input value={name} onBlur={()=>setTouched(v=>({...v,name:true}))} onChange={e=>setName(e.target.value)} placeholder={t.name} autoComplete="name"/>{nameError&&<small className="field-error">{nameError}</small>}</label>
      <label className="checkout-field"><span><Mail size={14}/>{t.email}</span><input type="email" value={email} onBlur={()=>setTouched(v=>({...v,email:true}))} onChange={e=>setEmail(e.target.value)} placeholder="email@example.com" autoComplete="email"/>{emailError&&<small className="field-error">{emailError}</small>}</label>
      <label className="checkout-field"><span><Smartphone size={14}/>{t.phone}</span><div className="checkout-phone"><span>{method==="payfast"?"+27":"+258"}</span><input inputMode="numeric" value={phone} onBlur={()=>setTouched(v=>({...v,phone:true}))} onChange={e=>setPhone(e.target.value.replace(/\D/g,"").slice(0,9))} placeholder={method==="payfast"?"82 123 4567":"84 123 4567"} maxLength={9}/></div>{method!=="card"&&<small className="field-help">{methodLabel}</small>}{phoneError&&<small className="field-error">{phoneError}</small>}</label>
     </section>
     <section className="checkout-block">
      <h2>{t.method}</h2>
      <div className="checkout-methods">{methods.map(m=><button type="button" key={m} className={"checkout-method "+(method===m?"active":"")} onClick={()=>{setMethod(m);setTouched(v=>({...v,phone:false}));setError("");}}>{methodLogos[m]?<img className="method-logo" src={methodLogos[m]} alt="" width={40} height={40}/>:<span className={"method-symbol method-"+m}>{m==="mpesa"?"M":m==="emola"?"e":m==="mkesh"?"mK":m==="card"?"V":"P"}</span>}<span>{m==="mpesa"?t.mpesa:m==="emola"?t.emola:m==="mkesh"?t.mkesh:m==="card"?t.card:"PayFast"}</span><i>{method===m?"✓":""}</i></button>)}</div>
     </section>
     {bumps.length>0&&<section className="checkout-block checkout-bumps"><h2>{t.bumps}</h2>{bumps.map(b=>{const active=selected.includes(b.id);return <label key={b.id} className={"checkout-bump-card "+(active?"selected":"")}><input type="checkbox" checked={active} onChange={e=>setSelected(v=>e.target.checked?[...v,b.id]:v.filter(x=>x!==b.id))}/><span className="bump-check"/>{b.image_url&&<img src={b.image_url} alt=""/>}<span className="bump-copy"><b>{b.name}</b>{b.description&&<small>{b.description}</small>}</span><span className="bump-price">+{fmt(Number(b.price))}</span><em>{t.one}</em></label>})}</section>}
     <section className="checkout-summary"><h2>{t.summary}</h2><div><span>{t.subtotal}</span><span>{fmt(Number(product.price))}</span></div>{bumps.filter(b=>selected.includes(b.id)).map(b=><div key={b.id}><span>{b.name}</span><span>{fmt(Number(b.price))}</span></div>)}<div className="summary-total"><b>{t.total}</b><strong key={total}>{fmt(total)}</strong></div></section>
     {error&&<div className="checkout-error"><AlertCircle size={16}/>{error}</div>}
     <div className="checkout-secure-strip"><Lock size={15}/><span>{t.secure}</span><ShieldCheck size={16}/></div>
     {pending?<div className="checkout-pending"><LoaderCircle className="spin"/><b>{t.confirm}</b><p>{t.check}</p></div>:<button className="checkout-submit" disabled={busy||!formValid} onClick={submit}>{busy?<LoaderCircle className="spin"/>:<ShoppingCart size={18}/>}<span>{busy?t.loading:t.pay}</span></button>}
     <footer className="checkout-footer"><span>{t.footer}</span><nav><a href="#terms">{t.terms}</a><a href="#refund">{t.refund}</a><a href="#privacy">{t.privacy}</a></nav></footer>
    </div>
   </article>
  </div>
 </main>;
}