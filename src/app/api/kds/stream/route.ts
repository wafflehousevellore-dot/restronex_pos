import { NextRequest } from "next/server";
import { createKdsSseResponse } from "@/lib/kds-stream";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  return createKdsSseResponse(req);
}
