import { db } from "@/lib/db";
import { checkTransaction, type Order, type PaymentStatus } from "./check";
import { payway } from "./config";

export async function syncPayWayOrder(tranId: string): Promise<PaymentStatus> {
  const order = await db.orders.find(tranId);
  if (!order) return "unknown";
  if (order.status === "paid") return "paid";

  const status = await checkTransaction(order);
  if (status === "paid") await settle(order);
  return status;
}

async function settle(order: Order) {
  await db.transaction(async (tx) => {
    // UPDATE orders SET status = 'paid', paid_at = now()
    // WHERE tran_id = $1 AND status = 'pending'
    const updatedRows = await tx.orders.markPaid(order.tranId);
    if (updatedRows === 0) return; // someone else already did it

    await tx.access.grant(order.userId, order.planId);
    await tx.emails.queueReceipt(order.tranId);
  });
}

// Run this every minute.
export async function reconcilePayWayOrders() {
  const orders = await db.orders.findPending({
    olderThanMinutes: 1,
    newerThanHours: payway.checkForHours,
  });

  for (const order of orders) {
    try {
      await syncPayWayOrder(order.tranId);
    } catch (error) {
      // One bad order must not stop the others
      console.error("[PAYWAY] Sync failed", order.tranId, error);
    }
  }
}
