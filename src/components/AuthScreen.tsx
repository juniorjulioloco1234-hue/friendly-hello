import { useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { Globe2, Zap, LoaderCircle } from "lucide-react";
import { supabase, authErrorMessage } from "@/lib/supabase";

type Mode = "login" | "register" | "recover" | "update";
const copy = {
 PT: { login:"Entrar", register:"Criar conta", recover:"Recuperar password", update:"Definir nova password", store:"Nome da loja", email:"Email", phone:"Telefone", password:"Password", confirm:"Confirmar password", forgot:"Esqueci a password", create:"Criar conta", noAccount:"Ainda não tem conta?", hasAccount:"Já tem conta?", send:"Enviar link de recuperação", save:"Guardar nova password", sent:"Se o email estiver registado, receberá um link para recuperar a password.", mismatch:"As passwords não coincidem.", min:"A password deve ter pelo menos 8 caracteres.", configured:"Configure VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY para activar a autenticação.", success:"Conta criada. Verifique o seu email para confirmar o registo.", back:"Voltar ao login" },
 EN: { login:"Sign in", register:"Create account", recover:"Reset password", update:"Set new password", store:"Store name", email:"Email", phone:"Phone", password:"Password", confirm:"Confirm password", forgot:"Forgot password?", create:"Create account", noAccount:"Don't have an account?", hasAccount:"Already have an account?", send:"Send recovery link", save:"Save new password", sent:"If the email is registered, you will receive a password recovery link.", mismatch:"Passwords do not match.", min:"Password must contain at least 8 characters.", configured:"Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to enable authentication.", success:"Account created. Check your email to confirm registration.", back:"Back to sign in" },
 ES: { login:"Iniciar sesión", register:"Crear cuenta", recover:"Recuperar contraseña", update:"Definir nueva contraseña", store:"Nombre de la tienda", email:"Correo electrónico", phone:"Teléfono", password:"Contraseña", confirm:"Confirmar contraseña", forgot:"Olvidé mi contraseña", create:"Crear cuenta", noAccount:"¿No tienes cuenta?", hasAccount:"¿Ya tienes una cuenta?", send:"Enviar enlace de recuperación", save:"Guardar contraseña", sent:"Si el correo está registrado, recibirás un enlace de recuperación.", mismatch:"Las contraseñas no coinciden.", min:"La contraseña debe tener al menos 8 caracteres.", configured:"Configura VITE_SUPABASE_URL y VITE_SUPABASE_ANON_KEY.", success:"Cuenta creada. Revisa tu correo para confirmar el registro.", back:"Volver al inicio de sesión" }
};
export function AuthScreen({ mode }: { mode: Mode }) {
 const navigate=useNavigate(); const [lang,setLang]=useState<"PT"|"EN"|"ES">("PT");
 const [store,setStore]=useState(""),[email,setEmail]=useState(""),[phone,setPhone]=useState(""),[password,setPassword]=useState(""),[confirm,setConfirm]=useState(""),[error,setError]=useState(""),[notice,setNotice]=useState(""),[busy,setBusy]=useState(false);
 const t=copy[lang], title=mode==="login"?t.login:mode==="register"?t.register:mode==="recover"?t.recover:t.update;
 const submit=async(e:React.FormEvent)=>{e.preventDefault();setError("");setNotice("");
  if(!supabase){setError(t.configured);return}
  if((mode==="register"||mode==="update")&&password.length<8){setError(t.min);return}
  if((mode==="register"||mode==="update")&&password!==confirm){setError(t.mismatch);return}
  setBusy(true);
  try {
   if(mode==="login"){const {error}=await supabase.auth.signInWithPassword({email,password});if(error)throw error;await navigate({to:"/"})}
   if(mode==="register"){const {data,error}=await supabase.auth.signUp({email,password,options:{data:{store_name:store.trim(),phone:phone.trim()},emailRedirectTo:window.location.origin+"/login"}});if(error)throw error;if(data.session){await navigate({to:"/"})}else{setNotice(t.success)}}
   if(mode==="recover"){const {error}=await supabase.auth.resetPasswordForEmail(email,{redirectTo:window.location.origin+"/recuperar-password"});if(error)throw error;setNotice(t.sent)}
   if(mode==="update"){const {error}=await supabase.auth.updateUser({password});if(error)throw error;setNotice(lang==="EN"?"Password updated successfully.":lang==="ES"?"Contraseña actualizada correctamente.":"Password actualizada com sucesso.");setTimeout(()=>navigate({to:"/login"}),900)}
  } catch(err){setError(authErrorMessage(err instanceof Error?err.message:"",lang))}
  finally{setBusy(false)}
 };
 return <div className="pn-auth-page"><div className="pn-auth-top"><div className="pn-brand"><span className="pn-brand-mark"><Zap size={19} fill="currentColor"/></span><span>Pay<span>Now</span></span></div><label className="pn-language"><Globe2 size={15}/><select value={lang} onChange={e=>setLang(e.target.value as "PT"|"EN"|"ES")}><option value="PT">PT</option><option value="EN">EN</option><option value="ES">ES</option></select></label></div><main className="pn-auth-card"><div className="pn-auth-mark"><Zap size={22} fill="currentColor"/></div><span className="pn-eyebrow">PAY NOW · COMERCIANTES</span><h1>{title}</h1><p>{mode==="login"?"Aceda ao painel da sua loja.":mode==="register"?"Crie a sua conta para começar a vender.":mode==="recover"?"Receba no seu email um link seguro.":"Escolha uma password nova para a sua conta."}</p>
 <form onSubmit={submit}>{mode==="register"&&<><label>{t.store}</label><input required value={store} onChange={e=>setStore(e.target.value)} autoComplete="organization" placeholder="Minha Loja"/><label>{t.phone}</label><input required value={phone} onChange={e=>setPhone(e.target.value)} autoComplete="tel" placeholder="+258 84 000 0000"/></>}
 {mode!=="update"&&<><label>{t.email}</label><input required type="email" value={email} onChange={e=>setEmail(e.target.value)} autoComplete="email" placeholder="email@exemplo.com"/></>}
 {mode!=="recover"&&<><label>{t.password}</label><input required type="password" minLength={8} value={password} onChange={e=>setPassword(e.target.value)} autoComplete={mode==="login"?"current-password":"new-password"} placeholder="••••••••"/>{(mode==="register"||mode==="update")&&<><label>{t.confirm}</label><input required type="password" minLength={8} value={confirm} onChange={e=>setConfirm(e.target.value)} autoComplete="new-password" placeholder="••••••••"/></>}</>}
 {mode==="login"&&<div className="pn-auth-forgot"><Link to="/recuperar-password">{t.forgot}</Link></div>}
 {error&&<div className="pn-auth-error" role="alert">{error}</div>}{notice&&<div className="pn-auth-notice" role="status">{notice}</div>}
 <button className="pn-primary pn-auth-submit" disabled={busy}>{busy?<LoaderCircle className="spin" size={17}/>:null}{busy?(lang==="EN"?"Please wait...":lang==="ES"?"Espera...":"Aguarde..."):mode==="login"?t.login:mode==="register"?t.create:mode==="recover"?t.send:t.save}</button></form>
 <div className="pn-auth-links">{mode==="login"?<>{t.noAccount} <Link to="/registo">{t.create}</Link></>:mode==="register"?<>{t.hasAccount} <Link to="/login">{t.login}</Link></>:<Link to="/login">{t.back}</Link>}</div>
 </main><footer className="pn-auth-footer">© 2026 Pay Now · Pagamentos protegidos</footer></div>;
}
