import crypto from "crypto";

/**
 * Enterprise Server-Side Credential Encryption (AES-256-GCM)
 * Used to store restaurant merchant Razorpay secrets safely in PostgreSQL.
 * Plaintext secrets are never stored or exposed to Supabase clients.
 */

const ALGORITHM = "aes-256-gcm";
const IV_LENGTH = 12; // Standard 96-bit IV for GCM
const AUTH_TAG_LENGTH = 16;

function deriveEncryptionKeyFromPassphrase(passphrase: string): Buffer {
  return crypto.createHash("sha256").update(passphrase).digest();
}

function getPrimaryEncryptionPassphrase(): string {
  return (
    process.env.PAYMENT_ENCRYPTION_KEY?.trim() ||
    process.env.RAZORPAY_KEY_SECRET?.trim() ||
    process.env.CLERK_SECRET_KEY?.trim() ||
    "restronex-default-secure-passphrase-32b"
  );
}

function getEncryptionKey(): Buffer {
  return deriveEncryptionKeyFromPassphrase(getPrimaryEncryptionPassphrase());
}

/**
 * Encrypts a plaintext string into a safe storage string:
 * Format: iv_hex:authTag_hex:ciphertext_hex
 */
export function encryptSecret(plaintext: string): string {
  if (!plaintext) return "";
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv, { authTagLength: AUTH_TAG_LENGTH });

  let encrypted = cipher.update(plaintext, "utf8", "hex");
  encrypted += cipher.final("hex");
  const authTag = cipher.getAuthTag().toString("hex");

  return `${iv.toString("hex")}:${authTag}:${encrypted}`;
}

export function getEncryptionKeyCandidates(): Buffer[] {
  const configuredPrimary = process.env.PAYMENT_ENCRYPTION_KEY?.trim() || "";
  const razorpaySecret = process.env.RAZORPAY_KEY_SECRET?.trim() || "";
  const clerkSecret = process.env.CLERK_SECRET_KEY?.trim() || "";
  const legacyList = (process.env.PAYMENT_ENCRYPTION_LEGACY_KEYS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const legacySingle = process.env.PAYMENT_ENCRYPTION_LEGACY_KEY?.trim() || "";
  const hasRealSecret = Boolean(configuredPrimary || razorpaySecret || clerkSecret);
  const allowDefaultLegacy =
    !hasRealSecret || process.env.ALLOW_LEGACY_DEFAULT_KEY_DECRYPT === "true";

  const rawCandidates = [
    getPrimaryEncryptionPassphrase(),
    ...legacyList,
    legacySingle,
    razorpaySecret,
    clerkSecret,
    ...(allowDefaultLegacy ? ["restronex-default-secure-passphrase-32b"] : []),
  ].filter(Boolean);

  const uniquePassphrases = Array.from(new Set(rawCandidates));
  return uniquePassphrases.map((secret) => deriveEncryptionKeyFromPassphrase(secret));
}

/**
 * Decrypts a ciphertext payload with candidate key-ring fallback and returns key provenance.
 */
const loggedDecryptFailures = new Set<string>();

export function decryptSecretWithMetadata(
  encryptedPayload: string | null | undefined
): { plaintext: string | null; usedPrimaryKey: boolean; keyIndex: number } {
  if (!encryptedPayload) {
    return { plaintext: null, usedPrimaryKey: false, keyIndex: -1 };
  }
  const parts = encryptedPayload.split(":");
  if (parts.length !== 3) {
    return { plaintext: null, usedPrimaryKey: false, keyIndex: -1 };
  }

  const [ivHex, authTagHex, encryptedHex] = parts;
  let iv: Buffer;
  let authTag: Buffer;
  try {
    iv = Buffer.from(ivHex, "hex");
    authTag = Buffer.from(authTagHex, "hex");
    if (iv.length === 0 || authTag.length !== AUTH_TAG_LENGTH) {
      return { plaintext: null, usedPrimaryKey: false, keyIndex: -1 };
    }
  } catch {
    return { plaintext: null, usedPrimaryKey: false, keyIndex: -1 };
  }

  const candidates = getEncryptionKeyCandidates();
  for (let i = 0; i < candidates.length; i++) {
    try {
      const decipher = crypto.createDecipheriv(ALGORITHM, candidates[i], iv, {
        authTagLength: AUTH_TAG_LENGTH,
      });
      decipher.setAuthTag(authTag);

      let decrypted = decipher.update(encryptedHex, "hex", "utf8");
      decrypted += decipher.final("utf8");
      return {
        plaintext: decrypted,
        usedPrimaryKey: i === 0,
        keyIndex: i,
      };
    } catch {
      // Try next candidate key in key-ring
    }
  }

  // Log once per ciphertext (by a non-reversible fingerprint) instead of on every request.
  const fingerprint = crypto.createHash("sha256").update(encryptedPayload).digest("hex").slice(0, 12);
  if (!loggedDecryptFailures.has(fingerprint)) {
    loggedDecryptFailures.add(fingerprint);
    console.error(`Decryption failed across all configured candidate keys (ciphertext ${fingerprint}); credential needs to be re-entered`);
  }
  return { plaintext: null, usedPrimaryKey: false, keyIndex: -1 };
}

/**
 * Decrypts a `iv:authTag:encryptedData` ciphertext payload using AES-256-GCM.
 * Supports seamless legacy fallback decryption during key rotation.
 */
export function decryptSecret(encryptedPayload: string | null | undefined): string | null {
  return decryptSecretWithMetadata(encryptedPayload).plaintext;
}

/**
 * Masks a Key ID or Secret for safe UI display (e.g. "rzp_test_••••••••1234")
 */
export function maskCredential(cred: string | null | undefined): string {
  if (!cred) return "Not configured";
  if (cred.length <= 8) return "••••••••";
  return `${cred.slice(0, 8)}••••••••${cred.slice(-4)}`;
}

