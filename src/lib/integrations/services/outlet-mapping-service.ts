import type { Prisma } from "@/generated/prisma/client";
import { withOptionalRlsTransaction, type RlsContextParams } from "@/lib/rls-context";
import { AggregatorProvider } from "../core/integration-types";
import { IntegrationError } from "../core/integration-errors";
import { SwiggyIntegrationProvider } from "../providers/swiggy/adapter";
import { ZomatoIntegrationProvider } from "../providers/zomato/adapter";
import { AggregatorConnectionService } from "./connection-service";

export class AggregatorOutletMappingService {
  /**
   * Get all outlet mappings for a tenant
   */
  public static async getMappings(
    tenantId: string,
    provider?: AggregatorProvider,
    options?: { tx?: Prisma.TransactionClient; rlsContext?: RlsContextParams }
  ) {
    const outlets = await withOptionalRlsTransaction(
      options?.rlsContext ?? { tenantId, accessMode: "tenant_member" },
      (tx) =>
        tx.outlet.findMany({
          where: { tenantId },
          include: {
            aggregatorOutletMappings: {
              where: provider ? { provider } : undefined,
            },
          },
          orderBy: { name: "asc" },
        }),
      { tx: options?.tx }
    );

    return outlets.map((outlet) => ({
      outletId: outlet.id,
      outletName: outlet.name,
      outletAddress: outlet.address,
      mappings: outlet.aggregatorOutletMappings.map((m) => ({
        id: m.id,
        provider: m.provider as AggregatorProvider,
        providerStoreId: m.providerStoreId,
        providerStoreName: m.providerStoreName,
        isOnline: m.isOnline,
        isRushMode: m.isRushMode,
        autoOfflineOnClose: m.autoOfflineOnClose,
        posBillPrinting: m.posBillPrinting,
        kotPrinting: m.kotPrinting,
        notificationAudio: m.notificationAudio,
        lastHeartbeatAt: m.lastHeartbeatAt,
      })),
    }));
  }

  /**
   * Map a RestroNex outlet to a provider Store ID
   * Guarantees Cross-Tenant Isolation: Throws if outlet is foreign or store is already mapped!
   */
  public static async mapOutlet(params: {
    tenantId: string;
    outletId: string;
    provider: AggregatorProvider;
    providerStoreId: string;
    providerStoreName?: string;
    tx?: Prisma.TransactionClient;
    rlsContext?: RlsContextParams;
  }) {
    const { tenantId, outletId, provider, providerStoreId, providerStoreName } = params;

    return withOptionalRlsTransaction(
      params.rlsContext ?? { tenantId, outletId, accessMode: "tenant_member" },
      async (tx) => {
        const ownedOutlet = await tx.outlet.findFirst({
          where: { id: outletId, tenantId },
          select: { id: true },
        });
        if (!ownedOutlet) {
          throw new IntegrationError("Outlet does not belong to organization", "FORBIDDEN", 403);
        }

        const existingOther = await tx.aggregatorOutletMapping.findFirst({
          where: {
            provider,
            providerStoreId,
            NOT: { tenantId },
          },
        });

        if (existingOther) {
          throw new IntegrationError(
            `Store ID '${providerStoreId}' is already registered to another restaurant organisation. Please contact support.`,
            "CROSS_TENANT_CONFLICT",
            409
          );
        }

        const mapping = await tx.aggregatorOutletMapping.upsert({
          where: {
            outletId_provider: {
              outletId,
              provider,
            },
          },
          create: {
            tenantId,
            outletId,
            provider,
            providerStoreId,
            providerStoreName: providerStoreName || `${provider} Store (${providerStoreId})`,
            isOnline: true,
          },
          update: {
            providerStoreId,
            providerStoreName: providerStoreName || `${provider} Store (${providerStoreId})`,
            isOnline: true,
          },
        });

        await tx.auditLog.create({
          data: {
            tenantId,
            action: "MAP_AGGREGATOR_OUTLET",
            entity: "AggregatorOutletMapping",
            entityId: mapping.id,
            metadataJson: JSON.stringify({
              outletId,
              provider,
              providerStoreId,
              providerStoreName,
            }),
          },
        }).catch(() => null);

        return mapping;
      },
      { tx: params.tx }
    );
  }

  /**
   * Toggle outlet online/offline status
   */
  public static async toggleStoreStatus(params: {
    tenantId: string;
    outletId: string;
    provider: AggregatorProvider;
    isOnline: boolean;
    reason?: string;
    tx?: Prisma.TransactionClient;
    rlsContext?: RlsContextParams;
  }) {
    const { tenantId, outletId, provider, isOnline, reason } = params;

    const { mapping, updated, creds } = await withOptionalRlsTransaction(
      params.rlsContext ?? { tenantId, outletId, accessMode: "tenant_member" },
      async (tx) => {
        const mapping = await tx.aggregatorOutletMapping.findFirst({
          where: { tenantId, outletId, provider },
        });
        if (!mapping) {
          throw new IntegrationError(`Outlet is not mapped to ${provider}`, "NOT_MAPPED", 404);
        }

        const updated = await tx.aggregatorOutletMapping.update({
          where: { id: mapping.id },
          data: {
            isOnline,
            lastHeartbeatAt: new Date(),
          },
        });

        const conn = await tx.aggregatorConnection.findUnique({
          where: { tenantId_provider: { tenantId, provider } },
        });
        const creds = AggregatorConnectionService.decryptCredentials(conn?.credentialsEncrypted);
        return { mapping, updated, creds };
      },
      { tx: params.tx }
    );

    const adapter = provider === "SWIGGY" ? new SwiggyIntegrationProvider() : new ZomatoIntegrationProvider();
    await adapter.updateStoreStatus(creds, mapping.providerStoreId, isOnline, reason);

    return updated;
  }

  /**
   * Toggle rush mode (temporarily inflates prep time by 15 mins)
   */
  public static async toggleRushMode(params: {
    tenantId: string;
    outletId: string;
    provider: AggregatorProvider;
    isRushMode: boolean;
    tx?: Prisma.TransactionClient;
    rlsContext?: RlsContextParams;
  }) {
    const { tenantId, outletId, provider, isRushMode } = params;

    return withOptionalRlsTransaction(
      params.rlsContext ?? { tenantId, outletId, accessMode: "tenant_member" },
      async (tx) => {
        const mapping = await tx.aggregatorOutletMapping.findFirst({
          where: { tenantId, outletId, provider },
        });
        if (!mapping) {
          throw new IntegrationError(`Outlet is not mapped to ${provider}`, "NOT_MAPPED", 404);
        }

        return tx.aggregatorOutletMapping.update({
          where: { id: mapping.id },
          data: { isRushMode },
        });
      },
      { tx: params.tx }
    );
  }

  /**
   * Remove outlet mapping
   */
  public static async unmapOutlet(
    tenantId: string,
    outletId: string,
    provider: AggregatorProvider,
    options?: { tx?: Prisma.TransactionClient; rlsContext?: RlsContextParams }
  ) {
    return withOptionalRlsTransaction(
      options?.rlsContext ?? { tenantId, outletId, accessMode: "tenant_member" },
      async (tx) => {
        const res = await tx.aggregatorOutletMapping.deleteMany({
          where: { tenantId, outletId, provider },
        });

        await tx.auditLog.create({
          data: {
            tenantId,
            action: "UNMAP_AGGREGATOR_OUTLET",
            entity: "AggregatorOutletMapping",
            metadataJson: JSON.stringify({
              outletId,
              provider,
            }),
          },
        }).catch(() => null);

        return res;
      },
      { tx: options?.tx }
    );
  }
}
