import { NextRequest, NextResponse } from "next/server";
import crypto from "crypto";
import { clerkClient } from "@clerk/nextjs/server";
import { getSession, resolveTenantId, setActiveOrgId } from "@/lib/auth";
import { appCache } from "@/lib/cache";
import { GST_RATE_ERROR, splitGstPct } from "@/lib/money";
import { taxIdError } from "@/lib/tax-ids";
import { typedAddress } from "@/lib/outlet-address";
import { slugify } from "@/lib/utils";
import { getPrinterCompatibility } from "@/lib/thermal-printer";
import { getOrganizationMembership } from "@/lib/server-auth";
import { ensureSeedPlans } from "@/lib/seed";
import { ensureTenantDefaults, provisionTenantWithDefaults } from "@/lib/tenant-provisioning";
import { applyTransactionRlsContext, withRlsTransaction } from "@/lib/rls-context";
import { normalizeAssignableStaffRole } from "@/lib/permissions";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const { userId, clerkUserId, user } = await getSession();
  if (!userId || !user) {
    return NextResponse.json({ error: "Unauthenticated" }, { status: 401 });
  }

  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const { step } = body as { step: number };
  if (!step || step < 1 || step > 10) {
    return NextResponse.json({ error: "Invalid step number (1-10)" }, { status: 400 });
  }

  const requestedOrgCookie = req.cookies.get("restronex_org")?.value?.trim() || null;
  let tenantId: string | null = null;
  // A stale restronex_org cookie (tenant switched/deleted/membership removed)
  // must not permanently 403 onboarding: only honour the cookie when it still
  // resolves to an ACTIVE OWNER membership, otherwise fall through to the
  // authoritative resolveTenantId() chain (Clerk org > cookie > paid tenant).
  // Tenant isolation is preserved either way — the chosen tenant is always
  // re-verified as an ACTIVE OWNER membership below.
  if (requestedOrgCookie) {
    const cookieMembership = await getOrganizationMembership(userId, requestedOrgCookie, clerkUserId ?? null);
    if (cookieMembership?.role === "OWNER") {
      tenantId = cookieMembership.tenantId;
    }
  }
  if (!tenantId) {
    tenantId = await resolveTenantId(userId);
    if (tenantId) {
      const mem = await getOrganizationMembership(userId, tenantId, clerkUserId ?? null);
      if (!mem || mem.role !== "OWNER") {
        return NextResponse.json(
          { error: "Forbidden: only an active organization owner may modify onboarding" },
          { status: 403 }
        );
      }
      tenantId = mem.tenantId;
    }
  }
  if (!tenantId) {
    // Stale-cookie heal: resolveTenantId intentionally fails closed on an
    // unresolvable cookie/org. Fall back to the user's earliest ACTIVE OWNER
    // membership (verified in DB) rather than creating a duplicate tenant.
    const fallbackMem = await withRlsTransaction(
      { userId, clerkUserId: clerkUserId ?? null, accessMode: "tenant_discovery" },
      (tx) =>
        tx.membership.findFirst({
          where: { userId, role: "OWNER", status: "ACTIVE", tenant: { status: "ACTIVE" } },
          orderBy: { createdAt: "asc" },
          select: { tenantId: true },
        })
    ).catch(() => null);
    if (fallbackMem) tenantId = fallbackMem.tenantId;
  }

  if (!tenantId && step !== 1) {
    return NextResponse.json({ error: "Forbidden: active organization ownership required" }, { status: 403 });
  }

  // STEP 1: Business Information
  if (step === 1) {
    const { name, businessType, phone, email } = body;
    if (!name || !businessType) {
      return NextResponse.json({ error: "Business name and restaurant type are required" }, { status: 400 });
    }

    // Best-effort plan seeding for the canonical PENDING subscription record.
    await ensureSeedPlans({
      rlsContext: {
        userId,
        clerkUserId: clerkUserId ?? null,
        userEmail: user.email.toLowerCase(),
        accessMode: "signup_flow",
      },
    }).catch(() => undefined);

    let step1OutletId: string | null = null;
    if (!tenantId) {
      // Canonical provisioning: Step 1 can never create an incomplete tenant
      // without an outlet. The tenant is created together with its OWNER
      // membership, one default ACTIVE outlet, setting, tax configs, and a
      // non-entitled PENDING subscription (POS still requires paid checkout).
      const newTenantId = `ten_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
      const slug = slugify(name) + "-" + Math.random().toString(36).slice(2, 6);
      const provisioned = await withRlsTransaction(
        {
          userId,
          clerkUserId: clerkUserId ?? null,
          userEmail: user.email.toLowerCase(),
          tenantId: newTenantId,
          accessMode: "signup_flow",
        },
        async (tx) => {
          const result = await provisionTenantWithDefaults(tx, {
            tenantId: newTenantId,
            name,
            slug,
            businessType,
            email: email || user.email,
            phone: phone || "+91 90000 00000",
            country: "IN",
            timeZone: "Asia/Kolkata",
            currency: "INR",
            onboardingStep: 1,
            ownerUserId: userId,
            ensurePendingSubscription: true,
          });
          await applyTransactionRlsContext(tx, {
            userId,
            clerkUserId: clerkUserId ?? null,
            tenantId: result.tenant.id,
            accessMode: "tenant_member",
          });
          return result;
        }
      );
      step1OutletId = provisioned.outlet?.id ?? null;
      await setActiveOrgId(newTenantId);
      tenantId = newTenantId;
    } else {
      const existingTenantId = tenantId;
      step1OutletId = await withRlsTransaction(
        { userId, clerkUserId: clerkUserId ?? null, tenantId: existingTenantId, accessMode: "tenant_member" },
        async (tx) => {
          await tx.tenant.update({
            where: { id: existingTenantId },
            data: {
              name,
              businessType,
              email: email || user.email,
              phone: phone || "+91 90000 00000",
              onboardingStep: Math.max(1, body.currentStep || 1),
            },
          });
          // Idempotent heal: guarantee a default outlet/setting/tax configs
          // exist without duplicating or overwriting existing data.
          const defaults = await ensureTenantDefaults(tx, existingTenantId, {
            ensurePendingSubscription: true,
          });
          return defaults.outlet?.id ?? null;
        }
      );
      tenantId = existingTenantId;
    }

    return NextResponse.json({ ok: true, step: 1, tenantId, outletId: step1OutletId, nextStep: 2 });
  }

  if (!tenantId) {
    return NextResponse.json({ error: "Complete Step 1 to initialize your restaurant" }, { status: 400 });
  }

  const rlsCtx = {
    userId,
    tenantId,
    accessMode: "tenant_member" as const,
  };

  // STEP 2: Business Address
  if (step === 2) {
    const { address, city, state, pincode, country = "IN" } = body;
    if (!address || !city) {
      return NextResponse.json({ error: "Address and city are required" }, { status: 400 });
    }

    await withRlsTransaction(rlsCtx, async (tx) => {
      const before = await tx.tenant.findUnique({ where: { id: tenantId }, select: { address: true, city: true } });
      await tx.tenant.update({
        where: { id: tenantId },
        data: {
          address,
          city,
          state: state || null,
          pincode: pincode || null,
          country,
          onboardingStep: Math.max(2, body.currentStep || 2),
        },
      });

      // Bills print the outlet's address, so the first outlet follows this one until it is given its own
      const outlet = await tx.outlet.findFirst({
        where: { tenantId },
        orderBy: { createdAt: "asc" },
        select: { id: true, address: true, city: true },
      });
      const own = outlet && typedAddress(outlet.address);
      if (outlet && (!own || (outlet.address === before?.address && outlet.city === before?.city))) {
        await tx.outlet.update({ where: { id: outlet.id }, data: { address, city } });
      }
    });

    return NextResponse.json({ ok: true, step: 2, nextStep: 3 });
  }

  // STEP 3: Outlet Setup
  if (step === 3) {
    const { outletName, outletAddress, outletCity, outletPhone, serviceModes, openingHours } = body;
    const step3Res = await withRlsTransaction(rlsCtx, async (tx) => {
      const tenant = await tx.tenant.findUnique({ where: { id: tenantId } });
      if (!tenant) return { notFound: true as const, outletId: null };

      const finalName = outletName || `${tenant.name} — Main Branch`;
      const finalPhone = outletPhone || tenant.phone;
      const finalModes = Array.isArray(serviceModes)
        ? serviceModes.join(",")
        : serviceModes || "DINE_IN,TAKEAWAY,DELIVERY";

      const existingOutlet = await tx.outlet.findFirst({ where: { tenantId } });
      const finalAddress = typedAddress(outletAddress) || typedAddress(existingOutlet?.address) || typedAddress(tenant.address);
      const finalCity = typedAddress(outletCity) || typedAddress(existingOutlet?.city) || typedAddress(tenant.city);
      let outletId = existingOutlet?.id || null;

      if (existingOutlet) {
        await tx.outlet.update({
          where: { id: existingOutlet.id },
          data: {
            name: finalName,
            address: finalAddress,
            city: finalCity,
            phone: finalPhone,
            serviceModes: finalModes,
            openingHours: openingHours || "10:00 AM - 11:00 PM",
          },
        });
      } else {
        const slug = "outlet-" + Math.random().toString(36).slice(2, 8);
        const newOutlet = await tx.outlet.create({
          data: {
            tenantId,
            name: finalName,
            slug,
            address: finalAddress,
            city: finalCity,
            phone: finalPhone,
            serviceModes: finalModes,
            openingHours: openingHours || "10:00 AM - 11:00 PM",
          },
        });
        outletId = newOutlet.id;
      }

      await tx.tenant.update({
        where: { id: tenantId },
        data: { onboardingStep: Math.max(3, body.currentStep || 3) },
      });

      return { notFound: false as const, outletId };
    });

    if (step3Res.notFound) return NextResponse.json({ error: "Tenant not found" }, { status: 404 });
    return NextResponse.json({ ok: true, step: 3, outletId: step3Res.outletId, nextStep: 4 });
  }

  // STEP 4: Tax and Billing Settings
  if (step === 4) {
    const gstNumber = String(body.gstNumber ?? "").replace(/\s/g, "").toUpperCase();
    const fssaiNumber = String(body.fssaiNumber ?? "").replace(/\s/g, "");
    const idProblem = taxIdError(gstNumber, fssaiNumber);
    if (idProblem) return NextResponse.json({ error: idProblem }, { status: 400 });
    const { receiptHeader, receiptFooter, serviceChargePct, cgstRate = 900, sgstRate = 900 } = body;
    // The wizard sends one GST percentage; the two separate rates are what older open pages still send
    const gst = body.gstPct === undefined ? null : splitGstPct(body.gstPct);
    if (body.gstPct !== undefined && !gst) return NextResponse.json({ error: GST_RATE_ERROR }, { status: 400 });

    await withRlsTransaction(rlsCtx, async (tx) => {
      await tx.restaurantSetting.upsert({
        where: { tenantId },
        create: {
          tenantId,
          gstNumber: gstNumber || null,
          fssaiNumber: fssaiNumber || null,
          receiptHeader: receiptHeader || null,
          receiptFooter: receiptFooter || "Thank you for dining with us!",
          serviceChargePct: Number(serviceChargePct) || 0,
        },
        update: {
          gstNumber: gstNumber || null,
          fssaiNumber: fssaiNumber || null,
          receiptHeader: receiptHeader || null,
          receiptFooter: receiptFooter || "Thank you for dining with us!",
          serviceChargePct: Number(serviceChargePct) || 0,
        },
      });

      const resolvedCgst =
        cgstRate !== undefined && cgstRate !== null && Number.isFinite(Number(cgstRate))
          ? Math.max(0, Math.round(Number(cgstRate)))
          : 900;
      const resolvedSgst =
        sgstRate !== undefined && sgstRate !== null && Number.isFinite(Number(sgstRate))
          ? Math.max(0, Math.round(Number(sgstRate)))
          : 900;

      await tx.taxConfig.deleteMany({ where: { tenantId } });
      await tx.taxConfig.createMany({
        data: [
          { tenantId, name: "CGST", rateBps: gst ? gst.cgstBps : resolvedCgst, isActive: true },
          { tenantId, name: "SGST", rateBps: gst ? gst.sgstBps : resolvedSgst, isActive: true },
        ],
      });

      await tx.tenant.update({
        where: { id: tenantId },
        data: { onboardingStep: Math.max(4, body.currentStep || 4) },
      });
    });

    appCache.delPrefix("qr_table_");
    return NextResponse.json({ ok: true, step: 4, nextStep: 5 });
  }

  // STEP 5: Menu Setup
  if (step === 5) {
    const { categories } = body;
    await withRlsTransaction(rlsCtx, async (tx) => {
      if (Array.isArray(categories) && categories.length > 0) {
        // Idempotent retry safety: categories (case-insensitive by name) that
        // already exist are skipped entirely — including their items — so a
        // retried Step 5 save never duplicates menu categories or items.
        const preExistingCats = await tx.menuCategory.findMany({
          where: { tenantId },
          select: { id: true, name: true },
        });
        const knownNames = new Set(preExistingCats.map((c) => c.name.trim().toLowerCase()));
        for (const cat of categories) {
          if (!cat.name) continue;
          const catKey = String(cat.name).trim().toLowerCase();
          if (knownNames.has(catKey)) continue;
          knownNames.add(catKey);
          const slug = slugify(cat.name) + "-" + Math.random().toString(36).slice(2, 6);
          const createdCat = await tx.menuCategory.create({
            data: {
              tenantId,
              name: cat.name,
              slug,
              sortOrder: 0,
            },
          });

          if (Array.isArray(cat.items) && cat.items.length > 0) {
            await tx.menuItem.createMany({
              data: cat.items.map((it: any) => ({
                tenantId,
                categoryId: createdCat.id,
                name: it.name || "Special Dish",
                pricePaise: Math.round((Number(it.price) || 199) * 100),
                isVeg: it.isVeg !== false,
                description: it.description || null,
              })),
            });
          }
        }
      } else {
        const existingCats = await tx.menuCategory.findMany({ where: { tenantId } });
        if (existingCats.length === 0) {
          const c1 = await tx.menuCategory.create({
            data: { tenantId, name: "Signature Dishes", slug: "sig-" + Math.random().toString(36).slice(2, 6) },
          });
          const c2 = await tx.menuCategory.create({
            data: { tenantId, name: "Beverages", slug: "bev-" + Math.random().toString(36).slice(2, 6) },
          });
          await tx.menuItem.createMany({
            data: [
              { tenantId, categoryId: c1.id, name: "Chef's Special Pizza", pricePaise: 34900, isVeg: true, description: "Fresh mozzarella, basil, hand-tossed" },
              { tenantId, categoryId: c1.id, name: "Grilled Herb Sandwich", pricePaise: 21900, isVeg: true, description: "Crispy grilled sourdough with herbs" },
              { tenantId, categoryId: c2.id, name: "Artisan Cold Brew", pricePaise: 16900, isVeg: true, description: "Steeped for 18 hours" },
              { tenantId, categoryId: c2.id, name: "Fresh Mint Lemonade", pricePaise: 11900, isVeg: true, description: "Fresh lime, mint leaves, crushed ice" },
            ],
          });
        }
      }

      await tx.tenant.update({
        where: { id: tenantId },
        data: { onboardingStep: Math.max(5, body.currentStep || 5) },
      });
    });

    return NextResponse.json({ ok: true, step: 5, nextStep: 6 });
  }

  // STEP 6: Staff Setup (creates membership + StaffInvitation + dispatches Clerk invite)
  if (step === 6) {
    const { staffList } = body;
    const host =
      req.headers.get("x-forwarded-host") ||
      req.headers.get("host") ||
      req.nextUrl.host ||
      "www.restronexpos.com";
    const proto =
      req.headers.get("x-forwarded-proto") ||
      (host.startsWith("localhost") || host.startsWith("127.0.0.1") ? "http" : "https");

    const { tenantClerkOrgId, inviteRecords } = await withRlsTransaction(rlsCtx, async (tx) => {
      const tenant = await tx.tenant.findUnique({
        where: { id: tenantId },
        select: { clerkOrgId: true },
      });
      const defaultOutlet = await tx.outlet.findFirst({
        where: { tenantId, status: "ACTIVE" },
        orderBy: { createdAt: "asc" },
        select: { id: true },
      });

      const pendingInvites: Array<{
        email: string;
        role: string;
        rawToken: string;
        shouldSendClerkInvite: boolean;
      }> = [];

      if (Array.isArray(staffList) && staffList.length > 0) {
        const seenEmails = new Set<string>();
        for (const st of staffList) {
          const normalizedEmail =
            typeof st?.email === "string" ? st.email.trim().toLowerCase() : "";
          if (!normalizedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
            continue;
          }
          if (seenEmails.has(normalizedEmail)) continue;
          seenEmails.add(normalizedEmail);

          // Only roles with a permission set may be stored; "Manager"/"Kitchen Chef" previously saved
          // OUTLET_MANAGER/KITCHEN, which have no permissions and locked those staff out.
          const safeRole = normalizeAssignableStaffRole(st.role);
          const cleanName =
            typeof st?.name === "string" && st.name.trim()
              ? st.name.trim().slice(0, 100)
              : normalizedEmail.split("@")[0];

          await applyTransactionRlsContext(tx, {
            userEmail: normalizedEmail,
            accessMode: "signup_flow",
          });
          let staffUser = await tx.user.findUnique({ where: { email: normalizedEmail } });
          if (!staffUser) {
            staffUser = await tx.user.create({
              data: {
                email: normalizedEmail,
                name: cleanName,
                role: safeRole,
                isPlatformAdmin: false,
              },
            });
          }

          await applyTransactionRlsContext(tx, rlsCtx);
          const existingMem = await tx.membership.findUnique({
            where: { userId_tenantId: { userId: staffUser.id, tenantId } },
          });

          // Never downgrade the active owner if they enter their own email in Step 6
          if (existingMem?.role === "OWNER" || staffUser.id === userId) {
            continue;
          }

          await tx.membership.upsert({
            where: { userId_tenantId: { userId: staffUser.id, tenantId } },
            create: {
              userId: staffUser.id,
              tenantId,
              role: safeRole,
            },
            update: { role: safeRole },
          });

          // Generate a single-use StaffInvitation when the staff member has not linked a login yet
          // or is being newly added to this restaurant (self-signup is disabled on Staff Portal).
          if (!staffUser.clerkId || !existingMem) {
            const now = new Date();
            const existingInvite = await tx.staffInvitation.findFirst({
              where: {
                tenantId,
                email: normalizedEmail,
                acceptedAt: null,
                revokedAt: null,
                expiresAt: { gt: now },
              },
              orderBy: { createdAt: "desc" },
            });

            if (existingInvite?.rawToken) {
              if (existingInvite.role !== safeRole || existingInvite.fullName !== cleanName) {
                await tx.staffInvitation.update({
                  where: { id: existingInvite.id },
                  data: { role: safeRole, fullName: cleanName },
                });
              }
              pendingInvites.push({
                email: normalizedEmail,
                role: safeRole,
                rawToken: existingInvite.rawToken,
                shouldSendClerkInvite: false,
              });
            } else {
              const rawToken = crypto.randomBytes(32).toString("hex");
              const tokenHash = crypto.createHash("sha256").update(rawToken).digest("hex");
              const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
              const createdInvite = await tx.staffInvitation.create({
                data: {
                  tenantId,
                  email: normalizedEmail,
                  fullName: cleanName,
                  role: safeRole,
                  outletId: defaultOutlet?.id ?? null,
                  tokenHash,
                  rawToken,
                  invitedBy: userId,
                  expiresAt,
                },
              });
              await tx.auditLog.create({
                data: {
                  tenantId,
                  userId,
                  action: "STAFF_INVITATION_SENT",
                  entity: "StaffInvitation",
                  entityId: createdInvite.id,
                  metadataJson: JSON.stringify({
                    recipientEmail: normalizedEmail,
                    role: safeRole,
                    source: "onboarding_step_6",
                  }),
                },
              });
              pendingInvites.push({
                email: normalizedEmail,
                role: safeRole,
                rawToken,
                shouldSendClerkInvite: true,
              });
            }
          }
        }
      }

      await tx.tenant.update({
        where: { id: tenantId },
        data: { onboardingStep: Math.max(6, body.currentStep || 6) },
      });

      return { tenantClerkOrgId: tenant?.clerkOrgId ?? null, inviteRecords: pendingInvites };
    });

    // Dispatch Clerk invitation emails best-effort outside DB transaction
    const invitations = await Promise.all(
      inviteRecords.map(async (inv) => {
        const inviteUrl = `${proto}://${host}/staff/accept-invitation/${inv.rawToken}`;
        let emailSent = false;
        if (inv.shouldSendClerkInvite) {
          try {
            const client = await clerkClient();
            await client.invitations.createInvitation({
              emailAddress: inv.email,
              redirectUrl: inviteUrl,
              ignoreExisting: true,
            });
            emailSent = true;
          } catch (clerkErr: any) {
            console.warn(
              "[Onboarding Step 6] Clerk invitation dispatch notice:",
              clerkErr?.errors || clerkErr?.message
            );
          }

          if (tenantClerkOrgId) {
            try {
              const client = await clerkClient();
              await client.organizations.createOrganizationInvitation({
                organizationId: tenantClerkOrgId,
                emailAddress: inv.email,
                role: "org:member",
                redirectUrl: inviteUrl,
              });
            } catch (orgErr: any) {
              console.warn(
                "[Onboarding Step 6] Clerk org invitation notice:",
                orgErr?.errors || orgErr?.message
              );
            }
          }
        }
        return { email: inv.email, role: inv.role, inviteUrl, emailSent };
      })
    );

    return NextResponse.json({ ok: true, step: 6, nextStep: 7, invitations });
  }

  // STEP 7: Connect WhatsApp Business (Optional via Meta Embedded Signup — never manual API credentials)
  if (step === 7) {
    const {
      skip = false,
      autoSendWhatsAppInvoice = true,
      sendPdfTaxInvoice = true,
      sendPaymentConfirmation = true,
      sendOrderConfirmation = false,
    } = body;

    await withRlsTransaction(rlsCtx, async (tx) => {
      if (skip) {
        await tx.restaurantSetting.upsert({
          where: { tenantId },
          create: {
            tenantId,
            whatsappOnboardingSkipped: true,
            whatsappConnectionStatus: "NOT_CONFIGURED",
            autoSendWhatsAppInvoice: false,
          },
          update: {
            whatsappOnboardingSkipped: true,
          },
        });
      } else {
        await tx.restaurantSetting.upsert({
          where: { tenantId },
          create: {
            tenantId,
            autoSendWhatsAppInvoice: Boolean(autoSendWhatsAppInvoice),
            whatsappSendPdfTaxInvoice: Boolean(sendPdfTaxInvoice),
            whatsappSendPaymentConfirm: Boolean(sendPaymentConfirmation),
            whatsappSendOrderConfirm: Boolean(sendOrderConfirmation),
            whatsappOnboardingSkipped: false,
          },
          update: {
            autoSendWhatsAppInvoice: Boolean(autoSendWhatsAppInvoice),
            whatsappSendPdfTaxInvoice: Boolean(sendPdfTaxInvoice),
            whatsappSendPaymentConfirm: Boolean(sendPaymentConfirmation),
            whatsappSendOrderConfirm: Boolean(sendOrderConfirmation),
            whatsappOnboardingSkipped: false,
          },
        });
      }

      await tx.tenant.update({
        where: { id: tenantId },
        data: { onboardingStep: Math.max(7, body.currentStep || 7) },
      });
    });

    return NextResponse.json({ ok: true, step: 7, skipped: Boolean(skip), nextStep: 8 });
  }

  // STEP 8: Connect Your Receipt Printer (Optional — supports confirmLaunch legacy alias cleanly)
  if (step === 8 && !body.confirmLaunch) {
    const {
      skip = false,
      outletId: explicitOutletId,
      printerName,
      printerType = "USB_THERMAL",
      paperWidth = "80mm",
      connectionString,
      bridgeUrl,
      isDefaultBilling = true,
      autoPrintBill = true,
    } = body;

    const step8Res = await withRlsTransaction(rlsCtx, async (tx) => {
      if (skip) {
        await tx.restaurantSetting.upsert({
          where: { tenantId },
          create: { tenantId, printerOnboardingSkipped: true },
          update: { printerOnboardingSkipped: true },
        });
      } else {
        const targetOutlet = explicitOutletId
          ? await tx.outlet.findFirst({ where: { id: explicitOutletId, tenantId } })
          : await tx.outlet.findFirst({ where: { tenantId }, orderBy: { createdAt: "asc" } });

        if (targetOutlet && printerName) {
          const pWidthStr = String(paperWidth) === "58mm" || Number(paperWidth) === 58 ? "58mm" : "80mm";
          const compat = getPrinterCompatibility(printerType);

          if (isDefaultBilling) {
            await tx.printerDevice.updateMany({
              where: { tenantId, outletId: targetOutlet.id, isDefaultBilling: true },
              data: { isDefaultBilling: false },
            });
          }

          const prn = await tx.printerDevice.upsert({
            where: { id: `prn_${targetOutlet.id}_billing` },
            create: {
              id: `prn_${targetOutlet.id}_billing`,
              tenantId,
              outletId: targetOutlet.id,
              name: String(printerName).trim(),
              type: printerType,
              paperWidth: pWidthStr,
              connectionString: connectionString?.trim() || null,
              bridgeUrl: bridgeUrl?.trim() || null,
              station: "BILLING",
              isDefaultBilling: Boolean(isDefaultBilling),
              autoPrintEnabled: Boolean(autoPrintBill),
              compatibilityNote: compat.limitationNote,
              status: "CONNECTED",
              lastActiveAt: new Date(),
            },
            update: {
              name: String(printerName).trim(),
              type: printerType,
              paperWidth: pWidthStr,
              connectionString: connectionString?.trim() || null,
              bridgeUrl: bridgeUrl?.trim() || null,
              isDefaultBilling: Boolean(isDefaultBilling),
              autoPrintEnabled: Boolean(autoPrintBill),
              compatibilityNote: compat.limitationNote,
              status: "CONNECTED",
              lastActiveAt: new Date(),
            },
          });

          await tx.restaurantSetting.upsert({
            where: { tenantId },
            create: {
              tenantId,
              autoPrintBill: Boolean(autoPrintBill),
              printerOnboardingSkipped: false,
            },
            update: {
              autoPrintBill: Boolean(autoPrintBill),
              printerOnboardingSkipped: false,
            },
          });

          await tx.tenant.update({
            where: { id: tenantId },
            data: { onboardingStep: Math.max(8, body.currentStep || 8) },
          });

          return { printerId: prn.id };
        }
      }

      await tx.tenant.update({
        where: { id: tenantId },
        data: { onboardingStep: Math.max(8, body.currentStep || 8) },
      });

      return { printerId: null };
    });

    return NextResponse.json({
      ok: true,
      step: 8,
      skipped: Boolean(skip),
      ...(step8Res.printerId ? { printerId: step8Res.printerId } : {}),
      nextStep: 9,
    });
  }

  // STEP 9: Tables & Kitchen Setup
  if (step === 9) {
    const { enableKOT = true, tableCount = 10, areaName = "Main Hall" } = body;
    await withRlsTransaction(rlsCtx, async (tx) => {
      const outlet = await tx.outlet.findFirst({ where: { tenantId } });

      const count = Math.max(1, Math.min(50, Number(tableCount) || 10));
      const existingTables = await tx.table.count({ where: { tenantId } });
      if (existingTables === 0 && outlet) {
        for (let i = 1; i <= count; i++) {
          await tx.table.create({
            data: {
              tenantId,
              outletId: outlet.id,
              number: `T${String(i).padStart(2, "0")}`,
              area: i <= 6 ? areaName : "AC Section",
              capacity: [2, 4, 4, 6][i % 4],
              status: "AVAILABLE",
            },
          });
        }
      }

      await tx.restaurantSetting.upsert({
        where: { tenantId },
        create: { tenantId, enableKOT: Boolean(enableKOT) },
        update: { enableKOT: Boolean(enableKOT) },
      });

      await tx.tenant.update({
        where: { id: tenantId },
        data: { onboardingStep: Math.max(9, body.currentStep || 9) },
      });
    });

    return NextResponse.json({ ok: true, step: 9, nextStep: 10 });
  }

  // STEP 10 (or legacy step 8 confirmLaunch): Final Review & Confirmation
  if (step === 10 || (step === 8 && body.confirmLaunch)) {
    const launchRes = await withRlsTransaction(rlsCtx, async (tx) => {
      const tenant = await tx.tenant.findUnique({ where: { id: tenantId } });
      const outletCount = await tx.outlet.count({ where: { tenantId } });
      const catCount = await tx.menuCategory.count({ where: { tenantId } });
      const itemCount = await tx.menuItem.count({ where: { tenantId } });

      if (!tenant?.name) {
        return { error: "Missing restaurant name in Step 1", status: 400 as const, updated: null };
      }
      if (outletCount === 0) {
        return { error: "Please configure at least one outlet in Step 3", status: 400 as const, updated: null };
      }
      if (catCount === 0 || itemCount === 0) {
        return { error: "Please add at least one menu category and item in Step 5", status: 400 as const, updated: null };
      }

      const wasAlreadyComplete = tenant.onboardingComplete;
      const updated = await tx.tenant.update({
        where: { id: tenantId },
        data: {
          onboardingStep: 9,
          onboardingComplete: true,
        },
      });

      // Idempotent: only record the completion audit event on first completion.
      if (!wasAlreadyComplete) {
        await tx.auditLog.create({
          data: {
            tenantId,
            userId,
            action: "ONBOARDING_COMPLETED",
            entity: "Tenant",
            entityId: tenantId,
            metadataJson: JSON.stringify({ completedAt: new Date() }),
          },
        });
      }

      return { error: null, status: 200 as const, updated };
    });

    if (launchRes.error || !launchRes.updated) {
      return NextResponse.json({ error: launchRes.error }, { status: launchRes.status });
    }

    return NextResponse.json({
      ok: true,
      step: 10,
      onboardingComplete: true,
      redirectTo: "/app/pos",
      message: `Congratulations! ${launchRes.updated.name} is now live and ready for POS service.`,
    });
  }

  return NextResponse.json({ error: "Unhandled step" }, { status: 400 });
}
