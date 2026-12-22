import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { verifyWebhook } from "@clerk/nextjs/webhooks";
import { applyTransactionRlsContext, withRlsTransaction } from "@/lib/rls-context";
import { provisionTenantWithDefaults } from "@/lib/tenant-provisioning";
import { decideClerkLink } from "@/lib/security/legacy-credentials";
import { clerkWebhookPrimaryEmail } from "@/lib/security/clerk-email";

function parseClerkTimestamp(raw: unknown): Date | null {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return new Date(raw > 1e12 ? raw : raw * 1000);
  }
  if (typeof raw === "string" && raw.trim()) {
    const parsed = new Date(raw);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  return null;
}

export async function POST(req: NextRequest) {
  let evt: any;
  try {
    evt = await verifyWebhook(req);
  } catch (err: any) {
    console.error("[clerk webhook] verification failed", err?.message);
    return NextResponse.json({ error: "Invalid webhook signature" }, { status: 401 });
  }

  const eventType = String(evt.type || "");
  const svixId = req.headers.get("svix-id")?.trim();
  const dataId = String(evt.data?.id || "");
  const eventId =
    svixId ||
    `clerk:${eventType}:${dataId || crypto.createHash("sha256").update(JSON.stringify(evt)).digest("hex").slice(0, 16)}`;
  const eventUpdatedAt = parseClerkTimestamp(evt.data?.updated_at ?? evt.timestamp);
  const now = new Date();

  try {
    // 1. Organization events -> Tenant sync
    if (eventType === "organization.created" || eventType === "organization.updated") {
      const org = evt.data as any;
      const orgId = String(org.id || "");
      const name = String(org.name || "My Restaurant");
      const slugBase = (org.slug as string) || name.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 40);

      const existingTenant = await withRlsTransaction(
        { accessMode: "webhook_lookup" },
        (tx) => tx.tenant.findUnique({ where: { clerkOrgId: orgId } })
      );

      const targetTenantId =
        existingTenant?.id ||
        `ten_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;

      const result = await withRlsTransaction(
        { tenantId: targetTenantId, accessMode: "webhook_system" },
        async (tx) => {
          const dup = await tx.webhookEvent.findUnique({ where: { eventId } });
          if (dup) return { deduped: true as const };

          await tx.webhookEvent.create({
            data: {
              provider: "CLERK",
              eventId,
              eventType,
              tenantId: targetTenantId,
              payloadJson: JSON.stringify(evt),
              processed: false,
              status: "PENDING",
              attempts: 1,
            },
          });

          const tenant = existingTenant
            ? await tx.tenant.findUnique({ where: { id: existingTenant.id } })
            : null;

          if (!tenant) {
            const slug = slugBase + "-" + Math.random().toString(36).slice(2, 6);
            const provisioned = await provisionTenantWithDefaults(tx, {
              tenantId: targetTenantId,
              clerkOrgId: orgId,
              name,
              slug,
              businessType: "Restaurant",
              email: org.created_by ? "" : "owner@clerk.local",
              phone: "+91 90000 00000",
              outlet: {
                name: `${name} — Main`,
                slug: "main-" + slug.slice(0, 8),
                address: "Bengaluru",
                city: "Bengaluru",
                phone: "+91 90000 00000",
              },
              // Best-effort canonical PENDING record; silently skipped when no
              // starter plan is visible under webhook RLS (never entitled).
              ensurePendingSubscription: true,
            });
            const createdTenant = provisioned.tenant;
            const outlet = provisioned.outlet;
            for (let i = 1; outlet && i <= 6; i++) {
              await tx.table.create({
                data: {
                  tenantId: createdTenant.id,
                  outletId: outlet.id,
                  number: `T${String(i).padStart(2, "0")}`,
                  capacity: 4,
                },
              });
            }
            await tx.auditLog.create({
              data: {
                tenantId: createdTenant.id,
                action: "TENANT_CREATED_VIA_CLERK_WEBHOOK",
                entity: "Tenant",
                entityId: createdTenant.id,
                metadataJson: JSON.stringify({ orgId, name }),
              },
            });
          } else if (!eventUpdatedAt || eventUpdatedAt >= tenant.updatedAt) {
            await tx.tenant.update({
              where: { id: tenant.id },
              data: { name, slug: slugBase },
            });
          }

          await tx.webhookEvent.update({
            where: { eventId },
            data: { processed: true, status: "PROCESSED", processedAt: now },
          });
          return { deduped: false as const };
        }
      );

      return NextResponse.json({ ok: true, eventType, deduped: result.deduped });
    }

    if (eventType === "organization.deleted") {
      const org = evt.data as any;
      const orgId = String(org.id || "");
      const tenant = await withRlsTransaction(
        { accessMode: "webhook_lookup" },
        (tx) => tx.tenant.findUnique({ where: { clerkOrgId: orgId } })
      );

      if (tenant) {
        const result = await withRlsTransaction(
          { tenantId: tenant.id, accessMode: "webhook_system" },
          async (tx) => {
            const dup = await tx.webhookEvent.findUnique({ where: { eventId } });
            if (dup) return { deduped: true as const };

            await tx.webhookEvent.create({
              data: {
                provider: "CLERK",
                eventId,
                eventType,
                tenantId: tenant.id,
                payloadJson: JSON.stringify(evt),
                processed: true,
                status: "PROCESSED",
                processedAt: now,
              },
            });
            await tx.tenant.update({ where: { id: tenant.id }, data: { status: "DELETED" } });
            await tx.auditLog.create({
              data: {
                tenantId: tenant.id,
                action: "TENANT_DELETED_VIA_CLERK",
                entity: "Tenant",
                entityId: tenant.id,
                metadataJson: JSON.stringify({ orgId }),
              },
            });
            return { deduped: false as const };
          }
        );
        return NextResponse.json({ ok: true, eventType, deduped: result.deduped });
      }
      return NextResponse.json({ ok: true, eventType });
    }

    if (
      eventType === "organizationMembership.created" ||
      eventType === "organizationMembership.updated" ||
      eventType === "organizationMembership.deleted"
    ) {
      const m = evt.data as any;
      const orgId = m.organization?.id || m.organization_id;
      const clerkUserId = m.public_user_data?.user_id || m.user_id;
      const role = (m.role as string) || "org:member";
      const mappedRole = role === "org:admin" ? "OWNER" : "STAFF";

      if (orgId && clerkUserId) {
        const lookup = await withRlsTransaction(
          { clerkUserId, accessMode: "webhook_lookup" },
          async (tx) => {
            const tenant = await tx.tenant.findUnique({ where: { clerkOrgId: orgId } });
            const user = await tx.user.findUnique({ where: { clerkId: clerkUserId } });
            return { tenant, user };
          }
        );

        if (lookup.tenant && lookup.user) {
          const { tenant, user } = lookup;
          const result = await withRlsTransaction(
            { tenantId: tenant.id, clerkUserId, accessMode: "webhook_system" },
            async (tx) => {
              const dup = await tx.webhookEvent.findUnique({ where: { eventId } });
              if (dup) return { deduped: true as const };

              await tx.webhookEvent.create({
                data: {
                  provider: "CLERK",
                  eventId,
                  eventType,
                  tenantId: tenant.id,
                  payloadJson: JSON.stringify(evt),
                  processed: true,
                  status: "PROCESSED",
                  processedAt: now,
                },
              });

              if (eventType === "organizationMembership.deleted") {
                await tx.membership.deleteMany({
                  where: { userId: user.id, tenantId: tenant.id },
                });
              } else {
                const existing = await tx.membership.findFirst({
                  where: { userId: user.id, tenantId: tenant.id },
                });
                if (!existing) {
                  await tx.membership.create({
                    data: { userId: user.id, tenantId: tenant.id, role: mappedRole },
                  });
                } else if (
                  // Clerk only knows admin/member, so it may grant or withdraw OWNER, never replace a
                  // role given in the app (CASHIER, MANAGER...). A "created" event only reports that the
                  // user joined the organization, which the app itself triggers for existing staff.
                  eventType === "organizationMembership.updated" &&
                  (mappedRole === "OWNER") !== (existing.role === "OWNER") &&
                  (!eventUpdatedAt || eventUpdatedAt >= existing.updatedAt)
                ) {
                  await tx.membership.update({
                    where: { id: existing.id },
                    data: { role: mappedRole },
                  });
                }
              }
              return { deduped: false as const };
            }
          );
          return NextResponse.json({ ok: true, eventType, deduped: result.deduped });
        }
      }
      return NextResponse.json({ ok: true, eventType });
    }

    // 2. User events - keep email/name in sync with stale-event & idempotency protection
    if (eventType === "user.created" || eventType === "user.updated") {
      const u = evt.data as any;
      const clerkUserId = String(u.id || "");
      const { email, verified: emailVerified } = clerkWebhookPrimaryEmail(u);
      const name =
        [u.first_name, u.last_name].filter(Boolean).join(" ") ||
        u.username ||
        email?.split("@")[0] ||
        "User";

      const result = await withRlsTransaction(
        {
          clerkUserId,
          userEmail: email ? email.toLowerCase() : null,
          accessMode: "webhook_system",
        },
        async (tx) => {
          const dup = await tx.webhookEvent.findUnique({ where: { eventId } });
          if (dup) return { deduped: true as const };

          await tx.webhookEvent.create({
            data: {
              provider: "CLERK",
              eventId,
              eventType,
              tenantId: null,
              payloadJson: JSON.stringify(evt),
              processed: true,
              status: "PROCESSED",
              processedAt: now,
            },
          });

          // FRD-SEC-01: same linking rule as the staff callback and getSession (see decideClerkLink):
          // a row bound to ANOTHER Clerk user is left alone (previously its name/avatar/email were
          // overwritten by this event), and an unbound row is bound only for a verified email, which
          // also clears any password stored on it.
          const byClerkId = await tx.user.findUnique({ where: { clerkId: clerkUserId } });
          const byEmail = !byClerkId && email ? await tx.user.findUnique({ where: { email } }) : null;
          const decision = decideClerkLink({ byClerkId, byEmail, clerkUserId, emailVerified });

          if (decision.action === "create") {
            await tx.user.create({
              data: {
                clerkId: clerkUserId,
                email: emailVerified ? email : `${clerkUserId}@clerk.local`,
                name,
                avatarUrl: u.image_url,
                role: "OWNER",
                isPlatformAdmin: false,
              },
            });
          } else if (decision.action === "refuse") {
            console.warn("[clerk webhook] user event not applied to an existing account:", decision.reason);
          } else if (decision.action === "link") {
            await applyTransactionRlsContext(tx, {
              userId: decision.user.id,
              clerkUserId,
              userEmail: email ? email.toLowerCase() : null,
              accessMode: "webhook_system",
            });
            await tx.user.update({
              where: { id: decision.user.id },
              data: { clerkId: clerkUserId, name, avatarUrl: u.image_url, passwordHash: null },
            });
          } else if (!eventUpdatedAt || eventUpdatedAt >= decision.user.updatedAt) {
            await tx.user.update({
              where: { id: decision.user.id },
              // Invitations and account linking go by the stored email, so only a verified one is synced.
              data: { name, avatarUrl: u.image_url, email: emailVerified ? email : decision.user.email },
            });
          }

          return { deduped: false as const };
        }
      );

      return NextResponse.json({ ok: true, eventType, deduped: result.deduped });
    }

    return NextResponse.json({ ok: true, eventType });
  } catch (err: any) {
    if (err?.code === "P2002") {
      return NextResponse.json({ ok: true, eventType, deduped: true });
    }
    console.error("[clerk webhook] sync error", err?.message);
    return NextResponse.json({ error: "Webhook processing failed" }, { status: 500 });
  }
}
