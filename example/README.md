# PayWay example

A small Next.js app that runs the full flow from [the guide](../README.md). You can try it without an ABA account.

## Run it

You need Node.js 22 or newer.

```bash
cd example
npm install
cp .env.example .env.local
npm run fake-aba   # terminal 1
npm run dev        # terminal 2
```

Open http://localhost:3055, choose a plan, click "ABA KHQR" and then "Pretend to pay" in the popup.

`fake-aba` is a tiny stand-in for ABA's API. It checks your hash with the same field order as ABA, so signing mistakes show up here too. It is not a full copy of ABA, so test in the real sandbox before you go live.

## Use the real sandbox

1. Register for a [PayWay sandbox account](https://developer.payway.com.kh/ecommerce-checkout/overview).
2. Put the merchant ID and API key from ABA's email in `.env.local`.
3. Set `PAYWAY_BASE_URL=https://checkout-sandbox.payway.com.kh`.
4. Restart `npm run dev`.

If `npm test` passes but ABA still answers "Wrong Hash", check that you copied the key for the right environment. Then ask ABA if your key is still active.

## Copy it into your app

| Copy | What to change |
| --- | --- |
| `payway/` | Nothing for KHQR and cards. For WeChat or Alipay, set `checkForHours` to 168 in `config.ts`, because ABA doesn't send late payments back. |
| `components/pay-button.tsx` and its CSS | Keep ABA's logo, name and text. They follow ABA's design rules. |
| The "We accept" footer in `app/layout.tsx` | Add a logo for every payment option you turn on |
| `public/*.svg` | Replace them with the newest logos from [ABA's guideline](https://www.figma.com/design/xS8d19OkA9jMh4gGsxUZPe/-External-Use--Merchant-Integration-Guideline---2.11) |
| `app/api/checkout/route.ts` | The `cancel_url`, and the payment options if you want more than KHQR |
| `app/api/orders/[tranId]/status/route.ts` | Nothing |
| `app/api/cron/payway/route.ts` | Nothing. Call it every minute. |
| `app/checkout/[tranId]/page.tsx` | The text and styles |
| `lib/db.ts` | Keep the SQL and swap PGlite for your own Postgres client |
| `lib/auth.ts` | Replace it with your real auth |

Then add the variables from `.env.example`.

To test the cron job, pay, close the tab at once, wait a minute and run:

```bash
curl -H "Authorization: Bearer change-me" http://localhost:3055/api/cron/payway
```

## Check it

```bash
npm test
npm run typecheck
```
