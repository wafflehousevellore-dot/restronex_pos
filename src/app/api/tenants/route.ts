import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { slugify } from "@/lib/utils";
import { ensureSeedPlans } from "@/lib/seed";
import { provisionTenantWithDefaults } from "@/lib/tenant-provisioning";
import { listActiveOrganizationsForUser } from "@/lib/organization-discovery";
import { applyTransactionRlsContext, withRlsTransaction } from "@/lib/rls-context";

export async function GET(){
  const { userId, clerkUserId, user } = await getSession();
  if(!userId) return NextResponse.json({error:"Unauthenticated"},{status:401});
  const memberships = await listActiveOrganizationsForUser({
    userId,
    clerkUserId: clerkUserId ?? null,
    userEmail: user?.email?.toLowerCase() ?? null,
    includeOutlet: true,
  });
  return NextResponse.json(memberships);
}

export async function POST(req: NextRequest){
  const { userId, clerkUserId, user } = await getSession();
  if(!userId || !user) return NextResponse.json({error:"Unauthenticated"},{status:401});
  const body = await req.json();
  if(!body.name || !body.businessType) return NextResponse.json({error:"Missing fields"},{status:400});
  const slug = slugify(body.name) + "-" + Math.random().toString(36).slice(2,6);
  const newTenantId = `ten_${Date.now().toString(36)}_${Math.random().toString(36).slice(2,10)}`;

  // Ensure subscription plans exist so the canonical PENDING (non-entitled)
  // subscription record can be created consistently with other paths.
  await ensureSeedPlans({ rlsContext: { userId, clerkUserId: clerkUserId ?? null, userEmail: user.email.toLowerCase(), accessMode: "signup_flow" } }).catch(() => undefined);

  const provisioned = await withRlsTransaction(
    {
      userId,
      clerkUserId: clerkUserId ?? null,
      userEmail: user.email.toLowerCase(),
      tenantId: newTenantId,
      accessMode: "signup_flow",
    },
    async (tx) => {
      const provisionResult = await provisionTenantWithDefaults(tx, {
        tenantId: newTenantId,
        name: body.name,
        slug,
        businessType: body.businessType,
        email: body.email || user.email,
        phone: body.phone || "+91 90000 00000",
        address: body.address || null,
        city: body.city || null,
        state: body.state || null,
        pincode: body.pincode || null,
        country: body.country || "IN",
        timeZone: body.timeZone || "Asia/Kolkata",
        currency: body.currency || "INR",
        ownerUserId: userId,
        outlet: {
          name: body.outletName || undefined,
          slug: "main-" + slug.slice(0, 8),
          address: body.address || "Koramangala, Bengaluru",
          city: body.city || "Bengaluru",
          phone: body.phone || undefined,
        },
        gstNumber: body.gstNumber ?? null,
        ensurePendingSubscription: true,
      });
      const created = provisionResult.tenant;
      const outlet = provisionResult.outlet;

      await applyTransactionRlsContext(tx, {
        userId,
        clerkUserId: clerkUserId ?? null,
        tenantId: created.id,
        accessMode: "tenant_member",
      });
      const cat1 = await tx.menuCategory.create({
        data: { tenantId: created.id, name: "Pizza", slug: "pizza-" + slug, sortOrder: 1 },
      });
      const cat2 = await tx.menuCategory.create({
        data: { tenantId: created.id, name: "Beverages", slug: "beverages-" + slug, sortOrder: 2 },
      });
      await tx.menuItem.createMany({
        data: [
          { tenantId: created.id, categoryId: cat1.id, name: "Margherita Pizza", pricePaise: 29900, isVeg: true, description: "Classic cheese & tomato" },
          { tenantId: created.id, categoryId: cat1.id, name: "Farmhouse Pizza", pricePaise: 39900, isVeg: true, description: "Onion, capsicum, tomato" },
          { tenantId: created.id, categoryId: cat1.id, name: "Pepper Chicken Pizza", pricePaise: 44900, isVeg: false, description: "Spicy pepper chicken" },
          { tenantId: created.id, categoryId: cat2.id, name: "Cold Coffee", pricePaise: 14900, isVeg: true },
          { tenantId: created.id, categoryId: cat2.id, name: "Masala Lemonade", pricePaise: 9900, isVeg: true },
        ],
      });
      for (let i = 1; outlet && i <= 12; i++) {
        await tx.table.create({
          data: {
            tenantId: created.id,
            outletId: outlet.id,
            number: `T${String(i).padStart(2, "0")}`,
            area: i <= 6 ? "Main Hall" : i <= 10 ? "Terrace" : "AC",
            capacity: [2, 4, 4, 6][i % 4],
          },
        });
      }
      await tx.auditLog.create({
        data: {
          tenantId: created.id,
          userId,
          action: "TENANT_CREATED",
          entity: "Tenant",
          entityId: created.id,
          metadataJson: JSON.stringify({ name: created.name }),
        },
      });
      return { tenant: created, outletId: outlet?.id ?? null };
    }
  );
  return NextResponse.json({ ok:true, tenantId: provisioned.tenant.id, slug: provisioned.tenant.slug, outletId: provisioned.outletId });
}
