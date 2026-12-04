import crypto from "crypto";
import type { Prisma } from "@/generated/prisma/client";
import { withOptionalRlsTransaction, type RlsContextParams } from "@/lib/rls-context";
import {
  AggregatorCredentials,
  AggregatorProvider,
  ConnectionStatus,
  PricingStrategy,
} from "../core/integration-types";
import { EncryptionError } from "../core/integration-errors";

const ENCRYPTION_SECRET = process.env.AGGREGATOR_ENCRYPTION_KEY || "restronex_enterprise_secret_key_32_bytes_len!";
const ALGORITHM = "aes-256-gcm";

export class AggregatorConnectionService {
  /**
   * Encrypt sensitive credentials using AES-256-GCM
   */
  public static encryptCredentials(credentials: AggregatorCredentials): string {
    try {
      const iv = crypto.randomBytes(12);
      const key = crypto.createHash("sha256").update(ENCRYPTION_SECRET).digest();
      const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
      
      const json = JSON.stringify(credentials);
      let encrypted = cipher.update(json, "utf8", "hex");
      encrypted += cipher.final("hex");
      const authTag = cipher.getAuthTag().toString("hex");

      return JSON.stringify({
        iv: iv.toString("hex"),
        data: encrypted,
        tag: authTag,
      });
    } catch (err) {
      throw new EncryptionError("Failed to encrypt credentials: " + (err as Error).message);
    }
  }

  /**
   * Decrypt sensitive credentials using AES-256-GCM
   */
  public static decryptCredentials(encryptedJson?: string | null): AggregatorCredentials {
    if (!encryptedJson) return {};
    try {
      const parsed = JSON.parse(encryptedJson);
      if (!parsed.iv || !parsed.data || !parsed.tag) return {};

      const key = crypto.createHash("sha256").update(ENCRYPTION_SECRET).digest();
      const decipher = crypto.createDecipheriv(ALGORITHM, key, Buffer.from(parsed.iv, "hex"));
      decipher.setAuthTag(Buffer.from(parsed.tag, "hex"));

      let decrypted = decipher.update(parsed.data, "hex", "utf8");
      decrypted += decipher.final("utf8");

      return JSON.parse(decrypted);
    } catch {
      return {};
    }
  }

  /**
   * Get connection details for a provider and tenant
   */
  public static async getConnection(
    tenantId: string,
    provider: AggregatorProvider,
    options?: { tx?: Prisma.TransactionClient; rlsContext?: RlsContextParams }
  ) {
    const conn = await withOptionalRlsTransaction(
      options?.rlsContext ?? { tenantId, accessMode: "tenant_member" },
      (tx) =>
        tx.aggregatorConnection.findUnique({
          where: {
            tenantId_provider: {
              tenantId,
              provider,
            },
          },
        }),
      { tx: options?.tx }
    );

    if (!conn) {
      return {
        provider,
        status: "NOT_CONNECTED" as ConnectionStatus,
        testMode: false,
        autoAccept: true,
        defaultPrepMinutes: 15,
        pricingStrategy: "MASTER_EQUAL" as PricingStrategy,
        priceHikeValue: 0,
        lastSyncAt: null,
        hasCredentials: false,
      };
    }

    const creds = this.decryptCredentials(conn.credentialsEncrypted);

    return {
      id: conn.id,
      provider: conn.provider as AggregatorProvider,
      status: (conn.credentialsEncrypted ? conn.status : "PROVIDER_APPROVAL_REQUIRED") as ConnectionStatus,
      testMode: false,
      autoAccept: conn.autoAccept,
      defaultPrepMinutes: conn.defaultPrepMinutes,
      pricingStrategy: conn.pricingStrategy as PricingStrategy,
      priceHikeValue: conn.priceHikeValue,
      lastSyncAt: conn.lastSyncAt,
      hasCredentials: !!conn.credentialsEncrypted,
      maskedApiKey: creds.apiKey ? "••••••••" + creds.apiKey.slice(-4) : undefined,
      maskedWebhookSecret: creds.webhookSecret ? "••••••••" + creds.webhookSecret.slice(-4) : undefined,
      merchantId: creds.merchantId || undefined,
      posId: creds.posId || creds.merchantId || undefined,
      partnerClientId: creds.partnerClientId || undefined,
    };
  }

  /**
   * Save or update provider connection
   */
  public static async saveConnection(params: {
    tenantId: string;
    provider: AggregatorProvider;
    credentials?: AggregatorCredentials;
    testMode?: boolean;
    autoAccept?: boolean;
    defaultPrepMinutes?: number;
    pricingStrategy?: PricingStrategy;
    priceHikeValue?: number;
    status?: ConnectionStatus;
    tx?: Prisma.TransactionClient;
    rlsContext?: RlsContextParams;
  }) {
    const {
      tenantId,
      provider,
      credentials,
      testMode = false,
      autoAccept = true,
      defaultPrepMinutes = 15,
      pricingStrategy = "MASTER_EQUAL",
      priceHikeValue = 0,
      status = credentials ? "CREDENTIALS_CONFIGURED" : "PROVIDER_APPROVAL_REQUIRED",
    } = params;

    let encryptedCreds: string | undefined = undefined;
    if (credentials) {
      encryptedCreds = this.encryptCredentials(credentials);
    }

    return withOptionalRlsTransaction(
      params.rlsContext ?? { tenantId, accessMode: "tenant_member" },
      async (tx) => {
        const updated = await tx.aggregatorConnection.upsert({
          where: {
            tenantId_provider: {
              tenantId,
              provider,
            },
          },
          create: {
            tenantId,
            provider,
            status,
            credentialsEncrypted: encryptedCreds,
            testMode,
            autoAccept,
            defaultPrepMinutes,
            pricingStrategy,
            priceHikeValue,
          },
          update: {
            status,
            ...(encryptedCreds !== undefined ? { credentialsEncrypted: encryptedCreds } : {}),
            testMode,
            autoAccept,
            defaultPrepMinutes,
            pricingStrategy,
            priceHikeValue,
          },
        });

        await tx.auditLog.create({
          data: {
            tenantId,
            action: "UPDATE_AGGREGATOR_CONNECTION",
            entity: "AggregatorConnection",
            entityId: updated.id,
            metadataJson: JSON.stringify({
              provider,
              status: updated.status,
              pricingStrategy: updated.pricingStrategy,
              hasCredentials: !!updated.credentialsEncrypted,
            }),
          },
        }).catch(() => null);

        return updated;
      },
      { tx: params.tx }
    );
  }

  /**
   * Disconnect aggregator
   */
  public static async disconnect(
    tenantId: string,
    provider: AggregatorProvider,
    options?: { tx?: Prisma.TransactionClient; rlsContext?: RlsContextParams }
  ) {
    await withOptionalRlsTransaction(
      options?.rlsContext ?? { tenantId, accessMode: "tenant_member" },
      async (tx) => {
        await tx.aggregatorConnection.updateMany({
          where: { tenantId, provider },
          data: {
            status: "DISCONNECTED",
            credentialsEncrypted: null,
          },
        });

        await tx.aggregatorOutletMapping.updateMany({
          where: { tenantId, provider },
          data: { isOnline: false },
        });

        await tx.auditLog.create({
          data: {
            tenantId,
            action: "DISCONNECT_AGGREGATOR",
            entity: "AggregatorConnection",
            metadataJson: JSON.stringify({
              provider,
            }),
          },
        }).catch(() => null);
      },
      { tx: options?.tx }
    );

    return { success: true };
  }
}
