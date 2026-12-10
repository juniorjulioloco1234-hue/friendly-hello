import { createFileRoute } from "@tanstack/react-router";
import { AuthScreen } from "@/components/AuthScreen";
export const Route=createFileRoute("/registo")({head:()=>({meta:[{title:"Criar conta | Pay Now"}]}),component:()=> <AuthScreen mode="register"/>});
