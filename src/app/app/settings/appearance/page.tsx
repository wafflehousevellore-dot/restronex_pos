"use client";

import React from "react";
import { Monitor, Moon, RotateCcw, Sun, Check } from "lucide-react";
import {
  useRestroNexTheme,
  type AccentPreset,
  type AppearanceMode,
  type DensityMode,
  type TextScaleMode,
} from "@/components/ThemeProvider";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

const MODES: Array<{ id: AppearanceMode; label: string; desc: string; Icon: any }> = [
  { id: "LIGHT", label: "Light Mode", desc: "Crisp daylight surfaces & emerald accents", Icon: Sun },
  { id: "DARK", label: "Dark Mode", desc: "Low-glare forest slate for night shifts", Icon: Moon },
  { id: "SYSTEM", label: "System Default", desc: "Automatically follows OS/browser theme", Icon: Monitor },
];

const ACCENTS: Array<{ id: AccentPreset; label: string; swatch: string }> = [
  { id: "EMERALD", label: "RestroNex Emerald", swatch: "#16845B" },
  { id: "TEAL", label: "Ocean Teal", swatch: "#0F766E" },
  { id: "FOREST", label: "Deep Forest", swatch: "#15803D" },
  { id: "AMBER", label: "Warm Amber", swatch: "#B45309" },
];

export default function AppearanceSettingsPage() {
  const { preferences, resolvedTheme, syncing, updatePreferences, resetPreferences } =
    useRestroNexTheme();

  return (
    <div className="space-y-6 max-w-4xl">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black tracking-tight">Appearance &amp; Theme</h1>
          <p className="text-sm text-muted-foreground">
            Personalize your workspace theme across web and mobile. Saved per user and synced across devices.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void resetPreferences()}
          className="inline-flex items-center gap-2 rounded-xl border border-border bg-card px-4 py-2 text-xs font-bold hover:bg-muted transition"
        >
          <RotateCcw className="h-3.5 w-3.5" /> Reset to Default
        </button>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Theme Mode ({resolvedTheme.toUpperCase()} active)</CardTitle>
        </CardHeader>
        <CardContent className="grid sm:grid-cols-3 gap-4">
          {MODES.map(({ id, label, desc, Icon }) => {
            const active = preferences.mode === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => void updatePreferences({ mode: id })}
                className={`text-left rounded-2xl border p-4 transition ${
                  active
                    ? "border-primary bg-primary/10 ring-2 ring-primary/30"
                    : "border-border bg-card hover:border-primary/50"
                }`}
              >
                <div className="flex items-center justify-between">
                  <Icon className="h-5 w-5 text-primary" />
                  {active ? <Check className="h-4 w-4 text-primary" /> : null}
                </div>
                <div className="mt-3 font-bold text-sm">{label}</div>
                <div className="text-xs text-muted-foreground mt-1">{desc}</div>
              </button>
            );
          })}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Brand Accent Color</CardTitle>
        </CardHeader>
        <CardContent className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {ACCENTS.map((acc) => {
            const active = preferences.accent === acc.id;
            return (
              <button
                key={acc.id}
                type="button"
                onClick={() => void updatePreferences({ accent: acc.id })}
                className={`flex items-center gap-3 rounded-xl border p-3 text-left transition ${
                  active ? "border-primary ring-2 ring-primary/30" : "border-border bg-card"
                }`}
              >
                <span
                  className="h-6 w-6 rounded-full shrink-0"
                  style={{ backgroundColor: acc.swatch }}
                />
                <span className="text-xs font-bold">{acc.label}</span>
              </button>
            );
          })}
        </CardContent>
      </Card>

      <div className="grid sm:grid-cols-2 gap-4">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Interface Density</CardTitle>
          </CardHeader>
          <CardContent className="flex gap-3">
            {(["COMFORTABLE", "COMPACT"] as DensityMode[]).map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => void updatePreferences({ density: d })}
                className={`flex-1 rounded-xl border px-4 py-2.5 text-xs font-bold transition ${
                  preferences.density === d
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border bg-card"
                }`}
              >
                {d}
              </button>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Text Scale</CardTitle>
          </CardHeader>
          <CardContent className="flex gap-3">
            {(["DEFAULT", "LARGE"] as TextScaleMode[]).map((ts) => (
              <button
                key={ts}
                type="button"
                onClick={() => void updatePreferences({ textScale: ts })}
                className={`flex-1 rounded-xl border px-4 py-2.5 text-xs font-bold transition ${
                  preferences.textScale === ts
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border bg-card"
                }`}
              >
                {ts}
              </button>
            ))}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            Live Theme Preview {syncing ? "· Syncing..." : ""}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="rounded-xl border border-border bg-muted p-4 flex items-center justify-between">
            <div>
              <div className="font-bold text-sm">Today&apos;s POS Sales</div>
              <div className="text-xs text-muted-foreground">Live preview in {resolvedTheme} mode</div>
            </div>
            <span className="rounded-lg bg-primary px-3 py-1.5 text-xs font-bold text-primary-foreground">
              ₹14,820.00
            </span>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
