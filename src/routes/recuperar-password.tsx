import { createFileRoute } from "@tanstack/react-router";
import { AuthScreen } from "@/components/AuthScreen";
export const Route=createFileRoute("/recuperar-password")({head:()=>({meta:[{title:"Recuperar password | Pay Now"}]}),component:Recovery});
function Recovery(){const params=new URLSearchParams(typeof window!=="undefined"?window.location.search:"");return <AuthScreen mode={params.get("type")==="recovery"||typeof window!=="undefined"&&window.location.hash.includes("type=recovery")?"update":"recover"}/>}
