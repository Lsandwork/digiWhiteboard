export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function stripControlChars(value: string): string {
  return value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "");
}

/** Truncate untrusted user text before it enters prompts or email bodies. */
export function sanitizeUserText(value: string, maxLen: number): string {
  return stripControlChars(value).replace(/\s+/g, " ").trim().slice(0, maxLen);
}