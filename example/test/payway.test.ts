import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

process.env.DEMO_DB = "memory://";
process.env.APP_URL = "https://app.test";
process.env.PAYWAY_BASE_URL = "https://aba.test";
process.env.PAYWAY_MERCHANT_ID = "demo_merchant";
process.env.PAYWAY_API_KEY = "demo_key";
process.env.CRON_SECRET = "secret";

const { buildPayWayFields } = await import("@/payway/fields");
const { reconcilePayWayOrders, syncPayWayOrder } = await import("@/payway/sync");
const { db } = await import("@/lib/db");
const checkout = await import("@/app/api/checkout/route");
const cron = await import("@/app/api/cron/payway/route");

const APPROVED = {
  payment_status_code: 0,
  payment_status: "APPROVED",
  original_amount: 99,
  payment_amount: 99,
  payment_currency: "USD",
  refund_amount: 0,
};

// What the pretend ABA answers. "down" means the request fails.
let aba: object | "down" = APPROVED;

globalThis.fetch = async (_url, init) => {
  if (aba === "down") throw new Error("ABA is down");
  const { tran_id } = JSON.parse(String(init?.body));
  return Response.json({ status: { code: "00", tran_id }, data: aba });
};
console.error = () => {};

let id = 0;
const newOrder = (minutesAgo = 0) =>
  db.orders.create({
    tranId: `order-${++id}`,
    userId: `user-${id}`,
    planId: "pro",
    amount: "99.00",
    currency: "USD",
    status: "pending",
    createdAt: new Date(Date.now() - minutesAgo * 60_000),
  });

beforeEach(() => {
  aba = APPROVED;
});

test("the hash matches a known value, and empty fields are dropped", () => {
  const fields: Record<string, string> = buildPayWayFields(
    {
      req_time: "20260917030000",
      merchant_id: "test-merchant",
      tran_id: "test-order",
      amount: "99.00",
      payment_option: "abapay_khqr",
      currency: "USD",
      email: "",
      phone: null,
      shipping: 0,
    },
    "test-signing-key",
  );
  assert.equal(
    fields.hash,
    "H+WF3SqukKO5Op41m4JsXb+2LOpHinM8Zbjlo47an7KM5K2ZefmtVKNKqFbBhsCeYq15WmTIQ0tgeeZB+bCp2A==",
  );
  assert.equal("email" in fields, false);
  assert.equal("phone" in fields, false);
  assert.equal(fields.shipping, "0");
});

test("the server sets the price, not the browser", async () => {
  const res = await checkout.POST(
    new Request("https://app.test", {
      method: "POST",
      body: JSON.stringify({ planId: "pro", amount: "0.01" }),
    }),
  );
  const { fields } = await res.json();
  assert.equal(fields.amount, "99.00");
  assert.ok(fields.tran_id.length <= 20);
});

test("checks that run at the same time unlock access once", async () => {
  const order = await newOrder();
  await Promise.all(Array.from({ length: 5 }, () => syncPayWayOrder(order.tranId)));

  const access = await db.access.find(order.userId);
  assert.equal(access.length, 1);
  const days = (access[0].until.getTime() - Date.now()) / 86_400_000;
  assert.ok(days < 367, "a second grant would add another year");
});

test("nothing unlocks unless ABA says the full price was paid", async () => {
  const cases: [object | "down", string][] = [
    ["down", "unknown"],
    [{}, "unknown"],
    [{ payment_status_code: 2 }, "pending"],
    [{ payment_status_code: 3 }, "failed"],
    [{ ...APPROVED, original_amount: 1 }, "unknown"],
    [{ ...APPROVED, refund_amount: 5 }, "unknown"],
    [{ ...APPROVED, payment_status: "PRE-AUTH" }, "unknown"],
  ];
  const order = await newOrder();
  for (const [answer, expected] of cases) {
    aba = answer;
    assert.equal(await syncPayWayOrder(order.tranId), expected);
  }
  assert.deepEqual(await db.access.find(order.userId), []);
});

test("a discount or a payment in KHR still counts as paid", async () => {
  const order = await newOrder();
  aba = { ...APPROVED, payment_amount: 380_000, payment_currency: "KHR" };
  assert.equal(await syncPayWayOrder(order.tranId), "paid");
});

test("the cron job finds a payment after the tab was closed", async () => {
  const recent = await newOrder(5);
  const tooOld = await newOrder(25 * 60);
  await reconcilePayWayOrders();
  assert.equal((await db.orders.find(recent.tranId))?.status, "paid");
  assert.equal((await db.orders.find(tooOld.tranId))?.status, "pending");
});

test("a late payment still unlocks access", async () => {
  const order = await newOrder(3 * 60); // the 15 minutes ran out long ago
  await reconcilePayWayOrders();
  assert.equal((await db.access.find(order.userId)).length, 1);
});

test("the cron route needs the secret", async () => {
  const call = (authorization: string) =>
    cron.GET(new Request("https://app.test", { headers: { authorization } }));
  assert.equal((await call("Bearer wrong")).status, 401);
  assert.equal((await call("Bearer secret")).status, 200);
});
