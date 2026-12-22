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
