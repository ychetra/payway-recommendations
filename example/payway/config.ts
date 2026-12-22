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
