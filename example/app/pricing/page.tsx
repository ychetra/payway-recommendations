import { PayButton } from "@/components/pay-button";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

export default async function Pricing() {
  const user = await auth();
  const active = await db.access.find(user.id);

  return (
    <>
      <h1>Choose a plan</h1>
      <p>Pay once and use it for 12 months.</p>
      {active.map((access) => (
        <p key={access.planId}>
          Active: {access.planId}, until {access.until.toDateString()}
        </p>
      ))}
      <section>
        <h2>
          <span>Starter</span>
          <span>$29</span>
        </h2>
        <PayButton planId="starter" />
      </section>
      <section>
        <h2>
          <span>Pro</span>
          <span>$99</span>
        </h2>
        <PayButton planId="pro" />
      </section>
    </>
  );
}
