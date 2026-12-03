/**
 * Gingr custom_animal_icons store a Font Awesome class in `class` / `className`
 * (Font Awesome 4 names such as fa-fighter-jet, fa-paw, and fa-refresh, plus
 * the FA5 aliases fa-sync and fa-redo). The glyph is that class rendered with
 * the vendored Font Awesome 4.7 font in app/gingr-animal-icons.css.
 */

const STYLE_TOKENS = new Set(["fa", "fas", "far", "fal", "fab", "fad"]);
const ICON_TOKEN = /^(?:fa|fas|far|fal|fab|fad|fa-[a-z0-9]+(?:-[a-z0-9]+)*)$/;

export function gingrIconFontClass(className: string | null | undefined): string | null {
  const tokens = String(className ?? "")
    .trim()
    .split(/\s+/)
    .filter((token) => ICON_TOKEN.test(token));
  const icon = tokens.find((token) => token.startsWith("fa-"));
  if (!icon) return null;
  const style = tokens.find((token) => STYLE_TOKENS.has(token));
  return `${style ?? "fa"} ${icon}`;
}

export function gingrIconTitle(value: string | null | undefined): string | null {
  const title = String(value ?? "")
    .replace(/<[^>]+>/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return title ? title.slice(0, 80) : null;
}
