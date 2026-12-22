import { reconcilePayWayOrders } from "@/payway/sync";

// Call this every minute with the header "Authorization: Bearer <CRON_SECRET>".
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  await reconcilePayWayOrders();
  return Response.json({ ok: true });
}
