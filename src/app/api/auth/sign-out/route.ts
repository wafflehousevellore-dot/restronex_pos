import { NextRequest, NextResponse } from "next/server";
import {
  buildClearCookieHeaders,
  clearSession,
  isHttpsFromRequest,
} from "@/lib/auth";

export async function POST(req: NextRequest) {
  await clearSession();
  const isHttps = isHttpsFromRequest(req);

  const res = NextResponse.json({ ok: true });
  for (const setCookieHeader of buildClearCookieHeaders(isHttps)) {
    res.headers.append("Set-Cookie", setCookieHeader);
  }
  return res;
}
