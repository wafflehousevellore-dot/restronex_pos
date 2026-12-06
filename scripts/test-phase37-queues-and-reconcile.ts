import assert from "node:assert/strict";
import { classifyPendingSubscriptionPayment } from "../src/lib/subscription-reconciliation";

const now = new Date("2026-12-06T12:00:00Z");
const oldDate = new Date("2026-12-05T08:00:00Z");
const freshDate = new Date("2026-12-06T11:30:00Z");

assert.equal(
  classifyPendingSubscriptionPayment(
    { id: "p1", tenantId: null, amountPaise: 23482, razorpayOrderId: null, createdAt: oldDate },
    null,
    now
  ),
  "ABANDONED_EXPIRED"
);

assert.equal(
  classifyPendingSubscriptionPayment(
    { id: "p2", tenantId: "t1", amountPaise: 23482, razorpayOrderId: "order_abc", createdAt: oldDate },
    { id: "order_abc", status: "paid", amount_paid: 23482 },
    now
  ),
  "PROVIDER_CONFIRMED_PAID"
);

assert.equal(
  classifyPendingSubscriptionPayment(
    { id: "p3", tenantId: "t1", amountPaise: 23482, razorpayOrderId: "order_abc", createdAt: freshDate },
    { id: "order_abc", status: "attempted", amount_paid: 0 },
    now
  ),
  "PROVIDER_ATTEMPTED_FAILED"
);

assert.equal(
  classifyPendingSubscriptionPayment(
    { id: "p4", tenantId: "t1", amountPaise: 23482, razorpayOrderId: "order_abc", createdAt: freshDate },
    { id: "order_abc", status: "created", amount_paid: 0 },
    now
  ),
  "AWAITING_PAYMENT"
);

assert.equal(
  classifyPendingSubscriptionPayment(
    { id: "p5", tenantId: "t1", amountPaise: 23482, razorpayOrderId: "order_abc", createdAt: oldDate },
    null,
    now
  ),
  "REQUIRES_MANUAL_RECONCILIATION"
);

console.log("ALL 5/5 SUBSCRIPTION RECONCILIATION TESTS PASSED");
