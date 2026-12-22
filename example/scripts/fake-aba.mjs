// A tiny stand-in for ABA PayWay, so you can try the flow without an account.
// Never use it in production.
import { createHmac } from "node:crypto";
import { createServer } from "node:http";

const KEY = process.env.PAYWAY_API_KEY ?? "demo_key";
const PORT = Number(process.env.FAKE_ABA_PORT ?? 4010);
const API = "/api/payment-gateway/v1/payments";
const payments = new Map();

// Same order as ABA's docs
const SIGNED = [
  "req_time", "merchant_id", "tran_id", "amount", "items", "shipping",
  "firstname", "lastname", "email", "phone", "type", "payment_option",
  "return_url", "cancel_url", "continue_success_url", "return_deeplink",
  "currency", "custom_fields", "return_params", "payout", "lifetime",
  "additional_params", "google_pay_token", "skip_success_page",
  "credit_narration", "debit_narration",
];

const sign = (text) => createHmac("sha512", KEY).update(text).digest("base64");
const escape = (text) => String(text).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

async function readFields(req) {
  const headers = { "content-type": req.headers["content-type"] ?? "" };
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = new Response(Buffer.concat(chunks), { headers });
  if (headers["content-type"].includes("json")) return body.json();
  return Object.fromEntries(await body.formData());
}

createServer(async (req, res) => {
  const json = (data, code = 200) => {
    res.writeHead(code, { "Content-Type": "application/json" });
    res.end(JSON.stringify(data));
  };
  const html = (body) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(`<body style="font:16px system-ui;text-align:center;padding:24px;color:#111;background:#fff">${body}
      <script>parent.postMessage({ frameHeight: 264 }, "*") // hides ABA's spinner</script>`);
  };

  if (req.method !== "POST") return json({ error: "Not found" }, 404);
  const fields = await readFields(req);

  if (req.url === `${API}/purchase`) {
    const expected = sign(SIGNED.map((name) => fields[name] ?? "").join(""));
    if (fields.hash !== expected) {
      return json({ status: { code: 1, message: "Wrong Hash." } }, 403);
    }
    payments.set(fields.tran_id, { amount: Number(fields.amount), currency: fields.currency, paid: false });
    return html(`<h2>Fake ABA</h2><p>${escape(fields.currency)} ${escape(fields.amount)}</p>
      <form method="post" action="/pay"><input type="hidden" name="tran_id" value="${escape(fields.tran_id)}">
      <button style="font:inherit;padding:12px 20px">Pretend to pay</button></form>`);
  }

  if (req.url === "/pay") {
    const payment = payments.get(fields.tran_id);
    if (payment) payment.paid = true;
    return html("<h2>Paid</h2><p>Your app should notice in a few seconds.</p>");
  }

  if (req.url === `${API}/check-transaction-2`) {
    if (fields.hash !== sign(fields.req_time + fields.merchant_id + fields.tran_id)) {
      return json({ status: { code: "5", message: "wrong hash" } }, 403);
    }
    const payment = payments.get(fields.tran_id);
    if (!payment) return json({ status: { code: "6", message: "tran_id not found", tran_id: fields.tran_id } });
    return json({
      status: { code: "00", message: "Success!", tran_id: fields.tran_id },
      data: {
        payment_status_code: payment.paid ? 0 : 2,
        payment_status: payment.paid ? "APPROVED" : "PENDING",
        original_amount: payment.amount,
        payment_amount: payment.paid ? payment.amount : 0,
        payment_currency: payment.currency,
        refund_amount: 0,
        discount_amount: 0,
      },
    });
  }

  json({ error: "Not found" }, 404);
}).listen(PORT, () => console.log(`Fake ABA is running on http://localhost:${PORT}`));
