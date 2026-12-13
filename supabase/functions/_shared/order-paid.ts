// Single place that settles a paid order, so every path (webhooks, polling, cron, synchronous
// gateway answers) behaves the same and the side effects run exactly once per order.
import { sendMetaPurchase } from "./meta-purchase.ts";
declare const EdgeRuntime: { waitUntil(promise: Promise<unknown>): void };

async function recordCustomerPurchase(sb: any, order: any) {
  const owner = order.merchant_id || order.user_id;
  let customer: any = null;
  if (order.customer_id) {
    const { data } = await sb.from("customers").select("id,total_spent,purchases").eq("id", order.customer_id).maybeSingle();
    customer = data;
  }
  if (!customer && owner && order.customer_email) {
    const { data } = await sb.from("customers").select("id,total_spent,purchases").eq("merchant_id", owner).eq("email", order.customer_email).maybeSingle();
    customer = data;
  }
  if (customer) {
    await sb.from("customers").update({
      total_spent: Number(customer.total_spent || 0) + Number(order.amount || 0),
      purchases: Number(customer.purchases || 0) + 1,
    }).eq("id", customer.id);
    if (!order.customer_id) await sb.from("orders").update({ customer_id: customer.id }).eq("id", order.id);
    return;
  }
  const { data: created } = await sb.from("customers").upsert({
    user_id: owner, merchant_id: owner, name: order.customer_name, email: order.customer_email,
    phone: order.customer_contact, total_spent: Number(order.amount || 0), purchases: 1,
  }, { onConflict: "merchant_id,email" }).select("id").single();
  if (created) await sb.from("orders").update({ customer_id: created.id }).eq("id", order.id);
}

// Returns the order when THIS call settled it, or null when it was already successful.
export async function markOrderSuccessful(sb: any, orderId: string) {
  const { data: order, error } = await sb.from("orders")
    .update({ state: "successful", paid_at: new Date().toISOString() })
    .eq("id", orderId).neq("state", "successful").select("*").maybeSingle();
  if (error) throw error;
  if (!order) return null;
  try { await recordCustomerPurchase(sb, order); } catch (e) { console.error("record-customer-purchase", e); }
  // Meta CAPI is best-effort and runs outside the payment response path.
  EdgeRuntime.waitUntil(sendMetaPurchase(sb, order).catch((e) => console.error("meta-purchase-dispatch", e)));
  return order;
}
