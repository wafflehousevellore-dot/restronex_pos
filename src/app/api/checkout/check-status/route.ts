import { NextRequest, NextResponse } from "next/server";
import { getSession, resolveTenantId, setActiveOrgId } from "@/lib/auth";
import { isRazorpayConfigured, getRazorpayKeyId, getRazorpayKeySecret } from "@/lib/razorpay";
import { calcCheckoutTotals } from "@/lib/checkout";
import { recordCouponRedemption, resolveDbCouponDiscount } from "@/lib/coupon-service";
import { ensureSeedPlans } from "@/lib/seed";
import { ensureTenantDefaults, provisionTenantWithDefaults } from "@/lib/tenant-provisioning";
import { applyTransactionRlsContext, withRlsTransaction } from "@/lib/rls-context";

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const orderId = searchParams.get("orderId")?.trim();

  if (!orderId) {
    return NextResponse.json({ error: "orderId query parameter required" }, { status: 400 });
  }

  const { userId } = await getSession();
  if (!userId) {
    return NextResponse.json({ error: "Unauthenticated" }, { status: 401 });
  }

  await ensureSeedPlans({ rlsContext: { userId, accessMode: "signup_flow" } });

  const initialTenantId = await resolveTenantId(userId);
  if (initialTenantId) {
    const existingCheck = await withRlsTransaction(
      { userId, tenantId: initialTenantId, accessMode: "tenant_member" },
      async (tx) => {
        const pay = await tx.subscriptionPayment.findFirst({
          where: {
            OR: [{ providerPaymentId: orderId }, { razorpayOrderId: orderId }],
            status: "COMPLETED",
          },
          include: { subscription: true },
        });
        if (!pay || !pay.tenantId) return { pay, mem: null };
        const mem = await tx.membership.findFirst({
          where: { userId, tenantId: pay.tenantId, status: "ACTIVE", role: "OWNER" },
        });
        return { pay, mem };
      }
    );

    if (existingCheck.pay) {
      if (!existingCheck.pay.tenantId || !existingCheck.mem) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
      return NextResponse.json({
        paid: true,
        status: "PAID",
        subscriptionId: existingCheck.pay.subscriptionId,
        next: "/app/onboarding",
      });
    }
  }

  if (!isRazorpayConfigured()) {
    return NextResponse.json(
      { error: "Razorpay gateway is not configured on the server" },
      { status: 503 }
    );
  }

  // Query Razorpay API for live captured payment status
  let isPaid = false;
  let paymentId = "";
  let capturedAmount = 0;
  let capturedCurrency = "";
  let orderData: any = null;

  try {
    const keyId = getRazorpayKeyId();
    const keySecret = getRazorpayKeySecret();
    const auth = Buffer.from(`${keyId}:${keySecret}`).toString("base64");

    const [rOrder, rPayments] = await Promise.all([
      fetch(`https://api.razorpay.com/v1/orders/${encodeURIComponent(orderId)}`, {
        headers: { Authorization: `Basic ${auth}` },
        cache: "no-store",
      }),
      fetch(`https://api.razorpay.com/v1/orders/${encodeURIComponent(orderId)}/payments`, {
        headers: { Authorization: `Basic ${auth}` },
        cache: "no-store",
      }),
    ]);

    if (!rOrder.ok || !rPayments.ok) {
      return NextResponse.json({
        paid: false,
        status: "WAITING",
        orderId,
        message: "Awaiting Razorpay payment confirmation",
      });
    }

    orderData = await rOrder.json();
    const paymentsData = await rPayments.json();

    const capturedPayment = Array.isArray(paymentsData?.items)
      ? paymentsData.items.find(
          (p: any) =>
            p.status === "captured" &&
            (!p.order_id || String(p.order_id) === orderId)
        )
      : null;

    if (capturedPayment) {
      isPaid = true;
      paymentId = String(capturedPayment.id);
      capturedAmount = Number(capturedPayment.amount);
      capturedCurrency = String(capturedPayment.currency || "").toUpperCase();
    }
  } catch (e) {
    console.error("[check-status] Razorpay query error:", e);
  }

  if (!isPaid || !paymentId) {
    return NextResponse.json({
      paid: false,
      status: "WAITING",
      orderId,
      message: "Awaiting captured payment confirmation",
    });
  }

  // Require trusted order notes binding order to authenticated caller and plan metadata
  const orderNotes = (orderData?.notes && typeof orderData.notes === "object") ? orderData.notes : {};
  const orderOwnerUserId = typeof orderNotes.userId === "string" ? orderNotes.userId.trim() : "";
  if (!orderOwnerUserId || orderOwnerUserId !== userId) {
    return NextResponse.json({ error: "Forbidden: order does not belong to authenticated user" }, { status: 403 });
  }

  const planSlug = typeof orderNotes.planSlug === "string" ? orderNotes.planSlug.trim() : "";
  const rawCycle = typeof orderNotes.billingCycle === "string" ? orderNotes.billingCycle.trim().toUpperCase() : "";
  if (!planSlug || (rawCycle !== "MONTHLY" && rawCycle !== "ANNUAL")) {
    return NextResponse.json({ error: "Order is missing verified plan metadata" }, { status: 400 });
  }
  const billingCycle = rawCycle as "MONTHLY" | "ANNUAL";
  const outletCount = Math.max(1, parseInt(String(orderNotes.outletCount || "1"), 10) || 1);
  const couponCode = typeof orderNotes.coupon === "string" ? orderNotes.coupon : undefined;

  const plan = await withRlsTransaction(
    { userId, accessMode: "signup_flow" },
    (tx) => tx.subscriptionPlan.findUnique({ where: { slug: planSlug } })
  );
  if (!plan) return NextResponse.json({ error: "Plan not found" }, { status: 404 });
  if (outletCount > plan.maxOutlets) {
    return NextResponse.json({ error: `Outlet count exceeds plan limit ${plan.maxOutlets}` }, { status: 400 });
  }

  const baseTotals = calcCheckoutTotals({ planSlug, billingCycle, outletCount, planPricingOverride: plan });
  const noteTenantId = typeof orderNotes.tenantId === "string" && orderNotes.tenantId.trim() ? orderNotes.tenantId.trim() : null;
  const couponRes = couponCode
    ? await withRlsTransaction(
        {
          userId,
          tenantId: noteTenantId || undefined,
          accessMode: noteTenantId ? "tenant_member" : "signup_flow",
        },
        (tx) =>
          resolveDbCouponDiscount(tx, {
            code: couponCode,
            subtotalPaise: baseTotals.subtotal,
            planSlug,
            billingCycle,
            tenantId: noteTenantId,
          })
      )
    : { valid: false, discountPaise: 0 };
  const totals = calcCheckoutTotals({
    planSlug,
    billingCycle,
    outletCount,
    couponDiscountPaise: couponRes.discountPaise,
    planPricingOverride: plan,
  });

  if (
    capturedCurrency !== "INR" ||
    !Number.isInteger(capturedAmount) ||
    capturedAmount !== totals.totalPaise ||
    Number(orderData?.amount) !== totals.totalPaise
  ) {
    return NextResponse.json(
      { error: "Captured payment amount or currency does not match subscription plan price" },
      { status: 400 }
    );
  }

  const activeTenantId = noteTenantId || (await resolveTenantId(userId));

  if (activeTenantId) {
    const ownerCheck = await withRlsTransaction(
      { userId, tenantId: activeTenantId, accessMode: "tenant_member" },
      async (tx) => {
        const ownerMem = await tx.membership.findFirst({
          where: { userId, tenantId: activeTenantId, status: "ACTIVE", role: "OWNER" },
        });
        const dup = await tx.subscriptionPayment.findFirst({
          where: {
            OR: [{ providerPaymentId: paymentId }, { razorpayPaymentId: paymentId }],
            status: "COMPLETED",
          },
        });
        return { ownerMem, dup };
      }
    );
    if (!ownerCheck.ownerMem) {
      return NextResponse.json({ error: "Forbidden: tenant ownership required" }, { status: 403 });
    }
    if (ownerCheck.dup) {
      if (!ownerCheck.dup.tenantId || ownerCheck.dup.tenantId !== activeTenantId) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
      return NextResponse.json({
        paid: true,
        status: "PAID",
        paymentId,
        subscriptionId: ownerCheck.dup.subscriptionId,
        next: "/app/onboarding",
      });
    }
  }

  const user = await withRlsTransaction(
    { userId, accessMode: "tenant_discovery" },
    (tx) => tx.user.findUnique({ where: { id: userId } })
  );
  const pendingReg = user?.email
    ? await withRlsTransaction(
        { userId, userEmail: user.email, accessMode: "signup_flow" },
        (tx) =>
          tx.pendingRegistration.findFirst({
            where: { email: user.email, status: "PENDING" },
            orderBy: { createdAt: "desc" },
          })
      )
    : null;

  const periodDays = billingCycle === "ANNUAL" ? 365 : 30;
  const now = new Date();
  const periodEnd = new Date(now.getTime() + periodDays * 24 * 60 * 60 * 1000);
  const graceEnd = new Date(periodEnd.getTime() + 7 * 24 * 60 * 60 * 1000);
  const settlementEventId = `sub_settle:${paymentId}`;

  let txResult: { subscriptionId: string; tenantId: string; createdNewTenant: boolean };
  try {
    txResult = await withRlsTransaction(
      {
        userId,
        userEmail: user?.email ?? null,
        registrationId: pendingReg?.id ?? null,
        tenantId: activeTenantId,
        accessMode: "signup_flow",
      },
      async (tx) => {
        await tx.webhookEvent.create({
          data: {
            provider: "RAZORPAY_VERIFY",
            eventId: settlementEventId,
            tenantId: activeTenantId,
            payloadJson: JSON.stringify({ orderId, paymentId, planSlug, billingCycle, userId }),
            processed: true,
            status: "PROCESSED",
            processedAt: now,
          },
        });

        let tenantIdForSub = activeTenantId;
        let createdNewTenant = false;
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
          const tenantName = pendingReg?.businessName || (user?.name ? `${user.name}'s Restaurant` : `Restaurant ${slug}`);
          const businessType = pendingReg?.restaurantType || "Restaurant";
          const phone = pendingReg?.phone || "+91 90000 00000";

          const provisioned = await provisionTenantWithDefaults(tx, {
            tenantId: newTenantId,
            name: tenantName,
            slug,
            businessType,
            email: user?.email || pendingReg?.email || "owner@restronex.app",
            phone,
            country: "IN",
            timeZone: "Asia/Kolkata",
            currency: "INR",
            onboardingStep: 1,
            ownerUserId: userId,
            outlet: {
              name: `${tenantName} — Main Outlet`,
              slug: `main-outlet-${newTenantId.slice(-6).toLowerCase()}`,
              address: "Primary Outlet",
              city: "Primary City",
              phone,
            },
          });
          tenantIdForSub = provisioned.tenant.id;
          createdNewTenant = true;
        }

        if (pendingReg) {
          await tx.pendingRegistration.update({
            where: { id: pendingReg.id },
            data: {
              status: "ACTIVATED",
              paymentId,
              clerkUserId: userId,
              tenantId: tenantIdForSub,
            },
          });
        }

        await applyTransactionRlsContext(tx, {
          userId,
          tenantId: tenantIdForSub,
          accessMode: "tenant_member",
        });

        const dupInTx = await tx.subscriptionPayment.findFirst({
          where: {
            OR: [{ providerPaymentId: paymentId }, { razorpayPaymentId: paymentId }],
            status: "COMPLETED",
          },
        });
        if (dupInTx) {
          throw new Error("ALREADY_SETTLED");
        }

      if (!createdNewTenant) {
        // Heal legacy existing tenants missing a default outlet/setting/tax
        // configs — idempotently, under tenant_member context; subscription
        // activation below owns the subscription record.
        await ensureTenantDefaults(tx, tenantIdForSub);
      }

      let sub = await tx.subscription.findFirst({ where: { tenantId: tenantIdForSub, planId: plan.id } });
      if (sub) {
        sub = await tx.subscription.update({
          where: { id: sub.id },
          data: {
            status: "ACTIVE",
            billingCycle,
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
        sub = await tx.subscription.create({
          data: {
            tenantId: tenantIdForSub,
            planId: plan.id,
            status: "ACTIVE",
            billingCycle,
            currentPeriodStart: now,
            currentPeriodEnd: periodEnd,
            gracePeriodEndsAt: graceEnd,
            trialEndsAt: null,
          },
        });
      }

      await tx.subscriptionPayment.create({
        data: {
          subscriptionId: sub.id,
          tenantId: tenantIdForSub,
          amountPaise: capturedAmount,
          status: "COMPLETED",
          provider: "RAZORPAY",
          providerPaymentId: paymentId,
          razorpayOrderId: orderId,
          razorpayPaymentId: paymentId,
        },
      });

      await recordCouponRedemption(tx, {
        couponCode,
        tenantId: tenantIdForSub,
        razorpayOrderId: orderId,
        discountPaise: couponRes.discountPaise,
      });

      return { subscriptionId: sub.id, tenantId: tenantIdForSub, createdNewTenant };
    });
  } catch (err: any) {
    if (err?.code === "P2002" || err?.message === "ALREADY_SETTLED") {
      const lookupTenantId = activeTenantId || (await resolveTenantId(userId, undefined, { skipCache: true }));
      const settled = lookupTenantId
        ? await withRlsTransaction(
            { userId, tenantId: lookupTenantId, accessMode: "tenant_member" },
            (tx) =>
              tx.subscriptionPayment.findFirst({
                where: {
                  OR: [{ providerPaymentId: paymentId }, { razorpayPaymentId: paymentId }],
                  status: "COMPLETED",
                },
              })
          )
        : null;
      return NextResponse.json({
        paid: true,
        status: "PAID",
        paymentId,
        subscriptionId: settled?.subscriptionId || null,
        deduped: true,
        next: "/app/onboarding",
      });
    }
    console.error("[check-status] Activation transaction failed:", err);
    return NextResponse.json({ error: "Failed to activate subscription" }, { status: 500 });
  }

  if (txResult.createdNewTenant) {
    await setActiveOrgId(txResult.tenantId);
  }

  return NextResponse.json({
    paid: true,
    status: "PAID",
    paymentId,
    subscriptionId: txResult.subscriptionId,
    next: "/app/onboarding",
  });
}
