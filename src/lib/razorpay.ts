import crypto from "crypto";
import Razorpay from "razorpay";

let razorpayClient: Razorpay | null = null;

export function isRazorpayConfigured(): boolean {
  const id = process.env.RAZORPAY_KEY_ID || "";
  const secret = process.env.RAZORPAY_KEY_SECRET || "";
  if (!id || id.includes("mock") || !secret || secret.includes("mock")) return false;
  return true;
}

export function isRazorpayLiveMode(): boolean {
  const id = process.env.RAZORPAY_KEY_ID || "";
  return id.startsWith("rzp_live_");
}

export function getRazorpayKeyId(): string {
  return process.env.RAZORPAY_KEY_ID || process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID || "";
}

export function getRazorpayKeySecret(): string {
  return process.env.RAZORPAY_KEY_SECRET || "";
}

export function getWebhookSecret(): string {
  return process.env.RAZORPAY_WEBHOOK_SECRET || "";
}

export function getRazorpayClient(): Razorpay {
  const key_id = getRazorpayKeyId();
  const key_secret = getRazorpayKeySecret();
  if (!key_id || !key_secret) {
    throw new Error("Razorpay credentials (RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET) are missing or not configured");
  }
  if (!razorpayClient) {
    razorpayClient = new Razorpay({
      key_id,
      key_secret,
    });
  }
  return razorpayClient;
}

const mockTestOrders = new Map<
  string,
  { id: string; amount: number; currency: string; receipt: string; notes: Record<string, string> }
>();

export function isRazorpayTestMockEnabled(): boolean {
  return (
    process.env.RAZORPAY_TEST_MOCK_MODE === "true" &&
    process.env.VERCEL_ENV !== "production" &&
    !isRazorpayLiveMode() &&
    getRazorpayKeyId().startsWith("rzp_test_")
  );
}

export function createStagingMockRazorpayOrder(opts: {
  amountPaise: number;
  currency?: string;
  receipt: string;
  notes: Record<string, string>;
}) {
  const id = `order_test_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const currency = (opts.currency || "INR").toUpperCase();
  const record = {
    id,
    amount: opts.amountPaise,
    currency,
    receipt: opts.receipt,
    notes: opts.notes,
  };
  mockTestOrders.set(id, record);
  return { ...record, status: "created" };
}

// Server-side mock order creation for offline / demo mode fallback
export function createMockOrder(opts: { amountPaise: number; currency?: string; receipt?: string }) {
  const orderId = `order_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
  return {
    id: orderId,
    amount: opts.amountPaise,
    currency: opts.currency || "INR",
    receipt: opts.receipt || `rcpt_${Date.now()}`,
    status: "created",
    isMock: true,
  };
}

// Constant-time string comparison guarding against empty/mismatched buffers
export function constantTimeEqualHex(expected: string, provided: string): boolean {
  if (!expected || !provided || expected.length !== provided.length) {
    return false;
  }
  try {
    return crypto.timingSafeEqual(Buffer.from(expected, "utf8"), Buffer.from(provided, "utf8"));
  } catch {
    return false;
  }
}

// Verify payment signature from Razorpay Checkout (order_id + "|" + payment_id, KEY_SECRET)
export function verifyPaymentSignature(opts: {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
  keySecret?: string;
}): boolean {
  const secret = opts.keySecret || getRazorpayKeySecret();
  if (!secret || !opts.razorpay_order_id || !opts.razorpay_payment_id || !opts.razorpay_signature) {
    return false;
  }

  const generatedSignature = crypto
    .createHmac("sha256", secret)
    .update(`${opts.razorpay_order_id}|${opts.razorpay_payment_id}`)
    .digest("hex");

  return constantTimeEqualHex(generatedSignature, opts.razorpay_signature);
}

export function verifyWebhookSignature(rawBody: string, signature: string, explicitSecret?: string): boolean {
  if (!rawBody || !signature) return false;
  const configuredSecret = explicitSecret ?? getWebhookSecret();
  if (!configuredSecret) return false;

  const expected = crypto.createHmac("sha256", configuredSecret).update(rawBody).digest("hex");
  return constantTimeEqualHex(expected, signature);
}

export interface VerifiedRazorpayPaymentResult {
  ok: true;
  payment: {
    id: string;
    orderId: string;
    amountPaise: number;
    currency: string;
    status: string;
  };
  order: {
    id: string;
    amountPaise: number;
    currency: string;
    status: string;
    notes: Record<string, any>;
  };
  status?: undefined;
  error?: undefined;
}

export interface VerifiedRazorpayPaymentError {
  ok: false;
  status: number;
  error: string;
}

