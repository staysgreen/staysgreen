import { themeStyle } from "./data";
import { normalizeStatusPageTheme, normalizeStatusPageThemeMode } from "./registry";
import { ClassicTheme } from "./themes/classic";
import { MinimalTheme } from "./themes/minimal";
import { TerminalTheme } from "./themes/terminal";
import { CardsTheme } from "./themes/cards";
import { WarmTheme } from "./themes/warm";
import type { StatusPageThemeProps } from "./types";
import type { StatusPageThemeId } from "./registry";

const THEME_COMPONENTS = {
  classic: ClassicTheme,
  minimal: MinimalTheme,
  terminal: TerminalTheme,
  cards: CardsTheme,
  warm: WarmTheme,
} as const satisfies Record<StatusPageThemeId, (props: StatusPageThemeProps) => React.ReactNode>;

/**
 * Renders a status page in the selected theme. Pure presentational dispatcher:
 * resolves unknown theme/mode values to safe defaults and exposes them as
 * data attributes so themes.css can switch palettes (including explicit
 * light/dark previews vs. prefers-color-scheme).
 */
export function StatusPageTheme(props: StatusPageThemeProps) {
  const theme = normalizeStatusPageTheme(props.theme);
  const mode = normalizeStatusPageThemeMode(props.mode);
  const Component = THEME_COMPONENTS[theme];
  return (
    <div
      className={`spt-root spt-root--${theme}${props.editor ? " spt-editable" : ""}`}
      data-spt-theme={theme}
      data-spt-mode={mode}
      style={themeStyle(props.accentColor, props.backgroundColor)}
    >
      <Component {...props} theme={theme} mode={mode} />
    </div>
  );
}
