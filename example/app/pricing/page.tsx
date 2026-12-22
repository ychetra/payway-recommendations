import Link from "next/link";
import { PayButton } from "@/components/pay-button";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";

const PLANS = [
  { id: "starter", name: "Starter", price: "$29" },
  { id: "pro", name: "Pro", price: "$99" },
];

export default async function Pricing({
  searchParams,
}: {
  searchParams: Promise<{ plan?: string }>;
}) {
  const user = await auth();
  const active = await db.access.find(user.id);
  const { plan } = await searchParams;
  const selected = PLANS.find((option) => option.id === plan) ?? PLANS[1];

  return (
    <>
      <h1>Choose a plan</h1>
      <p>Pay once and use it for 12 months.</p>
      {active.map((access) => (
        <p key={access.planId}>
          Active: {access.planId}, until {access.until.toDateString()}
        </p>
      ))}

      <nav aria-label="Plans">
        {PLANS.map((option) => (
          <Link
            key={option.id}
            className="plan"
            href={`/pricing?plan=${option.id}`}
            aria-current={option.id === selected.id ? "true" : undefined}
          >
            <span>{option.name}</span>
            <span>{option.price}</span>
          </Link>
        ))}
      </nav>

      <h2>Payment method</h2>
      <PayButton key={selected.id} planId={selected.id} />
    </>
  );
}
