import { notFound } from "next/navigation";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { syncPayWayOrder } from "@/payway/sync";

export const dynamic = "force-dynamic";

export default async function Result({
  params,
}: {
  params: Promise<{ tranId: string }>;
}) {
  const user = await auth();
  const { tranId } = await params;

  const order = await db.orders.find(tranId);
  if (!order || order.userId !== user.id) notFound();

  const status = await syncPayWayOrder(tranId);

  if (status === "paid") {
    return (
      <>
        <h1>Your plan is active</h1>
        <p>
          You paid {order.currency} {order.amount}. Reference: {tranId}
        </p>
        <a className="button" href="/pricing">Continue</a>
      </>
    );
  }

  if (status === "failed") {
    return (
      <>
        <h1>The payment did not go through</h1>
        <p>You can try again with a new checkout.</p>
        <a className="button" href="/pricing">Back to plans</a>
      </>
    );
  }

  return (
    <>
      <h1>We're still confirming your payment</h1>
      <p>If you already paid, you don't need to pay again.</p>
      <a className="button" href={`/checkout/${tranId}`}>Check again</a>
    </>
  );
}
