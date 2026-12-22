import { randomBytes } from "node:crypto";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { payway } from "@/payway/config";
import { buildPayWayFields, payWayTime } from "@/payway/fields";

export async function POST(req: Request) {
  const user = await auth();
  const { planId } = await req.json();

  const plan = await db.plans.find(planId);
  if (!plan) return Response.json({ error: "Unknown plan" }, { status: 400 });

  const order = await db.orders.create({
    tranId: randomBytes(10).toString("hex"), // 20 characters, ABA's limit
    userId: user.id,
    planId,
    amount: plan.price, // "99.00", from your server
    currency: "USD",
    status: "pending",
    createdAt: new Date(),
  });

  const resultUrl = `${process.env.APP_URL}/checkout/${order.tranId}`;

  const fields = buildPayWayFields(
    {
      req_time: payWayTime(),
      merchant_id: payway.merchantId,
      tran_id: order.tranId,
      amount: order.amount,
      currency: order.currency,
      type: "purchase",
      payment_option: "abapay_khqr",
      view_type: "popup",
      payment_gate: 0,
      lifetime: 15, // minutes
      cancel_url: `${process.env.APP_URL}/pricing`,
      continue_success_url: resultUrl,
      skip_success_page: 1,
    },
    payway.apiKey,
  );

  return Response.json({
    tranId: order.tranId,
    action: `${payway.baseUrl}/api/payment-gateway/v1/payments/purchase`,
    fields,
    resultUrl,
  });
}
