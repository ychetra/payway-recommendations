import { payway } from "./config";
import { payWayTime, sign } from "./fields";

export type PaymentStatus = "paid" | "pending" | "failed" | "unknown";

export type Order = {
  tranId: string;
  userId: string;
  planId: string;
  amount: string;
  currency: string;
  status: "pending" | "paid";
};

export async function checkTransaction(order: Order): Promise<PaymentStatus> {
  const reqTime = payWayTime();

  try {
    const res = await fetch(
      `${payway.baseUrl}/api/payment-gateway/v1/payments/check-transaction-2`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          req_time: reqTime,
          merchant_id: payway.merchantId,
          tran_id: order.tranId,
          hash: sign(reqTime + payway.merchantId + order.tranId, payway.apiKey),
        }),
        signal: AbortSignal.timeout(15_000),
      },
    );
    if (!res.ok) return "unknown";

    const { status, data } = await res.json();
    if (status?.code !== "00" || status?.tran_id !== order.tranId) return "unknown";

    switch (Number(data?.payment_status_code ?? -1)) {
      case 2: // pending
        return "pending";
      case 3: // declined
      case 4: // refunded
      case 7: // cancelled
        return "failed";
      case 0: // approved, but also pre-auth
        break;
      default:
        return "unknown";
    }

    const paid =
      data.payment_status === "APPROVED" &&
      cents(data.original_amount) === cents(order.amount) &&
      cents(data.refund_amount) === 0;

    if (!paid) console.error("[PAYWAY] Check this order by hand", order.tranId);
    return paid ? "paid" : "unknown";
  } catch {
    return "unknown"; // timeout or bad response
  }
}

const cents = (value: unknown) => Math.round(Number(value) * 100);
