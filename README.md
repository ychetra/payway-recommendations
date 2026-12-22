# How I stay sane implementing ABA PayWay

> [!NOTE]
> This is a personal guide. It is not made, reviewed or approved by ABA Bank. When this guide and the [official PayWay docs](https://developer.payway.com.kh) disagree, trust the docs. Last checked against them in December 2026.

ABA PayWay lets people in Cambodia pay on your site with KHQR, cards and more. Getting the QR code on screen is the easy part. Knowing for certain that the customer paid is harder, and most of this guide is about that.

This is how I recommend setting it up. I don't cover everything. Check [things that are still your problem](#things-that-are-still-your-problem) for what I leave out.

**Want working code?** The [`example`](example) folder is a small Next.js app with this whole flow. You can run it without an ABA account and copy its `payway/` folder into your project.

| 1. Pick a plan | 2. Scan the QR |
| --- | --- |
| ![Mockup of a checkout page with the Pro plan selected](images/1-plan.png) | ![Mockup of the ABA PayWay popup with a sample KHQR code](images/2-popup.png) |
| **3. Wait for the server** | **4. Unlock access** |
| ![Mockup of a page that is confirming the payment](images/3-confirming.png) | ![Mockup of a page showing the Pro plan is active](images/4-paid.png) |

_These are mockups of a made-up app. PayWay draws the real popup. The QR code here only holds a short text, so you can't pay with it. ABA PayWay and KHQR logos belong to their owners._

### Pre-requirements

- TypeScript
- Some type of JS backend
- Working auth that your backend checks
- A database with transactions (I assume SQL here)
- A way to run a job every minute
- A PayWay sandbox account, which gives you a merchant ID and an API key

### General philosophy

The payment lives in ABA's system. The access lives in yours. These two can disagree. Then someone pays and gets nothing, or gets access without paying.

There are many signals that look like "they paid". The popup shows a success screen. The browser lands on your success URL. A callback hits your server. None of them should unlock anything on their own.

My solution is one function, `syncPayWayOrder(tranId)`. It asks ABA about the order, and it is the only code that can mark an order as paid. Everything else just calls it.

## The flow

1. **USER:** Clicks "Pay"
1. **FRONTEND:** Sends the plan ID to the backend, and never a price
1. **BACKEND:** Looks up the price and saves a `pending` order with a unique `tran_id`
1. **BACKEND:** Builds the PayWay fields, drops the empty ones and signs the rest
1. **FRONTEND:** Puts those fields in a hidden form and calls `AbaPayway.checkout()`
1. **USER:** Scans the QR code and pays in their banking app
1. **FRONTEND:** Asks the backend for the order status every 3 seconds
1. **BACKEND:** Calls `syncPayWayOrder`, which asks ABA and unlocks access if the order is paid
1. **FRONTEND:** Redirects to the result page, which calls `syncPayWayOrder` too
1. **CRON:** Calls `syncPayWayOrder` for every order that is still pending

```mermaid
sequenceDiagram
    participant U as Browser
    participant S as Your server
    participant A as ABA PayWay
    U->>S: POST /api/checkout (planId)
    S->>S: Look up price, save pending order
    S-->>U: Signed fields
    U->>A: Submit form, open popup
    A-->>U: QR code
    Note over U,A: Customer pays in their banking app
    loop Every 3 seconds
        U->>S: GET status
        S->>A: check-transaction-2
        A-->>S: PENDING or APPROVED
        S->>S: If approved, unlock access once
        S-->>U: pending or paid
    end
    Note over S,A: Cron asks too, every minute
```

The last step matters most. People pay on their phone and close the laptop. Without the cron job, they paid and got nothing.

## The code

`auth` and `db` are yours. Swap them for whatever you use. I left out the imports between these files to keep them short.

### Config

```ts
// payway/config.ts
export const payway = {
  // Sandbox: https://checkout-sandbox.payway.com.kh
  // Live:    https://checkout.payway.com.kh
  baseUrl: process.env.PAYWAY_BASE_URL!,
  merchantId: process.env.PAYWAY_MERCHANT_ID!,
  apiKey: process.env.PAYWAY_API_KEY!, // server only
  // How long the cron job keeps checking an unpaid order.
  // Use 168 (7 days) if you accept WeChat or Alipay.
  checkForHours: 24,
};
```

> [!WARNING]
> Some of ABA's docs call this key the "public key". It is not public. Anyone who has it can sign requests as you, so never send it to the browser.

### Build and sign the fields

ABA's example request lists 29 fields, and most of them are empty strings. **Remove every field you don't use.**

```ts
// payway/fields.ts
import { createHmac } from "node:crypto";

// ABA's order. Do not sort it.
const SIGNED_FIELDS = [
  "req_time", "merchant_id", "tran_id", "amount", "items", "shipping",
  "firstname", "lastname", "email", "phone", "type", "payment_option",
  "return_url", "cancel_url", "continue_success_url", "return_deeplink",
  "currency", "custom_fields", "return_params", "payout", "lifetime",
  "additional_params", "google_pay_token", "skip_success_page",
  "credit_narration", "debit_narration",
] as const;

type PayWayField =
  | (typeof SIGNED_FIELDS)[number]
  | "view_type" // sent, but not signed
  | "payment_gate"; // sent, but not signed

type PayWayInput = Partial<Record<PayWayField, string | number | null>>;

export function sign(message: string, apiKey: string) {
  return createHmac("sha512", apiKey).update(message).digest("base64");
}

// UTC as YYYYMMDDHHmmss
export function payWayTime() {
  return new Date().toISOString().replace(/\D/g, "").slice(0, 14);
}

export function buildPayWayFields(input: PayWayInput, apiKey: string) {
  const fields: Record<string, string> = {};

  for (const [name, value] of Object.entries(input)) {
    if (value === undefined || value === null) continue;
    if (String(value).trim() === "") continue;
    fields[name] = String(value); // 0 is a real value, so it stays
  }

  const message = SIGNED_FIELDS.map((name) => fields[name] ?? "").join("");
  return { ...fields, hash: sign(message, apiKey) };
}
```

Why this works:

- A missing field adds nothing to the signed text. An empty field also adds nothing. The hash is the same, so you can drop it.
- Don't use `if (!value)` to drop fields. That also removes `0`, and `payment_gate: 0` is a setting you may need.
- In JavaScript, a forgotten value can turn into the text `"undefined"` or `"null"`. Then you sign and send junk. Dropping those values first avoids it.
- Sign the exact text you send. `"99.00"` and `"99"` give different hashes.

ABA's reply to a bad signature is just "Wrong Hash", so test your signing code with a fixed input. This is a made-up key and order:

```ts
const { hash } = buildPayWayFields(
  {
    req_time: "20260917030000",
    merchant_id: "test-merchant",
    tran_id: "test-order",
    amount: "99.00",
    payment_option: "abapay_khqr",
    currency: "USD",
    email: "", // dropped
    phone: null, // dropped
    shipping: 0, // kept
  },
  "test-signing-key",
);
// hash === "H+WF3SqukKO5Op41m4JsXb+2LOpHinM8Zbjlo47an7KM5K2ZefmtVKNKqFbBhsCeYq15WmTIQ0tgeeZB+bCp2A=="
```

<details>
<summary>The same function in PHP</summary>

```php
function buildPayWayFields(array $input, string $apiKey): array
{
    $signed = [
        'req_time', 'merchant_id', 'tran_id', 'amount', 'items', 'shipping',
        'firstname', 'lastname', 'email', 'phone', 'type', 'payment_option',
        'return_url', 'cancel_url', 'continue_success_url', 'return_deeplink',
        'currency', 'custom_fields', 'return_params', 'payout', 'lifetime',
        'additional_params', 'google_pay_token', 'skip_success_page',
        'credit_narration', 'debit_narration',
    ];

    // Don't use array_filter() without a callback. It also removes 0.
    $fields = array_filter($input, fn ($value) => $value !== null && trim((string) $value) !== '');

    $message = '';
    foreach ($signed as $name) {
        $message .= $fields[$name] ?? '';
    }

    $fields['hash'] = base64_encode(hash_hmac('sha512', $message, $apiKey, true));

    return $fields;
}
```

</details>

### `/api/checkout`

Save the order **before** you talk to ABA. If you don't, someone can pay for an order you have no record of.

```ts
// app/api/checkout/route.ts
import { randomBytes } from "node:crypto";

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
```

These are all the fields I send:

| Field | Why |
| --- | --- |
| `payment_option` | `abapay_khqr` goes straight to the QR code. Leave it out to let the customer choose. |
| `view_type` | `popup` is a popup on desktop and a bottom sheet on phones. |
| `payment_gate` | ABA says to send `0` if your account also has their QR API. |
| `lifetime` | How long the customer can pay, in minutes. **The default is 30 days.** |
| `cancel_url` | Where to go when the customer closes the popup. |
| `continue_success_url` | Where to go after payment. It is not proof of payment. |
| `skip_success_page` | `1` skips ABA's success screen and goes to your page. |

### Open the popup

```tsx
"use client";
import { useEffect, useRef, useState } from "react";

declare const AbaPayway: { checkout(): void };

type Checkout = {
  tranId: string;
  action: string;
  fields: Record<string, string>;
  resultUrl: string;
};

const SCRIPT = "https://checkout.payway.com.kh/plugins/checkout2-0.js";

export function PayButton({ planId }: { planId: string }) {
  const [checkout, setCheckout] = useState<Checkout | null>(null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const opened = useRef<string | null>(null);

  // Load ABA's script early. It is slow to get ready.
  useEffect(() => {
    if (document.querySelector(`script[src="${SCRIPT}"]`)) return;
    const script = document.createElement("script");
    script.src = SCRIPT;
    document.head.appendChild(script);
  }, []);

  // Open the popup after React has rendered the hidden form.
  useEffect(() => {
    if (!checkout) return;
    const startedAt = Date.now();

    const timer = setInterval(() => {
      if (typeof AbaPayway !== "undefined") {
        clearInterval(timer);
        if (opened.current === checkout.tranId) return;
        opened.current = checkout.tranId;
        AbaPayway.checkout();
      } else if (Date.now() - startedAt > 15_000) {
        clearInterval(timer);
        setError("Could not load ABA checkout. Please try again.");
        setCheckout(null);
      }
    }, 100);

    return () => clearInterval(timer);
  }, [checkout]);

  // Ask our own server if the order is paid.
  useEffect(() => {
    if (!checkout) return;
    const { tranId, resultUrl } = checkout;
    const stopAt = Date.now() + 15 * 60_000;
    let timer: ReturnType<typeof setTimeout>;
    let stopped = false;

    async function poll() {
      let status = "unknown";
      try {
        const res = await fetch(`/api/orders/${tranId}/status`);
        if (res.ok) status = (await res.json()).status;
      } catch {
        // A network error says nothing about the payment. Try again.
      }
      if (stopped) return;

      const done = status === "paid" || status === "failed";
      if (done || Date.now() > stopAt) {
        window.location.assign(resultUrl);
      } else {
        timer = setTimeout(poll, 3_000);
      }
    }

    timer = setTimeout(poll, 3_000);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [checkout]);

  async function pay() {
    setStarting(true);
    setError(null);
    try {
      const res = await fetch("/api/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ planId }),
      });
      if (!res.ok) throw new Error();
      setCheckout(await res.json());
    } catch {
      setError("Could not start the checkout. Please try again.");
    } finally {
      setStarting(false);
    }
  }

  return (
    <>
      <button
        className="pay-method"
        onClick={pay}
        disabled={starting || checkout !== null}
      >
        <img src="/aba-khqr.svg" alt="" width={40} height={40} />
        <span>
          <strong>ABA KHQR</strong>
          <small>
            {checkout ? "Waiting for payment…" : "Scan to pay with any banking app"}
          </small>
        </span>
      </button>
      {error && <p role="alert">{error}</p>}

      {/* ABA's script looks for this exact id and target */}
      {checkout && (
        <form
          id="aba_merchant_request"
          target="aba_webservice"
          method="POST"
          action={checkout.action}
          hidden
        >
          {Object.entries(checkout.fields).map(([name, value]) => (
            <input key={name} type="hidden" name={name} value={value} />
          ))}
        </form>
      )}
    </>
  );
}
```

### Follow ABA's design rules

ABA says you must follow their [Merchant Integration Guideline](https://www.figma.com/design/xS8d19OkA9jMh4gGsxUZPe/-External-Use--Merchant-Integration-Guideline---2.11). You need two things on your site:

1. **A payment method section** where the customer picks how to pay. The button above is that section for KHQR.
2. **A "We accept" strip** in your footer, with the logo of every payment option you turned on.

```tsx
<footer>
  We accept:
  <img src="/we-accept-aba-khqr.svg" alt="ABA and KHQR" width={72} height={20} />
</footer>
```

These are the rules from version 2.11 that matter most for the code above:

| What | Rule |
| --- | --- |
| Name and text | "ABA KHQR", then "Scan to pay with any banking app" |
| Text color | `#697386` for the second line |
| Space | At least 10px between the logo and the text, and 4px between the two lines |
| "We accept" strip | Logos 20px high, 4px apart |
| Logos | Don't recolor, stretch, rotate or add a shadow to them. Don't use old versions. |
| Other payment providers | Show all logos at the same size, with ABA's options first if you can |

One page says logos must be at least 40px high, but ABA's own strip uses 20px. I use 40px in the payment section and 20px in the strip, like their drawings.

The [example](example/app/globals.css) has the CSS. Get the newest logos from ABA's file before you go live.

### Ask ABA if it was paid

```ts
// payway/check.ts
export type PaymentStatus = "paid" | "pending" | "failed" | "unknown";

type Order = {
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
```

Two details that are easy to get wrong:

- **"Unknown" is not "failed".** A timeout means you don't know yet. Keep the order pending and ask again later.
- **Compare `original_amount` with your price.** `payment_amount` is what the customer paid, and it can be lower if ABA applied a discount. `payment_currency` is the currency they paid in, so it may not be the one you charged. If you match on those two, a real payment can look like a bad one.

### `syncPayWayOrder`

This is the function the whole guide is built around.

```ts
// payway/sync.ts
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
```

The status check, the result page and the cron job can all run in the same second. If you read the order, see `pending` and then grant access, two of them can do it twice. The customer gets two subscriptions or two receipts.

The `UPDATE ... WHERE status = 'pending'` fixes that. Only one caller can change the row, and the others get `0` back. It is in the same transaction as the access, so if granting access fails, the order goes back to `pending` and the cron job tries again.

`queueReceipt` only adds a row to a table. A worker sends the email later, so a broken email service can't undo a payment.

### The status endpoint and result page

```ts
// app/api/orders/[tranId]/status/route.ts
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
```

The result page does the same: check the owner, call `syncPayWayOrder`, then show what it returned. Never show "Payment successful" just because someone opened the URL. Anyone can type a URL.

If the time runs out, the button also sends people to this page. If the status is `pending` or `unknown`, say "We're still confirming your payment" and add a "Check again" button. Don't tell the customer it failed, or they may pay twice.

### The cron job

Run this every minute.

```ts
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
```

If you have a lot of orders, check each one every minute for the first 30 minutes, then once an hour.

### The callback (optional)

PayWay can also send a `POST` to your `return_url` after a payment. I skip it, because polling and the cron job already find the payment. Add it if you want to know about payments faster when the tab is closed.

> [!NOTE]
> I don't use the callback myself. This code follows ABA's docs, so test it in the sandbox first.

```ts
// app/api/payway/callback/route.ts
import { timingSafeEqual } from "node:crypto";

export async function POST(req: Request) {
  const body: Record<string, unknown> = await req.json();

  // ABA signs the values, sorted by key
  const message = Object.keys(body)
    .sort()
    .map((key) => {
      const value = body[key];
      return typeof value === "object" && value !== null
        ? JSON.stringify(value)
        : String(value ?? "");
    })
    .join("");

  const expected = Buffer.from(sign(message, payway.apiKey));
  const received = Buffer.from(req.headers.get("x-payway-hmac-sha512") ?? "");

  if (expected.length !== received.length || !timingSafeEqual(expected, received)) {
    return Response.json({ error: "Invalid signature" }, { status: 401 });
  }

  // Use it as a hint. Still ask ABA.
  await syncPayWayOrder(String(body.tran_id));
  return Response.json({ received: true });
}
```

To turn it on, add `return_url` to your fields. It must be **Base64-encoded**, unlike `cancel_url` and `continue_success_url`, which are plain URLs. ABA also has to whitelist the domain. If you leave it out, PayWay uses the default one set on your merchant profile, if there is one.

## More pro tips

### Always set `lifetime`

The default is 30 days, but `check-transaction-2` only finds orders from the last 7 days. Someone could pay an order you can no longer look up that way. I use 15 minutes.

### Watch out for late WeChat and Alipay payments

What happens when someone pays after `lifetime` runs out depends on how they pay:

| Payment | After the time runs out |
| --- | --- |
| ABA PAY or card | The payment does not go through |
| KHQR | ABA rejects it and sends the money back |
| WeChat or Alipay | **The money is not sent back** |

So with WeChat or Alipay, you can get money for an order your app already gave up on. If you turn them on:

- Set `checkForHours` to 168. The cron job then checks for 7 days, which is as far back as `check-transaction-2` can look. A late payment still unlocks access.
- Don't delete unpaid orders or mark them as expired for good. `syncPayWayOrder` needs them.
- If a late order must not go through, such as a sold-out ticket, call ABA's [Close Transaction API](https://developer.payway.com.kh/ecommerce-checkout/close-transaction) when the time runs out. ABA says it rejects or reverses any payment after that. I haven't tested this with WeChat or Alipay.

### `AbaPayway` is not on `window`

ABA's script declares it with `const`, so `window.AbaPayway` is always `undefined`. Use `typeof AbaPayway !== "undefined"`.

### The script needs more than a second

`checkout2-0.js` is a small loader. It waits 1 second and then loads the real script. Load it when the page opens, not when the customer clicks, and wait for `AbaPayway` to exist.

### Always set `cancel_url`

Without it, ABA's script reloads your page when the customer closes the popup. That can wipe a cart that only lives in React state.

### Use the same script in the sandbox

The script URL is the same for sandbox and live. Only the form's `action`, the merchant ID and the API key change. Save which one an order used, so a sandbox order can never unlock something live.

### `items` is only a label

You can send a list of products in `items`, but ABA doesn't use its prices for anything. Only `amount` counts.

### Refunds are a different API

- They need a separate RSA key from ABA, and refunds must be turned on for your account.
- You have 30 days from the day the payment was created.
- If a refund request times out, **do not send it again**. Look up the transaction first. The refund may have worked, and a second partial refund is real money.

## Before you go live

- [ ] Change the price in the browser's dev tools. The server ignores it.
- [ ] Open the result URL without paying. Nothing unlocks.
- [ ] Pay and close the tab at once. Access appears within about a minute or two.
- [ ] Call `syncPayWayOrder` twice at the same moment. You get one subscription and one receipt.
- [ ] Open another user's order URL. You get a 404.
- [ ] Block ABA's API and pay. The page says "still confirming", not "failed".
- [ ] Search your browser bundle for the API key. It isn't there.
- [ ] Compare your payment section and "We accept" strip with ABA's guideline.
- [ ] Make one small real payment with the live keys.

## Things that are still your problem

- Getting a merchant account and passing ABA's checks
- Renewals. This guide covers one-time payments. For automatic charges, read ABA's [Credentials on File](https://developer.payway.com.kh/credentials-on-file/overview) docs
- Invoices and tax
- Refund rules and who can approve one
- Prices in KHR, which have no cents

## License and disclaimer

[MIT](LICENSE). You can use, change and sell this code for free. Keep the license text with it. The license does not cover the ABA and KHQR logos. They belong to their owners.

Use it at your own risk. I am not liable for lost money, failed payments or any other damage from using this guide or its code. ABA can change its API at any time, and I don't promise to keep this repo up to date. Check the [official docs](https://developer.payway.com.kh) and test everything yourself before you take real payments.

Found a mistake? Open an issue or a pull request.
