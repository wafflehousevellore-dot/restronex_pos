import assert from "node:assert/strict";
import { sanitizeInternalRedirectPath } from "../src/lib/redirect-safety";
import { calculatePlanChange } from "../src/lib/subscription";
import { calcOrderTotals } from "../src/lib/money";
import { encryptSecret, decryptSecret } from "../src/lib/encryption";

let passed = 0;

function check(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`PASS: ${name}`);
}

check("Redirect sanitizer blocks external URLs, protocol-relative, and XSS payloads", () => {
  assert.equal(
    sanitizeInternalRedirectPath("https://evil.example/steal", {
      allowedPrefixes: ["/app"],
      fallback: "/app/dashboard",
    }),
    "/app/dashboard"
  );
  assert.equal(
    sanitizeInternalRedirectPath("//evil.example/steal", {
      allowedPrefixes: ["/app"],
      fallback: "/app/dashboard",
    }),
    "/app/dashboard"
  );
  assert.equal(
    sanitizeInternalRedirectPath('/app/dashboard";alert(1);//', {
      allowedPrefixes: ["/app"],
      fallback: "/app/dashboard",
    }),
    "/app/dashboard%22;alert(1);//"
  );
  assert.equal(
    sanitizeInternalRedirectPath("javascript:alert(1)", {
      allowedPrefixes: ["/app"],
      fallback: "/app/dashboard",
    }),
    "/app/dashboard"
  );
  assert.equal(
    sanitizeInternalRedirectPath("/app/orders?status=PENDING", {
      allowedPrefixes: ["/app"],
      fallback: "/app/dashboard",
    }),
    "/app/orders?status=PENDING"
  );
});

check("calculatePlanChange handles cross-cycle upgrade & downgrade accurately", () => {
  // Starter ANNUAL (99000) -> Business MONTHLY (29900): remaining annual credit exceeds monthly charge -> not an upgrade
  const annualToMonthly = calculatePlanChange({
    currentPlanPriceMonthlyPaise: 9900,
    newPlanPriceMonthlyPaise: 29900,
    currentPlanPriceAnnualPaise: 99000,
    newPlanPriceAnnualPaise: 299000,
    currentBillingCycle: "ANNUAL",
    billingCycle: "MONTHLY",
    daysRemainingInPeriod: 365,
    totalDaysInPeriod: 365,
  });
  assert.equal(annualToMonthly.isUpgrade, false);
  assert.equal(annualToMonthly.payablePaise, 0);

  // Business MONTHLY (29900) -> Starter ANNUAL (99000): new annual total > current monthly total -> upgrade
  const monthlyToAnnual = calculatePlanChange({
    currentPlanPriceMonthlyPaise: 29900,
    newPlanPriceMonthlyPaise: 9900,
    currentPlanPriceAnnualPaise: 299000,
    newPlanPriceAnnualPaise: 99000,
    currentBillingCycle: "MONTHLY",
    billingCycle: "ANNUAL",
    daysRemainingInPeriod: 15,
    totalDaysInPeriod: 30,
  });
  assert.equal(monthlyToAnnual.isUpgrade, true);
  assert.equal(monthlyToAnnual.proratedCreditPaise, 14950);
  assert.equal(monthlyToAnnual.newPlanChargePaise, 49500);
  assert.equal(monthlyToAnnual.payablePaise, 34550);
});

check("calcOrderTotals computes exact integer paise totals and clamps discount", () => {
  const res = calcOrderTotals({
    lineTotalsPaise: [12500, 7500],
    discountPaise: 50000,
    taxRateBps: 1800,
    serviceChargeBps: 0,
  });
  assert.equal(res.subtotal, 20000);
  assert.equal(res.afterDiscount, 0);
  assert.equal(res.tax, 0);
  assert.equal(res.total, 0);

  const normal = calcOrderTotals({
    lineTotalsPaise: [10000, 5000],
    discountPaise: 1000,
    taxRateBps: 1800,
    serviceChargeBps: 500,
  });
  assert.equal(normal.subtotal, 15000);
  assert.equal(normal.afterDiscount, 14000);
  assert.equal(normal.tax, 2520);
  assert.equal(normal.service, 700);
  assert.equal(normal.total, 17220);
});

check("encryptSecret / decryptSecret roundtrips SMS credentials safely", () => {
  const raw = "fast2sms_live_secret_987654";
  const enc = encryptSecret(raw);
  assert.notEqual(enc, raw);
  assert.equal(decryptSecret(enc), raw);
});

console.log(`ALL ${passed}/${passed} REMEDIATION UNIT CHECKS PASSED`);
