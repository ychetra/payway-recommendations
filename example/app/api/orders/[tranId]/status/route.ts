import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { syncPayWayOrder } from "@/payway/sync";

export async function GET(
  req: Request,
  { params }: { params: Promise<{ tranId: string }> },
) {
  const user = await auth();
  const { tranId } = await params;

  const order = await db.orders.find(tranId);
  if (!order || order.userId !== user.id) {
    return Response.json({ error: "Not found" }, { status: 404 });
  }

  return Response.json(
    { status: await syncPayWayOrder(tranId) },
    { headers: { "Cache-Control": "no-store" } },
  );
}