/**
 * Fetches Razorpay payment & order server-side and asserts order binding,
 * captured status, exact integer paise amount, and currency match.
 */
export async function verifyOrderPaymentViaRazorpayApi(opts: {
  keyId: string;
  keySecret: string;
  razorpayOrderId: string;
  razorpayPaymentId: string;
  expectedAmountPaise: number;
  expectedCurrency?: string;
}): Promise<VerifiedRazorpayPaymentResult | VerifiedRazorpayPaymentError> {
  if (!opts.keyId || !opts.keySecret) {
    return { ok: false, status: 500, error: "Razorpay credentials are not configured" };
  }
  if (!Number.isInteger(opts.expectedAmountPaise) || opts.expectedAmountPaise <= 0) {
    return { ok: false, status: 400, error: "Invalid expected payment amount" };
  }

  const expectedCurrency = (opts.expectedCurrency || "INR").toUpperCase();

  if (isRazorpayTestMockEnabled() && opts.razorpayOrderId.startsWith("order_test_")) {
    const mockOrder = mockTestOrders.get(opts.razorpayOrderId);
    if (!mockOrder) {
      return { ok: false, status: 400, error: "Mock test Razorpay order not found" };
    }
    if (mockOrder.amount !== opts.expectedAmountPaise) {
      return { ok: false, status: 400, error: "Payment amount mismatch against expected server total" };
    }
    if (mockOrder.currency !== expectedCurrency) {
      return { ok: false, status: 400, error: "Payment currency mismatch" };
    }
    return {
      ok: true,
      payment: {
        id: opts.razorpayPaymentId,
        orderId: opts.razorpayOrderId,
        amountPaise: mockOrder.amount,
        currency: mockOrder.currency,
        status: "captured",
      },
      order: {
        id: mockOrder.id,
        amountPaise: mockOrder.amount,
        currency: mockOrder.currency,
        status: "paid",
        notes: mockOrder.notes,
      },
    };
  }

  const auth = Buffer.from(`${opts.keyId}:${opts.keySecret}`).toString("base64");
  const headers = { Authorization: `Basic ${auth}` };

  let paymentData: any;
  let orderData: any;
  try {
    const [paymentRes, orderRes] = await Promise.all([
      fetch(`https://api.razorpay.com/v1/payments/${encodeURIComponent(opts.razorpayPaymentId)}`, {
        headers,
        cache: "no-store",
      }),
      fetch(`https://api.razorpay.com/v1/orders/${encodeURIComponent(opts.razorpayOrderId)}`, {
        headers,
        cache: "no-store",
      }),
    ]);

    if (!paymentRes.ok) {
      return { ok: false, status: 400, error: "Unable to verify Razorpay payment record" };
    }
    if (!orderRes.ok) {
      return { ok: false, status: 400, error: "Unable to verify Razorpay order record" };
    }

    paymentData = await paymentRes.json();
    orderData = await orderRes.json();
  } catch {
    return { ok: false, status: 502, error: "Failed to communicate with Razorpay verification API" };
  }

  if (paymentData?.order_id !== opts.razorpayOrderId) {
    return { ok: false, status: 400, error: "Payment does not belong to the specified Razorpay order" };
  }

  if (paymentData?.status !== "captured") {
    return { ok: false, status: 400, error: "Payment is not captured on Razorpay" };
  }

  const capturedAmount = Number(paymentData?.amount);
  const orderAmount = Number(orderData?.amount);
  if (capturedAmount !== opts.expectedAmountPaise || orderAmount !== opts.expectedAmountPaise) {
    return {
      ok: false,
      status: 400,
      error: "Payment amount mismatch against expected server total",
    };
  }

  const paymentCurrency = String(paymentData?.currency || "").toUpperCase();
  const orderCurrency = String(orderData?.currency || "").toUpperCase();
  if (paymentCurrency !== expectedCurrency || orderCurrency !== expectedCurrency) {
    return {
      ok: false,
      status: 400,
      error: "Payment currency mismatch",
    };
  }

  return {
    ok: true,
    payment: {
      id: String(paymentData.id),
      orderId: String(paymentData.order_id),
      amountPaise: capturedAmount,
      currency: paymentCurrency,
      status: String(paymentData.status),
    },
    order: {
      id: String(orderData.id),
      amountPaise: orderAmount,
      currency: orderCurrency,
      status: String(orderData.status || ""),
      notes: typeof orderData.notes === "object" && orderData.notes ? orderData.notes : {},
    },
  };
}

export function isWebhookConfigured(): boolean {
  const s = process.env.RAZORPAY_WEBHOOK_SECRET || "";
  return !!s && !s.includes("mock") && s.length > 10;
}
