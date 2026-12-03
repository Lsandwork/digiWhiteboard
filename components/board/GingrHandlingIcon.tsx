import { gingrIconFontClass } from "@/lib/staff/gingr-animal-icon";

type GingrHandlingIconProps = {
  className?: string | null;
  title?: string | null;
};

/** Renders the Gingr custom_animal_icons Font Awesome class. No substitute glyph. */
export function GingrHandlingIcon({ className, title }: GingrHandlingIconProps) {
  const fontClass = gingrIconFontClass(className);
  if (!fontClass) return null;
  return (
    <i
      className={`gingr-animal-icon ${fontClass}`}
      data-gingr-icon={fontClass}
      title={title ?? undefined}
      aria-hidden
    />
  );
}
