import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import {
  getRazorpayClient,
  getRazorpayKeyId,
  getRazorpayKeySecret,
  isRazorpayTestMockEnabled,
  verifyOrderPaymentViaRazorpayApi,
  verifyPaymentSignature,
} from "@/lib/razorpay";
import { checkRateLimit, retryAfterSeconds } from "@/lib/rate-limit";

/**
 * Phase 56 hardening.
 *
 * The previous handler was unauthenticated, ignored which order/tenant/amount
 * the signature belonged to, and returned `success: true` for any valid
 * HMAC(order_id|payment_id). That allowed a caller to present an unrelated or
 * attacker-chosen order/payment pair and treat it as a settled payment.
 *
 * The handler now:
 *   1. Requires a server session (cookie / Clerk / any supported auth).
 *   2. Rate-limits per authenticated user.
 *   3. Loads the Razorpay order server-side and requires its `notes.userId` to
 *      match the authenticated user (cross-tenant/order binding).
 *   4. Verifies the checkout signature AND re-verifies amount/currency/captured
 *      status against Razorpay before reporting success.
 *
 * NOTE: this endpoint only verifies a payment. The authoritative settlement
 * paths remain `/api/payments/verify` (POS) and the Razorpay webhook.
 */
export async function POST(req: NextRequest) {
  try {
    const { userId } = await getSession();
    if (!userId) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const limit = await checkRateLimit(`payverify:user:${userId}`, {
      limit: 20,
      windowSeconds: 60,
    });
    if (!limit.allowed) {
      const retry = retryAfterSeconds(limit);
      return NextResponse.json(
        { error: "Too many payment verification attempts", success: false },
        { status: 429, headers: { "Retry-After": String(retry) } }
      );
    }

    let body: any;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON request body" }, { status: 400 });
    }

    const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = body || {};

    if (
      typeof razorpay_order_id !== "string" ||
      typeof razorpay_payment_id !== "string" ||
      typeof razorpay_signature !== "string" ||
      !razorpay_order_id.trim() ||
      !razorpay_payment_id.trim() ||
      !razorpay_signature.trim()
    ) {
      return NextResponse.json(
        {
          error:
            "Missing required fields: razorpay_order_id, razorpay_payment_id, and razorpay_signature are required",
        },
        { status: 400 }
      );
    }

    if (!/^[a-f0-9]{64}$/i.test(razorpay_signature.trim())) {
      return NextResponse.json(
        { error: "Malformed payment signature", success: false },
        { status: 400 }
      );
    }

    const keyId = getRazorpayKeyId();
    const keySecret = getRazorpayKeySecret();
    if (!keyId || !keySecret) {
      return NextResponse.json(
        { error: "Razorpay secret key is not configured on server" },
        { status: 500 }
      );
    }

    const orderId = razorpay_order_id.trim();
    const paymentId = razorpay_payment_id.trim();
    const signature = razorpay_signature.trim();

    // Signature binds order_id + payment_id under the server key secret.
    const signatureValid = verifyPaymentSignature({
      razorpay_order_id: orderId,
      razorpay_payment_id: paymentId,
      razorpay_signature: signature,
      keySecret,
    });
    if (!signatureValid) {
      return NextResponse.json(
        { error: "Payment verification failed: Signature mismatch", success: false },
        { status: 400 }
      );
    }

    // Test-only mock mode is gated by RAZORPAY_TEST_MOCK_MODE + non-production +
    // an rzp_test_ key. It cannot be enabled in production.
    const isMockTestOrder =
      isRazorpayTestMockEnabled() && orderId.startsWith("order_test_");

    if (!isMockTestOrder) {
      let order: any;
      try {
        const client = getRazorpayClient();
        order = await client.orders.fetch(orderId);
      } catch {
        return NextResponse.json(
          { error: "Razorpay order not found or cannot be verified", success: false },
          { status: 404 }
        );
      }

      const orderNotes = (order?.notes || {}) as Record<string, unknown>;
      const orderOwnerId = orderNotes.userId ? String(orderNotes.userId) : "";
      if (!orderOwnerId || orderOwnerId !== userId) {
        return NextResponse.json(
          { error: "Forbidden: payment order is not bound to this account", success: false },
          { status: 403 }
        );
      }

      const expectedAmountPaise = Number(order?.amount);
      const expectedCurrency = String(order?.currency || "INR").toUpperCase();
      if (!Number.isInteger(expectedAmountPaise) || expectedAmountPaise <= 0) {
        return NextResponse.json(
          { error: "Invalid Razorpay order amount", success: false },
          { status: 400 }
        );
      }

      const verified = await verifyOrderPaymentViaRazorpayApi({
        keyId,
        keySecret,
        razorpayOrderId: orderId,
        razorpayPaymentId: paymentId,
        expectedAmountPaise,
        expectedCurrency,
      });
      if (!verified.ok) {
        return NextResponse.json(
          { error: verified.error, success: false },
          { status: verified.status }
        );
      }

      return NextResponse.json({
        success: true,
        message: "Payment verified successfully",
        order_id: verified.order.id,
        payment_id: verified.payment.id,
        amount: verified.payment.amountPaise,
        currency: verified.payment.currency,
      });
    }

    return NextResponse.json({
      success: true,
      message: "Payment verified successfully (test mock mode)",
      order_id: orderId,
      payment_id: paymentId,
    });
  } catch (error: any) {
    console.error("Payment verification error:", error?.message || error);
    return NextResponse.json(
      { error: "Internal server error during verification" },
      { status: 500 }
    );
  }
}
