export const dynamic = "force-dynamic";
import { platformQuery } from "@/lib/platform-query";
import PaymentsAdminClient from "./PaymentsAdminClient";

export default async function PlatformPaymentsPage() {
  const [payments, aggregate, completedAgg, refundsAgg] = await platformQuery("platform.payments.view", (tx) =>
    Promise.all([
      tx.subscriptionPayment.findMany({
        orderBy: { createdAt: "desc" },
        take: 100,
        include: {
          subscription: {
            include: {
              tenant: { select: { id: true, name: true, email: true, slug: true } },
              plan: { select: { id: true, name: true, slug: true } },
            },
          },
        },
      }),
      tx.subscriptionPayment.aggregate({
        _count: true,
        _sum: { amountPaise: true },
      }),
      tx.subscriptionPayment.aggregate({
        where: { status: "COMPLETED" },
        _count: true,
        _sum: { amountPaise: true },
      }),
      tx.paymentRefund.aggregate({
        where: { status: "PROCESSED" },
        _sum: { amountPaise: true },
      }),
    ])
  );

  return (
    <PaymentsAdminClient
      initialPayments={payments}
      summary={{
        totalCount: aggregate._count || 0,
        totalPaise: aggregate._sum.amountPaise || 0,
        completedCount: completedAgg._count || 0,
        completedPaise: completedAgg._sum.amountPaise || 0,
        refundPaise: refundsAgg._sum.amountPaise || 0,
      }}
    />
  );
}
