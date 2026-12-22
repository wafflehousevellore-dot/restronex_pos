/**
 * Idempotency key for a form that the user may submit again after a timeout.
 *
 * The server recognises a repeat by its key, so trying again with the same contents must send the
 * same key: the first attempt may have been saved even though the reply never arrived. Changed
 * contents get a new key. Call `clear()` once the submission succeeded or the form was emptied, so
 * that an identical later sale is a new one.
 */
export function createRetryKey(generate: () => string) {
  let last: { contents: string; key: string } | null = null;
  return {
    keyFor(payload: unknown): string {
      const contents = JSON.stringify(payload);
      if (last?.contents !== contents) last = { contents, key: generate() };
      return last.key;
    },
    clear() {
      last = null;
    },
  };
}
