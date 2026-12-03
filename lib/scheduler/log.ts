type LogValue = string | number | boolean | null;

/** Structured logs. Callers may pass codes and counts only, never payloads or secrets. */
export function schedulerLog(
  level: "info" | "error",
  event: string,
  fields: Record<string, LogValue> = {}
): void {
  const line = JSON.stringify({ event, ...fields });
  if (level === "error") console.error(line);
  else console.info(line);
}
