import { NextRequest, NextResponse } from "next/server";
import { getSession, resolveTenantId, setActiveOrgId } from "@/lib/auth";
import {
  getRazorpayKeyId,
  getRazorpayKeySecret,
  verifyOrderPaymentViaRazorpayApi,
  verifyPaymentSignature,
} from "@/lib/razorpay";
import { calcCheckoutTotals } from "@/lib/checkout";
import { recordCouponRedemption, resolveDbCouponDiscount } from "@/lib/coupon-service";
import { ensureSeedPlans } from "@/lib/seed";
import { brand } from "@/lib/brand";
import { applyTransactionRlsContext, withRlsTransaction } from "@/lib/rls-context";

export async function POST(req: NextRequest) {
  const { userId } = await getSession();
  if (!userId) return NextResponse.json({ error: "Unauthenticated" }, { status: 401 });
  await ensureSeedPlans({ rlsContext: { userId, accessMode: "signup_flow" } });

  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const {
    razorpay_order_id,
    razorpay_payment_id,
    razorpay_signature,
    planSlug,
    billingCycle,
    outletCount,
    coupon,
  } = body || {};

  if (
    typeof razorpay_order_id !== "string" ||
    typeof razorpay_payment_id !== "string" ||
    typeof razorpay_signature !== "string" ||
    !razorpay_order_id.trim() ||
    !razorpay_payment_id.trim() ||
    !razorpay_signature.trim()
  ) {
    return NextResponse.json({ error: "Missing Razorpay fields" }, { status: 400 });
  }
  if (!planSlug || !billingCycle) {
    return NextResponse.json({ error: "Missing plan" }, { status: 400 });
  }

  const normalizedCycle = String(billingCycle).toUpperCase() === "ANNUAL" ? "ANNUAL" : "MONTHLY";
  const safeOutletCount = Math.max(1, parseInt(String(outletCount || "1"), 10) || 1);

  // 1. Cryptographic signature verification (HMAC-SHA256)
  const valid = verifyPaymentSignature({
    razorpay_order_id,
    razorpay_payment_id,
    razorpay_signature,
  });
  if (!valid) {
    return NextResponse.json(
      {
        error: `Payment verification failed — signature mismatch. Subscription not activated. Contact ${brand.contact.supportEmail} if charged.`,
      },
      { status: 400 }
    );
  }

  // 2. Reject duplicate/replayed subscription activation
  const preTenantId = await resolveTenantId(userId);
  if (preTenantId) {
    const existingPayment = await withRlsTransaction(
      { userId, tenantId: preTenantId, accessMode: "tenant_member" },
      (tx) =>
        tx.subscriptionPayment.findFirst({
          where: {
            OR: [
              { providerPaymentId: razorpay_payment_id },
              { razorpayPaymentId: razorpay_payment_id },
              { razorpayOrderId: razorpay_order_id },
            ],
            status: "COMPLETED",
          },
        })
    );
    if (existingPayment) {
      return NextResponse.json(
        {
          ok: false,
          deduped: true,
          error: "Duplicate subscription payment verification rejected",
          subscriptionPaymentId: existingPayment.id,
        },
        { status: 409 }
      );
    }
  }

  // 3. Authoritative DB plan pricing lookup & calculation
  const plan = await withRlsTransaction(
    { userId, accessMode: "signup_flow" },
    (tx) => tx.subscriptionPlan.findUnique({ where: { slug: planSlug } })
  );
  if (!plan) return NextResponse.json({ error: "Plan not found" }, { status: 404 });
  if (safeOutletCount > plan.maxOutlets) {
    return NextResponse.json(
      { error: `Outlet count exceeds plan limit ${plan.maxOutlets}` },
      { status: 400 }
    );
  }

  const baseTotals = calcCheckoutTotals({
    planSlug,
    billingCycle: normalizedCycle,
    outletCount: safeOutletCount,
    planPricingOverride: plan,
  });
  const cRes = coupon
    ? await withRlsTransaction(
        {
          userId,
          tenantId: preTenantId || undefined,
          accessMode: preTenantId ? "tenant_member" : "signup_flow",
        },
        (tx) =>
          resolveDbCouponDiscount(tx, {
            code: coupon,
            subtotalPaise: baseTotals.subtotal,
            planSlug,
            billingCycle: normalizedCycle,
            tenantId: preTenantId,
          })
      )
    : { valid: false, discountPaise: 0 };
  const expected = calcCheckoutTotals({
    planSlug,
    billingCycle: normalizedCycle,
    outletCount: safeOutletCount,
    couponDiscountPaise: cRes.discountPaise,
    planPricingOverride: plan,
  });

  // 4. Server-side Razorpay Payment & Order verification (amount, currency, status, ownership)
  const gatewayVerify = await verifyOrderPaymentViaRazorpayApi({
    keyId: getRazorpayKeyId(),
    keySecret: getRazorpayKeySecret(),
    razorpayOrderId: razorpay_order_id,
    razorpayPaymentId: razorpay_payment_id,
    expectedAmountPaise: expected.totalPaise,
    expectedCurrency: "INR",
  });

  if (!gatewayVerify.ok) {
    return NextResponse.json({ error: gatewayVerify.error }, { status: gatewayVerify.status });
  }

  const orderNotes = gatewayVerify.order.notes || {};
  const orderOwnerUserId = typeof orderNotes.userId === "string" ? orderNotes.userId.trim() : "";
  if (!orderOwnerUserId || orderOwnerUserId !== userId) {
    return NextResponse.json(
      { error: "Forbidden: Razorpay order does not belong to the authenticated account" },
      { status: 403 }
    );
  }
  const notePlanSlug = typeof orderNotes.planSlug === "string" ? orderNotes.planSlug.trim() : "";
  const noteCycle = typeof orderNotes.billingCycle === "string" ? orderNotes.billingCycle.trim().toUpperCase() : "";
  if (!notePlanSlug || notePlanSlug !== planSlug) {
    return NextResponse.json(
      { error: "Order plan mismatch against verified Razorpay order" },
      { status: 400 }
    );
  }
  if (!noteCycle || noteCycle !== normalizedCycle) {
    return NextResponse.json(
      { error: "Billing cycle mismatch against verified Razorpay order" },
      { status: 400 }
    );
  }
  if (orderNotes.outletCount && String(safeOutletCount) !== String(orderNotes.outletCount)) {
    return NextResponse.json(
      { error: "Outlet count mismatch against verified Razorpay order" },
      { status: 400 }
    );
  }
  const normalizedClientCoupon = typeof coupon === "string" ? coupon.trim().toUpperCase() : "";
  const normalizedNoteCoupon = typeof orderNotes.coupon === "string" ? orderNotes.coupon.trim().toUpperCase() : "";
  if (normalizedNoteCoupon !== normalizedClientCoupon) {
    return NextResponse.json(
      { error: "Coupon mismatch against verified Razorpay order" },
      { status: 400 }
    );
  }

  const noteTenantId = typeof orderNotes.tenantId === "string" && orderNotes.tenantId.trim() ? orderNotes.tenantId.trim() : null;
  const activeTenantId = noteTenantId || preTenantId || (await resolveTenantId(userId));

  if (activeTenantId) {
    const ownerMem = await withRlsTransaction(
      { userId, tenantId: activeTenantId, accessMode: "tenant_member" },
      (tx) =>
        tx.membership.findFirst({
          where: { userId, tenantId: activeTenantId, status: "ACTIVE", role: "OWNER" },
        })
    );
    if (!ownerMem) {
      return NextResponse.json(
        { error: "Forbidden: only an active organization owner may activate subscriptions" },
        { status: 403 }
      );
    }
  }

  const regCookie =
    req.cookies.get("restronex_pending_id")?.value ||
    req.cookies.get("restronex_registration_id")?.value;
  const user = await withRlsTransaction(
    { userId, accessMode: "tenant_discovery" },
    (tx) => tx.user.findUnique({ where: { id: userId } })
  );
  const regCtx = {
    userId,
    userEmail: user?.email ?? null,
    registrationId: regCookie ?? null,
    accessMode: "signup_flow" as const,
  };
  const cookieReg = regCookie
    ? await withRlsTransaction(regCtx, (tx) => tx.pendingRegistration.findUnique({ where: { id: regCookie } }))
    : null;
  const verifiedCookieReg =
    cookieReg &&
    cookieReg.status === "PENDING" &&
    user?.email &&
    cookieReg.email.toLowerCase().trim() === user.email.toLowerCase().trim()
      ? cookieReg
      : null;
  const pendingReg =
    verifiedCookieReg ||
    (user?.email
      ? await withRlsTransaction(regCtx, (tx) =>
          tx.pendingRegistration.findFirst({
            where: { email: user.email, status: "PENDING" },
            orderBy: { createdAt: "desc" },
          })
        )
      : null);

  const periodDays = normalizedCycle === "ANNUAL" ? 365 : 30;
  const now = new Date();
  const periodEnd = new Date(now.getTime() + periodDays * 24 * 60 * 60 * 1000);
  const graceEnd = new Date(periodEnd.getTime() + 7 * 24 * 60 * 60 * 1000);
  const eventId = `sub_settle:${razorpay_payment_id}`;

  try {
    const txResult = await withRlsTransaction(
      {
        userId,
        userEmail: user?.email ?? null,
        registrationId: pendingReg?.id ?? null,
        tenantId: activeTenantId,
        accessMode: "signup_flow",
      },
      async (tx) => {
        let tenantIdForSub = activeTenantId;
        let createdNewTenant = false;
        let tenantDisplayName = pendingReg?.businessName || "Restaurant";
        if (!tenantIdForSub) {
          const newTenantId = `ten_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
          await applyTransactionRlsContext(tx, {
            userId,
            userEmail: user?.email ?? null,
            registrationId: pendingReg?.id ?? null,
            tenantId: newTenantId,
            accessMode: "signup_flow",
          });

          const slug = `t-${userId.slice(0, 6)}-${Date.now().toString(36)}`;
          const tenantName =
            pendingReg?.businessName || (user?.name ? `${user.name}'s Restaurant` : `Restaurant ${slug}`);
          tenantDisplayName = tenantName;
          const businessType = pendingReg?.restaurantType || "Restaurant";
          const phone = pendingReg?.phone || "+91 90000 00000";

          const tenant = await tx.tenant.create({
            data: {
              id: newTenantId,
              name: tenantName,
              slug,
              businessType,
              email: user?.email || pendingReg?.email || "owner@restronex.app",
              phone,
              country: "IN",
              timeZone: "Asia/Kolkata",
              currency: "INR",
              onboardingStep: 1,
            },
          });
          await tx.membership.create({ data: { userId, tenantId: tenant.id, role: "OWNER" } });
          await tx.outlet.createMany({
            data: [
              {
                tenantId: tenant.id,
                name: `${tenantName} — Main Outlet`,
                slug: `main-outlet-${tenant.id.slice(-6).toLowerCase()}`,
                address: "Primary Outlet",
                city: "Primary City",
                phone,
                status: "ACTIVE",
              },
            ],
          });
          tenantIdForSub = tenant.id;
          createdNewTenant = true;
        }

        if (pendingReg) {
          await tx.pendingRegistration.update({
            where: { id: pendingReg.id },
            data: {
              status: "ACTIVATED",
              paymentId: razorpay_payment_id,
              clerkUserId: userId,
              tenantId: tenantIdForSub,
            },
          });
        }

        await tx.webhookEvent.create({
          data: {
            provider: "RAZORPAY_VERIFY",
            eventId,
            tenantId: tenantIdForSub,
            payloadJson: JSON.stringify({
              razorpay_order_id,
              razorpay_payment_id,
              planSlug,
              billingCycle: normalizedCycle,
            }),
            processed: true,
            status: "PROCESSED",
            processedAt: now,
          },
        });

        await applyTransactionRlsContext(tx, {
          userId,
          tenantId: tenantIdForSub,
          accessMode: "tenant_member",
        });

        if (createdNewTenant) {
          await tx.restaurantSetting.create({ data: { tenantId: tenantIdForSub, receiptHeader: tenantDisplayName } });
          await tx.taxConfig.createMany({
            data: [
              { tenantId: tenantIdForSub, name: "CGST", rateBps: 900 },
              { tenantId: tenantIdForSub, name: "SGST", rateBps: 900 },
            ],
          });
        }

      const alreadyCompleted = await tx.subscriptionPayment.findFirst({
        where: {
          OR: [
            { providerPaymentId: razorpay_payment_id },
            { razorpayPaymentId: razorpay_payment_id },
            { razorpayOrderId: razorpay_order_id },
          ],
          status: "COMPLETED",
        },
      });
      if (alreadyCompleted) {
        throw new Error("DUPLICATE_ACTIVATION");
      }

      let subscription = await tx.subscription.findFirst({
        where: { tenantId: tenantIdForSub, planId: plan.id },
      });

      if (subscription) {
        subscription = await tx.subscription.update({
          where: { id: subscription.id },
          data: {
            status: "ACTIVE",
            billingCycle: normalizedCycle,
            currentPeriodStart: now,
            currentPeriodEnd: periodEnd,
            gracePeriodEndsAt: graceEnd,
            cancelAtPeriodEnd: false,
            cancelledAt: null,
            trialEndsAt: null,
          },
        });
      } else {
        await tx.subscription.updateMany({
          where: { tenantId: tenantIdForSub, status: "PENDING" },
          data: { status: "CANCELLED" },
        });
        subscription = await tx.subscription.create({
          data: {
            tenantId: tenantIdForSub,
            planId: plan.id,
            status: "ACTIVE",
            billingCycle: normalizedCycle,
            currentPeriodStart: now,
            currentPeriodEnd: periodEnd,
            gracePeriodEndsAt: graceEnd,
            cancelAtPeriodEnd: false,
            trialEndsAt: null,
          },
        });
      }

      const pendingOrderPay = await tx.subscriptionPayment.findFirst({
        where: { providerPaymentId: razorpay_order_id },
      });

      const payment = pendingOrderPay
        ? await tx.subscriptionPayment.update({
            where: { id: pendingOrderPay.id },
            data: {
              subscriptionId: subscription.id,
              tenantId: tenantIdForSub,
              amountPaise: gatewayVerify.payment.amountPaise,
              status: "COMPLETED",
              providerPaymentId: razorpay_payment_id,
              razorpayOrderId: razorpay_order_id,
              razorpayPaymentId: razorpay_payment_id,
              razorpaySignature: razorpay_signature,
              invoiceNumber: pendingOrderPay.invoiceNumber || `INV-SUB-${Date.now().toString(36).toUpperCase()}`,
            },
          })
        : await tx.subscriptionPayment.create({
            data: {
              subscriptionId: subscription.id,
              tenantId: tenantIdForSub,
              amountPaise: gatewayVerify.payment.amountPaise,
              status: "COMPLETED",
              provider: "RAZORPAY",
              providerPaymentId: razorpay_payment_id,
              razorpayOrderId: razorpay_order_id,
              razorpayPaymentId: razorpay_payment_id,
              razorpaySignature: razorpay_signature,
              invoiceNumber: `INV-SUB-${Date.now().toString(36).toUpperCase()}`,
            },
          });

      await recordCouponRedemption(tx, {
        couponCode: normalizedClientCoupon || normalizedNoteCoupon,
        tenantId: tenantIdForSub,
        razorpayOrderId: razorpay_order_id,
        discountPaise: cRes.discountPaise,
      });

      await tx.auditLog.create({
        data: {
          tenantId: tenantIdForSub,
          userId,
          action: "SUBSCRIPTION_ACTIVATED",
          entity: "Subscription",
          entityId: subscription.id,
          metadataJson: JSON.stringify({
            planSlug,
            billingCycle: normalizedCycle,
            amountPaise: gatewayVerify.payment.amountPaise,
            paymentId: razorpay_payment_id,
            verifiedAt: now.toISOString(),
          }),
        },
      });

      return { subscription, payment, tenantId: tenantIdForSub, createdNewTenant };
    });

    if (txResult.createdNewTenant) {
      await setActiveOrgId(txResult.tenantId);
    }

    return NextResponse.json({
      ok: true,
      subscriptionId: txResult.subscription.id,
      subscriptionStatus: txResult.subscription.status,
      subscriptionPaymentId: txResult.payment.id,
      trialEndsAt: txResult.subscription.trialEndsAt,
      next: "/app/onboarding",
    });
  } catch (txErr: any) {
    if (txErr?.code === "P2002" || txErr?.message === "DUPLICATE_ACTIVATION") {
      return NextResponse.json(
        { ok: false, deduped: true, error: "Duplicate subscription activation rejected" },
        { status: 409 }
      );
    }
    console.error("[checkout/verify] Activation error:", txErr?.message || txErr);
    return NextResponse.json({ error: "Failed to activate subscription" }, { status: 500 });
  }
}
