import { after } from "next/server";

/**
 * Runs work the caller does not need to wait for once the response has been sent. The platform
 * keeps the function alive until it finishes. Outside a request (scripts, tests) it runs at once.
 */
export async function runAfterResponse(label: string, work: () => Promise<unknown>): Promise<void> {
  const safe = async () => {
    try {
      await work();
    } catch (err) {
      console.warn(`[After response] ${label}:`, err);
    }
  };
  try {
    after(safe);
  } catch {
    await safe();
  }
}
