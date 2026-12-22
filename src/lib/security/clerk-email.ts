/**
 * Which email address of a Clerk account may be used as identity.
 *
 * A Clerk account can list several addresses, some of them unverified, in no guaranteed order. Only
 * the primary address speaks for the account, and only while Clerk reports that same address as
 * verified. Reading "the first address" but checking whether "the primary address" is verified (or
 * not checking at all) lets someone add another person's address and be treated as them.
 */
type ClerkApiUser = {
  primaryEmailAddressId?: string | null;
  emailAddresses?: { id?: string; emailAddress: string; verification?: { status?: string | null } | null }[] | null;
};

/** The same data as Clerk sends it in webhooks. */
type ClerkWebhookUser = {
  primary_email_address_id?: string | null;
  email_addresses?: { id?: string; email_address: string; verification?: { status?: string | null } | null }[] | null;
};

export type ClerkPrimaryEmail = { email: string; verified: boolean };

function pickPrimary<T extends { id?: string; verification?: { status?: string | null } | null }>(
  addresses: T[] | null | undefined,
  primaryId: string | null | undefined,
  read: (address: T) => string
): ClerkPrimaryEmail {
  const primary = (primaryId && addresses?.find((a) => a.id === primaryId)) || addresses?.[0];
  if (!primary) return { email: "", verified: false };
  const email = (read(primary) || "").trim().toLowerCase();
  return { email, verified: Boolean(email) && primary.verification?.status === "verified" };
}

export function clerkPrimaryEmail(user: ClerkApiUser | null | undefined): ClerkPrimaryEmail {
  return pickPrimary(user?.emailAddresses, user?.primaryEmailAddressId, (a) => a.emailAddress);
}

export function clerkWebhookPrimaryEmail(user: ClerkWebhookUser | null | undefined): ClerkPrimaryEmail {
  return pickPrimary(user?.email_addresses, user?.primary_email_address_id, (a) => a.email_address);
}
