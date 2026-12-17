export type Theme = "light" | "dark" | "system"

export const THEME_STORAGE_KEY = "theme"
/** Broadcast so every mounted theme control stays in sync in the same tab. */
export const THEME_EVENT = "mos-theme-change"

export function isTheme(value: unknown): value is Theme {
  return value === "light" || value === "dark" || value === "system"
}

export function applyTheme(t: Theme) {
  const root = document.documentElement
  const dark =
    t === "dark" ||
    (t === "system" &&
      window.matchMedia("(prefers-color-scheme: dark)").matches)
  root.classList.toggle("dark", dark)
}

/**
 * Runs before hydration to apply the persisted theme (localStorage "theme":
 * "light" | "dark" | "system", default system) and set the OS-following
 * listener. Prevents the light→dark flash on first paint. Paired with
 * <ThemeToggle /> and suppressHydrationWarning on <html>.
 */
export const themeInitScript = `(function(){try{
var root=document.documentElement;
var mql=window.matchMedia("(prefers-color-scheme: dark)");
function apply(){
  var t=localStorage.getItem("theme");
  var dark=t==="dark"||(t!=="light"&&mql.matches);
  root.classList.toggle("dark",dark);
}
apply();
mql.addEventListener("change",function(){if(!localStorage.getItem("theme")||localStorage.getItem("theme")==="system")apply();});
}catch(e){}})();`
