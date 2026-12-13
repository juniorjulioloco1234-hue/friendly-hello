import { createClient } from "@supabase/supabase-js";

const url = import.meta.env["VITE_SUPABASE_URL"] as string | undefined;
const anonKey = import.meta.env["VITE_SUPABASE_ANON_KEY"] as string | undefined;

export const supabase = url && anonKey
  ? createClient(url, anonKey, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storage: typeof window !== "undefined" ? window.localStorage : undefined } })
  : null;

export function authErrorMessage(message: string, lang: string) {
  const m = message.toLowerCase();
  const pt = m.includes("invalid login") || m.includes("invalid credentials") ? "Email ou password incorrectos."
    : m.includes("already registered") || m.includes("already been registered") ? "Este email já está registado."
    : m.includes("password") && (m.includes("weak") || m.includes("short")) ? "A password deve ter pelo menos 8 caracteres."
    : m.includes("email") && m.includes("invalid") ? "Introduza um endereço de email válido."
    : m.includes("rate limit") ? "Demasiadas tentativas. Aguarde alguns minutos e tente novamente."
    : "Não foi possível concluir. Verifique os dados e tente novamente.";
  const en = m.includes("invalid login") || m.includes("invalid credentials") ? "Incorrect email or password."
    : m.includes("already registered") || m.includes("already been registered") ? "This email is already registered."
    : m.includes("password") && (m.includes("weak") || m.includes("short")) ? "Password must contain at least 8 characters."
    : m.includes("email") && m.includes("invalid") ? "Enter a valid email address."
    : m.includes("rate limit") ? "Too many attempts. Wait a few minutes and try again."
    : "Could not complete the request. Check your details and try again.";
  const es = m.includes("invalid login") || m.includes("invalid credentials") ? "Correo o contraseña incorrectos."
    : m.includes("already registered") || m.includes("already been registered") ? "Este correo ya está registrado."
    : m.includes("password") && (m.includes("weak") || m.includes("short")) ? "La contraseña debe tener al menos 8 caracteres."
    : m.includes("email") && m.includes("invalid") ? "Introduce un correo electrónico válido."
    : m.includes("rate limit") ? "Demasiados intentos. Espera unos minutos."
    : "No se pudo completar. Revisa los datos e inténtalo de nuevo.";
  return lang === "EN" ? en : lang === "ES" ? es : pt;
}
