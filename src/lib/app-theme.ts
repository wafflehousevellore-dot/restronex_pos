/**
 * Which theme a page uses.
 *
 * - "app" screens (sign-in and everything after it) are dark unless this user has chosen otherwise.
 * - "site" screens (the public website) keep their own light/dark choice, untouched by the app's.
 */
export type ScreenKind = "app" | "site";
export type AppThemeMode = "LIGHT" | "DARK" | "SYSTEM";

export const SITE_THEME_KEY = "restronex-theme";
export const APP_APPEARANCE_KEY = "restronex_appearance";
export const APP_THEME_COLOR = "#0F1014";

const APP_PREFIXES = ["/app", "/staff", "/login", "/owner", "/sign-in"];

export function getScreenKind(pathname: string | null | undefined): ScreenKind {
  const path = pathname || "/";
  return APP_PREFIXES.some((p) => path === p || path.startsWith(`${p}/`)) ? "app" : "site";
}

/** Preferences never saved by the user carry the epoch timestamp: that means "no choice made". */
export function hasChosenAppearance(updatedAt: unknown): boolean {
  return typeof updatedAt === "string" && Date.parse(updatedAt) > 0;
}

/** The app is dark by default; only a saved choice changes that. */
export function resolveAppMode(prefs: { mode?: unknown; updatedAt?: unknown } | null | undefined): AppThemeMode {
  if (!prefs || !hasChosenAppearance(prefs.updatedAt)) return "DARK";
  return prefs.mode === "LIGHT" || prefs.mode === "SYSTEM" ? prefs.mode : "DARK";
}

/** Runs before first paint, so neither the app nor the website flashes the wrong theme. */
export const THEME_INIT_SCRIPT = `(function(){try{var r=document.documentElement,p=location.pathname,a=${JSON.stringify(
  APP_PREFIXES
)}.some(function(x){return p===x||p.indexOf(x+"/")===0}),s=!!(window.matchMedia&&matchMedia("(prefers-color-scheme: dark)").matches),d;if(a){d=true;try{var v=JSON.parse(localStorage.getItem("${APP_APPEARANCE_KEY}")||"null");if(v&&Date.parse(v.updatedAt)>0){d=v.mode==="SYSTEM"?s:v.mode!=="LIGHT"}}catch(e){}}else{var t=localStorage.getItem("${SITE_THEME_KEY}");d=t==="dark"||((!t||t==="system")&&s)}r.dataset.screen=a?"app":"site";r.dataset.theme=d?"dark":"light";r.classList.toggle("dark",d);r.style.colorScheme=d?"dark":"light"}catch(e){}})();`;
