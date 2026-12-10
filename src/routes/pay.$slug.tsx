import { createFileRoute } from "@tanstack/react-router";
import { useEffect,useMemo,useState } from "react";
import { ShieldCheck,Zap,LoaderCircle,CheckCircle2,AlertCircle } from "lucide-react";
import { supabase } from "@/lib/supabase";

export const Route=createFileRoute("/pay/$slug")({
  head:()=>({meta:[
    {title:"Checkout seguro | Pay Now"},
    {name:"description",content:"Finalize a sua compra com segurança através do checkout Pay Now."},
    {property:"og:title",content:"Checkout seguro | Pay Now"},
    {property:"og:description",content:"Finalize a sua compra com segurança através do checkout Pay Now."}
  ]}),
  component:PublicCheckout
});
type Product={id:string;merchant_id:string;user_id?:string;name:string;description:string|null;price:number;currency:string;image_url:string|null;banner_url:string|null;checkout_language:string;mzn_provider:string|null;countdown_minutes:number|null;delivery_url:string|null;redirect_url:string|null};
type Bump={id:string;name:string;price:number};
const methodNames:Record<string,string>={mpesa:"M-Pesa",emola:"e-Mola",mkesh:"mKesh",card:"Cartão Visa / Mastercard",payfast:"PayFast"};
const labels={
 pt:{secure:"Pagamento seguro por Pay Now",name:"Nome completo",email:"Email",phone:"Telefone",method:"Método de pagamento",pay:"Pagar agora",confirm:"Confirme no seu telemóvel",loading:"A iniciar pagamento...",error:"Não foi possível iniciar o pagamento.",total:"Total",bumps:"Adicione também",emailRequired:"Introduza um email válido."},
 en:{secure:"Secure payment by Pay Now",name:"Full name",email:"Email",phone:"Phone",method:"Payment method",pay:"Pay now",confirm:"Confirm on your phone",loading:"Starting payment...",error:"Could not start payment.",total:"Total",bumps:"Add these too",emailRequired:"Enter a valid email."},
 es:{secure:"Pago seguro por Pay Now",name:"Nombre completo",email:"Correo electrónico",phone:"Teléfono",method:"Método de pago",pay:"Pagar ahora",confirm:"Confirma en tu teléfono",loading:"Iniciando pago...",error:"No se pudo iniciar el pago.",total:"Total",bumps:"Añade también",emailRequired:"Introduce un correo válido."}
};
function PublicCheckout(){
 const {slug}=Route.useParams();
 const [product,setProduct]=useState<Product|null>(null),[bumps,setBumps]=useState<Bump[]>([]),[selected,setSelected]=useState<string[]>([]);
 const [name,setName]=useState(""),[email,setEmail]=useState(""),[phone,setPhone]=useState(""),[method,setMethod]=useState("mpesa");
 const [busy,setBusy]=useState(false),[error,setError]=useState(""),[pending,setPending]=useState(false),[done,setDone]=useState(false),[remaining,setRemaining]=useState(0);
 const base=import.meta.env.VITE_SUPABASE_URL as string|undefined;
 const anon=import.meta.env.VITE_SUPABASE_ANON_KEY as string|undefined;
 const t=labels[product?.checkout_language==="en"?"en":product?.checkout_language==="es"?"es":"pt"];
 useEffect(()=>{
   if(!supabase)return;let live=true;
   (async()=>{
     const {data,error:rpcError}=await supabase.rpc("get_checkout",{p_slug:slug});
     if(!live)return;
     if(rpcError||!data){setError("Este produto não está disponível.");return;}
     const row=Array.isArray(data)?data[0]:data;
     const p=(row?.product??row) as Product;
     if(!p?.id){setError("Este produto não está disponível.");return;}
     setProduct(p);
     const embedded=row?.order_bumps??row?.bumps;
     if(Array.isArray(embedded))setBumps(embedded);
     else {
       const {data:bs}=await supabase.from("order_bumps").select("id,name,price").eq("product_id",p.id);
       if(live)setBumps((bs||[]) as Bump[]);
     }
     setRemaining(p.countdown_minutes?Number(p.countdown_minutes)*60:0);
     if(p.currency==="ZAR")setMethod("payfast");
   })().catch(()=>{if(live)setError("Não foi possível carregar este produto.");});
   return()=>{live=false};
 },[slug]);
 useEffect(()=>{if(remaining<=0)return;const id=window.setInterval(()=>setRemaining(v=>Math.max(0,v-1)),1000);return()=>window.clearInterval(id)},[remaining>0]);
 const total=useMemo(()=>Number(product?.price||0)+bumps.filter(b=>selected.includes(b.id)).reduce((s,b)=>s+Number(b.price),0),[product,bumps,selected]);
 const methods=product?.currency==="ZAR"?["payfast"]:product?.currency==="MZN"?["mpesa","emola","mkesh","card"]:[];
 const submit=async()=>{
   setError("");
   if(!product||!name.trim()||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)){setError(t.emailRequired);return;}
   setBusy(true);
   try{
     const response=await fetch(base+"/functions/v1/pay-create-charge",{method:"POST",headers:{apikey:anon!,Authorization:"Bearer "+anon!,"Content-Type":"application/json"},body:JSON.stringify({slug,nome:name,email,telefone:phone,metodo:method,bumps_escolhidos:selected})});
     const data=await response.json();
     if(!response.ok)throw new Error(data.error||t.error);
     if(data.checkout_url){window.location.assign(data.checkout_url);return;}
     if(data.state==="successful"){setDone(true);return;}
     if(!data.reference)throw new Error("A PAY não devolveu a referência do pagamento.");
     setPending(true);
     let tries=0;
     const poll=window.setInterval(async()=>{
       tries++;
       try{
         const r=await fetch(base+"/functions/v1/pay-get-charge?reference="+encodeURIComponent(data.reference),{headers:{apikey:anon!,Authorization:"Bearer "+anon!}});
         const status=await r.json();
         if(["successful","paid","succeeded","completed"].includes(String(status.state).toLowerCase())){window.clearInterval(poll);setDone(true);setPending(false);}
         else if(["failed","cancelled","expired","reversed"].includes(String(status.state).toLowerCase())||tries>=40){window.clearInterval(poll);setPending(false);setError("Pagamento não confirmado. Verifique o estado antes de tentar novamente.");}
       }catch{if(tries>=40){window.clearInterval(poll);setPending(false);setError(t.error);}}
     },4000);
   }catch(e){setError(e instanceof Error?e.message:t.error);}finally{setBusy(false);}
 };
 if(!base||!anon)return <div className="checkout-page"><div className="checkout-box"><b>Pay<span>Now</span></b><h2>Checkout indisponível</h2><p>O projecto precisa das variáveis VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY.</p></div></div>;
 if(!product)return <div className="checkout-page"><div className="checkout-box"><b>Pay<span>Now</span></b><p>{error||"A carregar produto..."}</p></div></div>;
 if(done)return <div className="checkout-page"><div className="checkout-box checkout-center"><CheckCircle2 size={48}/><h2>Pagamento confirmado!</h2><p>Obrigado pela sua compra.</p>{product.redirect_url&&<a href={product.redirect_url}>Continuar</a>}{!product.redirect_url&&product.delivery_url&&<a href={product.delivery_url}>Aceder ao produto</a>}</div></div>;
 return <div className="checkout-page"><div className="checkout-wrap">
   {product.banner_url&&<img className="checkout-banner" src={product.banner_url} alt=""/>}
   <div className="checkout-brand"><span><Zap size={17} fill="currentColor"/></span> Pay<span>Now</span></div>
   {remaining>0&&<div className="checkout-timer">⏳ {Math.floor(remaining/60).toString().padStart(2,"0")}:{(remaining%60).toString().padStart(2,"0")}</div>}
   <div className="checkout-product">{product.image_url&&<img src={product.image_url} alt={product.name}/>}<div><h1>{product.name}</h1>{product.description&&<p>{product.description}</p>}<strong>{money(Number(product.price),product.currency)}</strong></div></div>
   {bumps.length>0&&<section className="checkout-section"><h3>{t.bumps}</h3>{bumps.map(b=><label className="checkout-bump" key={b.id}><input type="checkbox" checked={selected.includes(b.id)} onChange={e=>setSelected(v=>e.target.checked?[...v,b.id]:v.filter(x=>x!==b.id))}/><span>{b.name}</span><b>+ {money(Number(b.price),product.currency)}</b></label>)}</section>}
   <section className="checkout-section"><h3>Dados para pagamento</h3><label>{t.name}<input value={name} onChange={e=>setName(e.target.value)} required placeholder="Nome e apelido"/></label><label>{t.email}<input type="email" value={email} onChange={e=>setEmail(e.target.value)} required placeholder="email@exemplo.com"/></label><label>{t.phone}<input value={phone} onChange={e=>setPhone(e.target.value)} placeholder={product.currency==="ZAR"?"27XXXXXXXXX":"258XXXXXXXXX"}/></label><label>{t.method}<select value={method} onChange={e=>setMethod(e.target.value)}>{methods.map(m=><option key={m} value={m}>{methodNames[m]}</option>)}</select></label></section>
   <div className="checkout-total"><span>{t.total}</span><b>{money(total,product.currency)}</b></div>
   {error&&<div className="checkout-error"><AlertCircle size={16}/>{error}</div>}
   {pending?<div className="checkout-pending"><LoaderCircle className="spin"/><b>{t.confirm}</b><p>Verifique o seu telemóvel e aprove a solicitação de pagamento.</p></div>:<button className="checkout-pay" disabled={busy} onClick={submit}>{busy?<LoaderCircle className="spin"/>:null}{busy?t.loading:t.pay}</button>}
   <div className="checkout-secure"><ShieldCheck size={14}/>{t.secure}</div>
 </div></div>;
}
function money(n:number,c:string){return new Intl.NumberFormat("en-US",{minimumFractionDigits:2,maximumFractionDigits:2}).format(n)+" "+c}
