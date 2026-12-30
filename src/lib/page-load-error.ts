/** True when part of a page could not be downloaded: the connection dropped, or a new version replaced the file. */
export function isPageLoadError(error: unknown): boolean {
  const e = error as { name?: string; message?: string } | null;
  return (
    e?.name === "ChunkLoadError" ||
    /loading (css )?chunk .* failed|failed to fetch dynamically imported module|error loading dynamically imported module|importing a module script failed/i.test(
      e?.message ?? ""
    )
  );
}

const WINDOW_MS = 2 * 60_000;
const MAX_RELOADS = 3;

/** Notes one automatic reload; null when there were too many lately, so a page can never reload for ever. */
export function nextReloadLog(saved: string | null, now: number): string | null {
  let times: number[] = [];
  try {
    const parsed = JSON.parse(saved ?? "[]");
    if (Array.isArray(parsed)) times = parsed.filter((t) => typeof t === "number" && t <= now && now - t < WINDOW_MS);
  } catch {}
  return times.length >= MAX_RELOADS ? null : JSON.stringify([...times, now]);
}

export const RELOAD_LOG_KEY = "restronex_page_reloads";

/**
 * Runs in <head>, before any page code. If one of our own files fails while the page is first opening, there
 * is no error screen yet and the page would stay on its grey placeholders for minutes. Says what is wrong,
 * waits until the site answers and reloads, with the same limit. After the first load the error screens
 * (use-page-load-recovery) take over, so a bill in progress is never reloaded from here.
 */
export const FIRST_LOAD_RECOVERY_SCRIPT = `(function(){var busy=false,loaded=document.readyState==="complete";
window.addEventListener("load",function(){loaded=true});
window.addEventListener("error",function(ev){var t=ev.target;if(busy||loaded||!t||!t.tagName)return;
var u=t.tagName==="SCRIPT"?t.src:t.tagName==="LINK"&&t.rel==="stylesheet"?t.href:"";
if(!u||u.indexOf(location.origin+"/_next/static/")!==0)return;busy=true;
var box=document.createElement("div");box.setAttribute("role","status");
box.className="fixed inset-x-4 bottom-20 z-[200] mx-auto max-w-md rounded-2xl border border-border bg-surface p-4 text-center text-sm text-foreground shadow-lg";
var msg=document.createElement("p");msg.textContent="Internet problem. RestroNex is trying to open this page again.";
var b=document.createElement("button");b.type="button";b.textContent="Reload";
b.className="mt-3 min-h-11 rounded-xl bg-primary px-5 text-sm font-bold text-primary-foreground";
b.onclick=function(){location.reload()};box.appendChild(msg);box.appendChild(b);document.documentElement.appendChild(box);
function next(saved,now){var a=[];try{var p=JSON.parse(saved||"[]");if(Array.isArray(p))a=p.filter(function(t){return typeof t==="number"&&t<=now&&now-t<${WINDOW_MS}})}catch(e){}
return a.length>=${MAX_RELOADS}?null:JSON.stringify(a.concat(now))}
function check(){fetch("/sw-version.js",{cache:"no-store"}).then(function(r){if(!r.ok)throw 0;var log=null;
try{log=next(sessionStorage.getItem("${RELOAD_LOG_KEY}"),Date.now());if(log)sessionStorage.setItem("${RELOAD_LOG_KEY}",log)}catch(e){log=null}
if(log)location.reload();else msg.textContent="Part of this page still could not be loaded. Please check the internet, then press Reload."
}).catch(function(){setTimeout(check,3000)})}
setTimeout(check,1000)},true)})();`;
