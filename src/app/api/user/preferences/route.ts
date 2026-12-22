import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth";
import { withRlsTransaction } from "@/lib/rls-context";

export const dynamic = "force-dynamic";

const appearanceSchema = z.object({
  mode: z.enum(["LIGHT", "DARK", "SYSTEM"]).default("LIGHT"),
  accent: z.enum(["EMERALD", "TEAL", "FOREST", "AMBER"]).default("EMERALD"),
  density: z.enum(["COMFORTABLE", "COMPACT"]).default("COMFORTABLE"),
  textScale: z.enum(["DEFAULT", "LARGE"]).default("DEFAULT"),
  // Which design the light/dark choice was made for (see THEME_VERSION in lib/app-theme.ts).
  themeVersion: z.number().int().positive().optional(),
});

export type AppearancePreferences = z.infer<typeof appearanceSchema> & {
  updatedAt: string;
};

const DEFAULT_PREFERENCES: AppearancePreferences = {
  mode: "LIGHT",
  accent: "EMERALD",
  density: "COMFORTABLE",
  textScale: "DEFAULT",
  updatedAt: new Date(0).toISOString(),
};

function parseStoredPreferences(raw: string | null | undefined): AppearancePreferences {
  if (!raw) return DEFAULT_PREFERENCES;
  try {
    const parsed = JSON.parse(raw);
    const validated = appearanceSchema.safeParse(parsed);
    if (!validated.success) return DEFAULT_PREFERENCES;
    return {
      ...validated.data,
      updatedAt:
        typeof parsed.updatedAt === "string" ? parsed.updatedAt : DEFAULT_PREFERENCES.updatedAt,
    };
  } catch {
    return DEFAULT_PREFERENCES;
  }
}

export async function GET() {
  try {
    const session = await getSession();
    if (!session.userId) {
      return NextResponse.json(
        { error: "Unauthorized", code: session.authErrorCode || "AUTH_MISSING_HEADER" },
        { status: 401 }
      );
    }

    const row = await withRlsTransaction(
      {
        userId: session.userId,
        clerkUserId: session.clerkUserId ?? null,
        accessMode: "tenant_discovery",
      },
      (tx) =>
        tx.user.findUnique({
          where: { id: session.userId! },
          select: { id: true, appearancePreferencesJson: true },
        })
    );

    if (!row) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    return NextResponse.json({
      userId: row.id,
      preferences: parseStoredPreferences(row.appearancePreferencesJson),
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || "Failed to load user preferences" },
      { status: 500 }
    );
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const session = await getSession();
    if (!session.userId) {
      return NextResponse.json(
        { error: "Unauthorized", code: session.authErrorCode || "AUTH_MISSING_HEADER" },
        { status: 401 }
      );
    }

    const body = await req.json().catch(() => ({}));
    const currentRow = await withRlsTransaction(
      {
        userId: session.userId,
        clerkUserId: session.clerkUserId ?? null,
        accessMode: "tenant_discovery",
      },
      (tx) =>
        tx.user.findUnique({
          where: { id: session.userId! },
          select: { id: true, appearancePreferencesJson: true },
        })
    );

    if (!currentRow) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    const existing = parseStoredPreferences(currentRow.appearancePreferencesJson);
    const merged = appearanceSchema.safeParse({
      mode: body.mode ?? existing.mode,
      accent: body.accent ?? existing.accent,
      density: body.density ?? existing.density,
      textScale: body.textScale ?? existing.textScale,
      themeVersion: body.themeVersion ?? existing.themeVersion,
    });

    if (!merged.success) {
      return NextResponse.json(
        { error: "Invalid appearance preferences", details: merged.error.flatten() },
        { status: 400 }
      );
    }

    const nextPrefs: AppearancePreferences = {
      ...merged.data,
      updatedAt: new Date().toISOString(),
    };

    await withRlsTransaction(
      {
        userId: session.userId,
        clerkUserId: session.clerkUserId ?? null,
        accessMode: "tenant_discovery",
      },
      (tx) =>
        tx.user.update({
          where: { id: session.userId! },
          data: { appearancePreferencesJson: JSON.stringify(nextPrefs) },
        })
    );

    return NextResponse.json({ ok: true, userId: session.userId, preferences: nextPrefs });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || "Failed to update user preferences" },
      { status: 500 }
    );
  }
}
