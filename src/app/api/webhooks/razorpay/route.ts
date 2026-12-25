import { NextRequest, NextResponse } from "next/server";
import crypto from "crypto";
import { getWebhookSecret, verifyWebhookSignature } from "@/lib/razorpay";
import { resolveTenantId } from "@/lib/auth";
import {
  agreedAmountPaise,
  cleanNotes,
  fetchGatewayOrder,
  settleOrderForOwner,
  settleTenantPayment,
} from "@/lib/subscription-settlement";
import { decryptSecret } from "@/lib/encryption";
import { appCache } from "@/lib/cache";
import { sendBillAfterOnlinePayment } from "@/lib/bill-after-payment";
import { withRlsTransaction } from "@/lib/rls-context";
import { buildRateLimitErrorResponse, checkRateLimit, getClientIp } from "@/lib/rate-limit";

/**
 * RESTRO NEX UNIFIED RAZORPAY WEBHOOK PIPELINE
 * Two-phase RLS execution:
 *   Phase A (webhook_lookup): resolve target tenant & gateway webhook secret (read-only).
 *   Phase B (webhook_system): tenant-pinned atomic settlement & idempotent deduplication.
 */
export async function POST(req: NextRequest) {
  const signature = req.headers.get("x-razorpay-signature")?.trim() || "";
  if (!signature) {
    return NextResponse.json(
      { error: "Missing x-razorpay-signature header" },
      { status: 401 }
    );
  }

  const ip = getClientIp(req);
  const webhookLimit = await checkRateLimit(`webhook:razorpay:ip:${ip}`, {
    limit: 120,
    windowSeconds: 60,
  });
  if (!webhookLimit.allowed) {
    const err = buildRateLimitErrorResponse(webhookLimit, "Webhook rate limit exceeded");
    return NextResponse.json(err.body, { status: err.status, headers: err.headers });
  }

  const bodyText = await req.text();
  if (!bodyText) {
    return NextResponse.json({ error: "Empty webhook body" }, { status: 400 });
  }

  let payload: any;
  try {
    payload = JSON.parse(bodyText);
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const eventType = typeof payload?.event === "string" ? payload.event : "";
  if (!eventType) {
    return NextResponse.json({ error: "Missing webhook event type" }, { status: 400 });
  }

  const paymentEntity = payload.payload?.payment?.entity;
  const orderEntity = payload.payload?.order?.entity;
  const subscriptionEntity = payload.payload?.subscription?.entity;
  const refundEntity = payload.payload?.refund?.entity;

  const gatewayOrderId: string | null = orderEntity?.id || paymentEntity?.order_id || null;
  // What our server wrote on the order wins over what came with the payment, which a browser can fill in
  let notes: Record<string, any> = {
    ...cleanNotes(refundEntity?.notes),
    ...cleanNotes(subscriptionEntity?.notes),
    ...cleanNotes(paymentEntity?.notes),
    ...cleanNotes(orderEntity?.notes),
  };
  // Razorpay does not copy an order's notes to its payment, so this event may not say what it is for.
  // Ask Razorpay, but only for a message that Razorpay really signed.
  const platformSecret = getWebhookSecret();
  const signedByPlatform = Boolean(platformSecret && verifyWebhookSignature(bodyText, signature, platformSecret));
  let trustedOrder = orderEntity as { amount?: unknown; notes?: unknown } | null | undefined;
  if (signedByPlatform && gatewayOrderId && !orderEntity && !notes.orderId && !notes.order_id) {
    trustedOrder = await fetchGatewayOrder(gatewayOrderId);
    notes = { ...notes, ...cleanNotes(trustedOrder?.notes) };
  }
  const orderedNote = (key: string) => (typeof notes[key] === "string" ? notes[key] : undefined);

  const notesTenantId = notes.tenantId || notes.tenant_id || null;
  const planSlug = notes.planSlug || notes.plan_slug || null;
  const isSubscriptionEvent =
    eventType.startsWith("subscription.") ||
    notes.type === "SUBSCRIPTION_MANUAL_RENEWAL" ||
    notes.type === "SUBSCRIPTION_PLAN_UPGRADE" ||
    Boolean(planSlug && !notes.orderId);

  // PHASE A: Read-only webhook_lookup to resolve authoritative tenant & secret
  const lookup = await withRlsTransaction(
    { accessMode: "webhook_lookup" },
    async (tx) => {
      let resolvedTenantId: string | null = notesTenantId;
      let order: any = null;
      let payment: any = null;
      let tenantMismatch = false;

      if (!isSubscriptionEvent) {
        const noteOrderId = notes.orderId || notes.order_id;
        const razorpayOrderId = orderEntity?.id || paymentEntity?.order_id;
        const razorpayPaymentId = refundEntity?.payment_id || paymentEntity?.id;

        if (eventType === "refund.processed" || eventType === "refund.created") {
          if (razorpayPaymentId) {
            payment = await tx.payment.findFirst({ where: { razorpayPaymentId } });
            if (payment?.tenantId) {
              if (notesTenantId && notesTenantId !== payment.tenantId) {
                tenantMismatch = true;
              } else {
                resolvedTenantId = payment.tenantId;
              }
            }
          }
        } else {
          if (noteOrderId) {
            order = await tx.order.findUnique({
              where: { id: noteOrderId },
              include: { tenant: { select: { currency: true } } },
            });
          }
          if (!order && razorpayOrderId) {
            const attempt = await tx.paymentAttempt.findFirst({
              where: { razorpayOrderId },
              include: { order: { include: { tenant: { select: { currency: true } } } } },
            });
            order = attempt?.order || null;
          }
          if (order) {
            if (notesTenantId && notesTenantId !== order.tenantId) {
              tenantMismatch = true;
            } else {
              resolvedTenantId = order.tenantId;
            }
          }
        }
      }

      const tenantGateway =
        !isSubscriptionEvent && resolvedTenantId && !tenantMismatch
          ? await tx.tenantPaymentGatewayConfig.findUnique({
              where: { tenantId: resolvedTenantId },
            })
          : null;

      return { resolvedTenantId, order, payment, tenantGateway, tenantMismatch };
    }
  );

  if (lookup.tenantMismatch) {
    return NextResponse.json({ error: "Webhook tenant mismatch" }, { status: 403 });
  }

  let tenantId = lookup.resolvedTenantId;
  const preloadedOrder = lookup.order;
  const preloadedPayment = lookup.payment;

  // 1. Mandatory Webhook Secret & Raw-Body HMAC-SHA256 Verification
  let webhookSecretToVerify = getWebhookSecret();
  if (!isSubscriptionEvent && tenantId && lookup.tenantGateway) {
    if (lookup.tenantGateway.provider === "RAZORPAY" && lookup.tenantGateway.webhookSecretEncrypted) {
      const decryptedTenantSecret = decryptSecret(lookup.tenantGateway.webhookSecretEncrypted);
      if (!decryptedTenantSecret) {
        return NextResponse.json(
          { error: "Tenant webhook secret cannot be decrypted" },
          { status: 500 }
        );
      }
      webhookSecretToVerify = decryptedTenantSecret;
    }
  }

  if (!webhookSecretToVerify) {
    return NextResponse.json(
      { error: "Webhook verification secret is not configured" },
      { status: 500 }
    );
  }

  const signatureVerified = verifyWebhookSignature(bodyText, signature, webhookSecretToVerify);
  if (!signatureVerified) {
    return NextResponse.json(
      { error: "Invalid webhook HMAC signature" },
      { status: 401 }
    );
  }

  // Someone who paid for their first plan has no restaurant yet, and may have closed the browser
  if (
    !tenantId &&
    isSubscriptionEvent &&
    (eventType === "payment.captured" || eventType === "order.paid") &&
    paymentEntity?.id &&
    gatewayOrderId &&
    trustedOrder &&
    orderedNote("userId")
  ) {
    const buyerId = orderedNote("userId")!;
    try {
      const settled = await settleOrderForOwner({
        userId: buyerId,
        order: {
          id: gatewayOrderId,
          amount: Number(trustedOrder.amount),
          currency: "INR",
          status: "paid",
          notes: cleanNotes(trustedOrder.notes),
        },
        payment: {
          id: String(paymentEntity.id),
          amount: Number(paymentEntity.amount),
          currency: String(paymentEntity.currency || "").toUpperCase(),
        },
        resolveTenantId: () => resolveTenantId(buyerId, undefined, { skipCache: true }),
      });
      return NextResponse.json({ ok: true, processed: true, deduped: settled.deduped });
    } catch (err: any) {
      console.error("Webhook could not start a new customer's plan:", gatewayOrderId, err?.message || err);
      return NextResponse.json({ ok: false, error: "Webhook processing failed" }, { status: err?.statusCode ?? 500 });
    }
  }

  // The order of a first plan was opened before the restaurant existed, so a refund names only the buyer
  const orderBuyerId = cleanNotes(trustedOrder?.notes).userId;
  if (!tenantId && isSubscriptionEvent && eventType.startsWith("refund.") && typeof orderBuyerId === "string" && orderBuyerId) {
    tenantId = await resolveTenantId(orderBuyerId, undefined, { skipCache: true });
  }

  if (!tenantId) {
    // Razorpay repeats a refused message for a day and then switches the whole webhook off, so refuse
    // only what may still succeed or needs a person: money that came in for something of ours.
    const moneyIn = eventType === "payment.captured" || eventType === "order.paid";
    if (moneyIn && gatewayOrderId && !trustedOrder) {
      return NextResponse.json({ error: "Order could not be read from Razorpay yet" }, { status: 503 });
    }
    const isOurs = [notes.orderId, notes.order_id, notesTenantId, planSlug, notes.userId].some(Boolean);
    if (moneyIn && isOurs) {
      return NextResponse.json(
        { error: "Unable to resolve target tenant for webhook event" },
        { status: 400 }
      );
    }
    return NextResponse.json({ ok: true, ignored: true });
  }

  // 2. Deterministic Durable Event ID Deduplication
  const headerEventId = req.headers.get("x-razorpay-event-id")?.trim();
  const primaryId =
    (eventType.startsWith("refund.") && refundEntity?.id) ||
    paymentEntity?.id ||
    orderEntity?.id ||
    subscriptionEntity?.id ||
    refundEntity?.id ||
    crypto.createHash("sha256").update(bodyText).digest("hex").slice(0, 24);
  const eventId = headerEventId || `${eventType}:${primaryId}`;
  const now = new Date();
  const systemRlsCtx = { tenantId, accessMode: "webhook_system" as const };

  // PHASE B: Tenant-pinned webhook_system execution
  try {
    const outcome = await withRlsTransaction(systemRlsCtx, async (tx) => {
      const existingEvent = await tx.webhookEvent.findUnique({ where: { eventId } });
      if (existingEvent && (existingEvent.processed || existingEvent.status === "PROCESSED" || existingEvent.status === "DEDUPED")) {
        return { deduped: true as const, processed: existingEvent.processed };
      }

      const webhookRecord = existingEvent
        ? await tx.webhookEvent.update({
            where: { id: existingEvent.id },
            data: { status: "PENDING", attempts: { increment: 1 }, payloadJson: bodyText },
          })
        : await tx.webhookEvent.create({
        data: {
          provider: "RAZORPAY",
          eventId,
          eventType,
          tenantId,
          payloadJson: bodyText,
          processed: false,
          status: "PENDING",
          attempts: 1,
        },
      });

      let settledOrder: { id: string; tenantId: string; outletId: string } | null = null;
      if (isSubscriptionEvent) {
        if (
          eventType === "payment.captured" ||
          eventType === "order.paid" ||
          eventType === "subscription.activated" ||
          eventType === "subscription.charged"
        ) {
          const paymentId = paymentEntity?.id || primaryId;
          const amountPaise = Number(paymentEntity?.amount || orderEntity?.amount_paid || 0);
          const currency = String(paymentEntity?.currency || orderEntity?.currency || "INR").toUpperCase();
          const billingCycle = String(notes.billingCycle || "MONTHLY").toUpperCase() === "ANNUAL" ? "ANNUAL" : "MONTHLY";
          const outletCount = Math.max(1, parseInt(String(notes.outletCount || "1"), 10) || 1);

          // Deduplicate already-settled payments BEFORE coupon/price re-evaluation so companion events
          // (e.g. order.paid arriving after payment.captured consumed a perTenantLimit=1 coupon) return 200 DEDUPED.
          const settlementLockId = `sub_settle:${paymentId}`;
          const existingLock = await tx.webhookEvent.findUnique({ where: { eventId: settlementLockId } });
          const dupPay = await tx.subscriptionPayment.findFirst({
            where: {
              OR: [{ providerPaymentId: paymentId }, { razorpayPaymentId: paymentId }],
              status: "COMPLETED",
            },
          });

          if (existingLock || dupPay) {
            await tx.webhookEvent.update({
              where: { id: webhookRecord.id },
              data: { processed: true, status: "DEDUPED", processedAt: now },
            });
            return { deduped: true as const, processed: true };
          }

          if (planSlug) {
            await settleTenantPayment(tx, {
              tenantId,
              planSlug,
              billingCycle,
              outletCount,
              coupon: orderedNote("coupon"),
              amountPaise,
              currency,
              agreedPaise: agreedAmountPaise(trustedOrder),
              paymentId,
              orderId: gatewayOrderId,
              source: "webhook",
              now,
              payloadJson: bodyText,
              auditMeta: { eventId },
            });
          }
        } else if (eventType === "payment.failed" || eventType === "subscription.halted") {
          const failedOrderId = paymentEntity?.order_id || orderEntity?.id || null;
          const failedPaymentId = paymentEntity?.id || null;
          const failedSubRazorpayId = subscriptionEntity?.id || null;

          const subPayment = failedOrderId
            ? await tx.subscriptionPayment.findFirst({
                where: {
                  tenantId,
                  OR: [
                    { razorpayOrderId: failedOrderId },
                    { providerPaymentId: failedOrderId },
                  ],
                },
                orderBy: { createdAt: "desc" },
              })
            : null;

          let targetSub = subPayment?.subscriptionId
            ? await tx.subscription.findFirst({
                where: { id: subPayment.subscriptionId, tenantId },
              })
            : null;

          if (!targetSub && eventType === "subscription.halted" && failedSubRazorpayId) {
            targetSub = await tx.subscription.findFirst({
              where: { tenantId, razorpaySubscriptionId: failedSubRazorpayId },
            });
          }

          if (subPayment && subPayment.status === "PENDING") {
            await tx.subscriptionPayment.update({
              where: { id: subPayment.id },
              data: {
                status: "FAILED",
                razorpayPaymentId: failedPaymentId || subPayment.razorpayPaymentId,
                failureReason:
                  paymentEntity?.error_description ||
                  paymentEntity?.error_reason ||
                  "Payment failed",
              },
            });
          }

          // Never downgrade an unrelated subscription, an already-completed payment,
          // or an active paid subscription whose current period has not expired.
          if (targetSub && subPayment?.status !== "COMPLETED") {
            const isPaidUnexpiredActive =
              targetSub.status === "ACTIVE" &&
              targetSub.currentPeriodEnd > now &&
              eventType === "payment.failed";
            // A failed attempt changes nothing for a plan that was never paid or has already ended
            const hasNothingToLose = ["PENDING", "EXPIRED", "CANCELLED"].includes(targetSub.status);

            if (!isPaidUnexpiredActive && !hasNothingToLose) {
              await tx.subscription.update({
                where: { id: targetSub.id },
                data: { status: "PAST_DUE" },
              });
            }
          }
        } else if (
          eventType === "subscription.cancelled" ||
          eventType === "subscription.completed"
        ) {
          // Only the plan this mandate belongs to: a plan paid for separately must not end with it
          const sub = subscriptionEntity?.id
            ? await tx.subscription.findFirst({
                where: { tenantId, status: "ACTIVE", razorpaySubscriptionId: subscriptionEntity.id },
              })
            : null;
          if (sub) {
            await tx.subscription.update({
              where: { id: sub.id },
              data: { status: "CANCELLED", cancelledAt: now },
            });
          }
        } else if ((eventType === "refund.processed" || eventType === "refund.created") && refundEntity?.payment_id) {
          // Recorded for the accounts. Whether the plan also ends is a decision for Platform Admin.
          const refunded = await tx.subscriptionPayment.findFirst({
            where: {
              tenantId,
              OR: [{ razorpayPaymentId: refundEntity.payment_id }, { providerPaymentId: refundEntity.payment_id }],
            },
          });
          if (refunded && eventType === "refund.processed") {
            const totalRefunded = Number(paymentEntity?.amount_refunded || refundEntity.amount || 0);
            await tx.subscriptionPayment.update({
              where: { id: refunded.id },
              data: { status: totalRefunded >= refunded.amountPaise ? "REFUNDED" : "PARTIALLY_REFUNDED" },
            });
            await tx.auditLog.create({
              data: {
                tenantId,
                action: "SUBSCRIPTION_PAYMENT_REFUNDED",
                entity: "SubscriptionPayment",
                entityId: refunded.id,
                metadataJson: JSON.stringify({ refundId: refundEntity.id, amountPaise: Number(refundEntity.amount || 0), totalRefunded }),
              },
            });
          }
        }
      } else {
        // SYSTEM B: RESTAURANT CUSTOMER ORDERS & PAYMENTS
        if (eventType === "payment.captured" || eventType === "order.paid") {
          const paymentId = paymentEntity?.id || primaryId;
          const amountPaise = Number(paymentEntity?.amount || orderEntity?.amount_paid || 0);
          const currency = String(paymentEntity?.currency || orderEntity?.currency || "INR").toUpperCase();
          const razorpayOrderId = orderEntity?.id || paymentEntity?.order_id;
          const order = preloadedOrder;

          if (order && order.tenantId === tenantId) {
            const expectedCurrency = (order.tenant?.currency || "INR").toUpperCase();
            if (currency !== expectedCurrency || amountPaise !== order.totalPaise) {
              const mismatchErr = new Error("Order payment amount or currency mismatch");
              (mismatchErr as any).statusCode = 400;
              throw mismatchErr;
            }

            await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${order.id} FOR UPDATE`;
            const dupPay = await tx.payment.findFirst({
              where: { razorpayPaymentId: paymentId },
            });
            if (!dupPay) {
              const claimed = await tx.order.updateMany({
                where: { id: order.id, tenantId, isPaid: false },
                data: {
                  isPaid: true,
                  status: "BILLED",
                  paidAt: now,
                  billClosedAt: now,
                },
              });
              if (claimed.count > 0) settledOrder = order;
              // Money that arrives after the bill was settled another way is still recorded, so it
              // shows as a difference in reconciliation and can be refunded.
              if (razorpayOrderId) {
                await tx.paymentAttempt.updateMany({
                  where: { razorpayOrderId, orderId: order.id },
                  data: {
                    status: "CAPTURED",
                    razorpayPaymentId: paymentId,
                    verifiedAt: now,
                  },
                });
              }

              await tx.payment.create({
                data: {
                  orderId: order.id,
                  tenantId: order.tenantId,
                  outletId: order.outletId,
                  method: "RAZORPAY_ONLINE",
                  amountPaise,
                  status: "COMPLETED",
                  isGatewayConfirmed: true,
                  razorpayPaymentId: paymentId,
                  reference: paymentId,
                },
              });
            }
          }
        } else if (eventType === "payment.failed") {
          const razorpayOrderId = orderEntity?.id || paymentEntity?.order_id;
          if (razorpayOrderId) {
            await tx.paymentAttempt.updateMany({
              where: { razorpayOrderId, tenantId },
              data: {
                status: "FAILED",
                errorCode: paymentEntity?.error_code,
                errorMessage: paymentEntity?.error_description,
              },
            });
          }
        } else if (eventType === "refund.processed" || eventType === "refund.created") {
          const razorpayRefundId = refundEntity?.id || primaryId;
          const razorpayPaymentId = refundEntity?.payment_id || paymentEntity?.id;

          if (razorpayPaymentId && razorpayRefundId) {
            const payment =
              preloadedPayment ||
              (await tx.payment.findFirst({
                where: { razorpayPaymentId, tenantId },
              }));
            if (payment && payment.tenantId === tenantId) {
              const refundAmount = Number(refundEntity?.amount || payment.amountPaise);
              const pendingRefundId = refundEntity?.notes?.pendingRefundId;
              const existingRefund = await tx.paymentRefund.findFirst({
                where: pendingRefundId
                  ? { OR: [{ razorpayRefundId }, { id: String(pendingRefundId) }] }
                  : { razorpayRefundId },
              });
              if (existingRefund) {
                if (existingRefund.status !== "PROCESSED" || !existingRefund.razorpayRefundId) {
                  await tx.paymentRefund.update({
                    where: { id: existingRefund.id },
                    data: { status: "PROCESSED", amountPaise: refundAmount, razorpayRefundId },
                  });
                }
              } else {
                await tx.paymentRefund.create({
                  data: {
                    tenantId: payment.tenantId || tenantId,
                    paymentId: payment.id,
                    orderId: payment.orderId,
                    amountPaise: refundAmount,
                    reason: refundEntity?.notes?.reason || "Refund via Razorpay Webhook",
                    status: "PROCESSED",
                    razorpayRefundId,
                  },
                });
              }

              const processedRefunds = await tx.paymentRefund.findMany({
                where: { paymentId: payment.id, status: "PROCESSED" },
                select: { amountPaise: true },
              });
              const totalRefunded = processedRefunds.reduce((sum, r) => sum + r.amountPaise, 0);

              await tx.payment.update({
                where: { id: payment.id },
                data: {
                  status: totalRefunded >= payment.amountPaise ? "REFUNDED" : "PARTIALLY_REFUNDED",
                  refundedPaise: totalRefunded,
                },
              });
            }
          }
        }
      }

      await tx.webhookEvent.update({
        where: { id: webhookRecord.id },
        data: {
          processed: true,
          status: "PROCESSED",
          processedAt: now,
        },
      });

      return { deduped: false as const, settledOrder };
    });

    if (outcome.deduped) {
      return NextResponse.json({
        ok: true,
        deduped: true,
        eventId,
        processed: outcome.processed,
      });
    }

    appCache.delPrefix(`report_${tenantId}`);
    // The guest may have closed the page before it could report the payment
    if (outcome.settledOrder) await sendBillAfterOnlinePayment(outcome.settledOrder, req.nextUrl.origin);
    return NextResponse.json({ ok: true, eventId, processed: true });
  } catch (err: any) {
    if (err?.code === "P2002") {
      return NextResponse.json({ ok: true, deduped: true, eventId });
    }
    console.error("Webhook processing error:", eventId, err?.message || err);

    await withRlsTransaction(systemRlsCtx, async (tx) => {
      const existing = await tx.webhookEvent.findUnique({ where: { eventId } });
      if (existing) {
        await tx.webhookEvent.update({
          where: { id: existing.id },
          data: {
            processed: false,
            status: "FAILED",
            error: String(err?.message || "Webhook processing failed").slice(0, 500),
          },
        });
      } else {
        await tx.webhookEvent.create({
          data: {
            provider: "RAZORPAY",
            eventId,
            eventType,
            tenantId,
            payloadJson: bodyText,
            processed: false,
            status: "FAILED",
            error: String(err?.message || "Webhook processing failed").slice(0, 500),
            attempts: 1,
          },
        });
      }
    }).catch(() => {});

    const statusCode = typeof err?.statusCode === "number" ? err.statusCode : 500;
    return NextResponse.json(
      { ok: false, error: statusCode === 400 ? "Invalid webhook payment payload" : "Webhook processing failed", eventId },
      { status: statusCode }
    );
  }
}
