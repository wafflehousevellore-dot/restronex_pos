/**
 * Which theme a page uses. Every page is dark unless someone deliberately picks light.
 *
 * - "app" screens (sign-in, the restaurant and staff apps, Super Admin) follow the user's saved choice.
 * - "site" screens (the public website) keep their own choice, untouched by the app's.
 *
 * THEME_VERSION is the migration for the dark redesign. Light choices saved for the old design are
 * not deleted, they just no longer count: only a choice made since (stamped with this version) does.
 */
export type ScreenKind = "app" | "site";
export type AppThemeMode = "LIGHT" | "DARK" | "SYSTEM";

export const THEME_VERSION = 2;
export const SITE_THEME_KEY = "restronex-theme-v2";
export const APP_APPEARANCE_KEY = "restronex_appearance";
export const APP_THEME_COLOR = "#111318";

const APP_PREFIXES = [
  "/app", "/staff", "/login", "/owner", "/sign-in", "/sign-up",
  "/platform", "/platform-admin", "/organization", "/dashboard",
];

export function getScreenKind(pathname: string | null | undefined): ScreenKind {
  const path = pathname || "/";
  return APP_PREFIXES.some((p) => path === p || path.startsWith(`${p}/`)) ? "app" : "site";
}

/** Preferences never saved by the user carry the epoch timestamp: that means "no choice made". */
export function hasChosenAppearance(updatedAt: unknown): boolean {
  return typeof updatedAt === "string" && Date.parse(updatedAt) > 0;
}

/** True once the light/dark mode was picked in the redesigned app. */
export function isCurrentThemeChoice(themeVersion: unknown): boolean {
  return typeof themeVersion === "number" && themeVersion >= THEME_VERSION;
}

/** The app is dark by default; only a saved choice changes that. */
export function resolveAppMode(
  prefs: { mode?: unknown; updatedAt?: unknown; themeVersion?: unknown } | null | undefined
): AppThemeMode {
  if (!prefs || !hasChosenAppearance(prefs.updatedAt) || !isCurrentThemeChoice(prefs.themeVersion)) return "DARK";
  return prefs.mode === "LIGHT" || prefs.mode === "SYSTEM" ? prefs.mode : "DARK";
}

/** Runs before first paint, so neither the app nor the website flashes the wrong theme. */
export const THEME_INIT_SCRIPT = `(function(){try{var r=document.documentElement,p=location.pathname,a=${JSON.stringify(
  APP_PREFIXES
)}.some(function(x){return p===x||p.indexOf(x+"/")===0}),s=!!(window.matchMedia&&matchMedia("(prefers-color-scheme: dark)").matches),d;if(a){d=true;try{var v=JSON.parse(localStorage.getItem("${APP_APPEARANCE_KEY}")||"null");if(v&&Date.parse(v.updatedAt)>0&&v.themeVersion>=${THEME_VERSION}){d=v.mode==="SYSTEM"?s:v.mode!=="LIGHT"}}catch(e){}}else{var t=localStorage.getItem("${SITE_THEME_KEY}");d=t==="system"?s:t!=="light"}r.dataset.screen=a?"app":"site";r.dataset.theme=d?"dark":"light";r.classList.toggle("dark",d);r.style.colorScheme=d?"dark":"light"}catch(e){}})();`;
