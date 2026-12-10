import { createFileRoute } from "@tanstack/react-router";
import { AuthScreen } from "@/components/AuthScreen";
export const Route=createFileRoute("/login")({head:()=>({meta:[{title:"Entrar | Pay Now"}]}),component:()=> <AuthScreen mode="login"/>});
