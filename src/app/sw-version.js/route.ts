// Imported by public/sw.js. The build time is fixed at `next build`, so its content changes with
// every deployment and with nothing else: that is how installed apps find out about an update.
export const dynamic = "force-static";

export function GET() {
  return new Response(`self.RESTRONEX_BUILD=${JSON.stringify(process.env.RESTRONEX_BUILD_EPOCH || "dev")};\n`, {
    headers: {
      "Content-Type": "application/javascript; charset=utf-8",
      "Cache-Control": "no-cache",
    },
  });
}
