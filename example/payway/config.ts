export const payway = {
  // Sandbox: https://checkout-sandbox.payway.com.kh
  // Live:    https://checkout.payway.com.kh
  baseUrl: process.env.PAYWAY_BASE_URL!,
  merchantId: process.env.PAYWAY_MERCHANT_ID!,
  apiKey: process.env.PAYWAY_API_KEY!, // server only
};
