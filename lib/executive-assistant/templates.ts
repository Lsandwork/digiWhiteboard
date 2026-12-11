import { escapeHtml } from "@/lib/executive-assistant/escape";
import type { OperationalRegister } from "@/lib/executive-assistant/register-types";
import { absoluteAdminDeepLink } from "@/lib/executive-assistant/deep-links";

const REGISTER_EMAIL_LIMIT = 45;

const FOOTER =
  "Fitdog Executive Assistant — read-only management intelligence. This message was generated automatically; reply is not monitored.";

export function renderEventEmail(input: {
  title: string;
  body: string;
  adminPath?: string | null;
  urgent: boolean;
}): { subject: string; html: string; text: string } {
  const subject = input.urgent ? `[URGENT] ${input.title}` : input.title;
  const pathLine = input.adminPath ? `Open in portal: https://fitdog.ruffops.com${input.adminPath}` : "";
  const text = [input.title, "", input.body, pathLine, "", FOOTER].filter(Boolean).join("\n");
  const html = `<!DOCTYPE html><html><body style="font-family:system-ui,sans-serif;line-height:1.5;color:#111">
  <h2 style="margin:0 0 12px">${escapeHtml(input.title)}</h2>
  ${input.urgent ? `<p style="color:#b91c1c;font-weight:600">Urgent — immediate attention</p>` : ""}
  <pre style="white-space:pre-wrap;font-family:inherit">${escapeHtml(input.body)}</pre>
  ${input.adminPath ? `<p><a href="https://fitdog.ruffops.com${escapeHtml(input.adminPath)}">Open in Fitdog portal</a></p>` : ""}
  <hr><p style="font-size:12px;color:#555">${escapeHtml(FOOTER)}</p>
  </body></html>`;
  return { subject, html, text };
}

export function renderBriefingEmail(input: {
  slotLabel: string;
  pacificDate: string;
  catchUp: boolean;
  sections: Array<{ heading: string; lines: string[] }>;
  agendaHints?: string[];
}): { subject: string; html: string; text: string } {
  const prefix = input.catchUp ? "[Catch-up] " : "";
  const subject = `${prefix}Fitdog management briefing — ${input.slotLabel} (${input.pacificDate})`;
  const textSections = input.sections
    .map((s) => `${s.heading}\n${s.lines.map((l) => `• ${l}`).join("\n")}`)
    .join("\n\n");
  const agenda =
    input.agendaHints && input.agendaHints.length
      ? `\n\nAgenda hints\n${input.agendaHints.map((h) => `• ${h}`).join("\n")}`
      : "";
  const text = [subject, "", textSections, agenda, "", FOOTER].join("\n");
  const htmlParts = input.sections
    .map(
      (s) =>
        `<h3 style="margin:18px 0 6px">${escapeHtml(s.heading)}</h3><ul>${s.lines
          .map((l) => `<li>${escapeHtml(l)}</li>`)
          .join("")}</ul>`
    )
    .join("");
  const agendaHtml =
    input.agendaHints && input.agendaHints.length
      ? `<h3>Agenda hints</h3><ul>${input.agendaHints.map((h) => `<li>${escapeHtml(h)}</li>`).join("")}</ul>`
      : "";
  const html = `<!DOCTYPE html><html><body style="font-family:system-ui,sans-serif;line-height:1.5;color:#111">
  <h2 style="margin:0 0 8px">${escapeHtml(subject)}</h2>
  ${input.catchUp ? `<p style="color:#b45309">Catch-up briefing (scheduled slot was missed while delivery was disabled).</p>` : ""}
  ${htmlParts}
  ${agendaHtml}
  <hr><p style="font-size:12px;color:#555">${escapeHtml(FOOTER)}</p>
  </body></html>`;
  return { subject, html, text };
}

export function renderBriefingFromRegister(input: {
  slotLabel: string;
  pacificDate: string;
  catchUp: boolean;
  register: OperationalRegister;
  extraAgenda?: string[];
}): { subject: string; html: string; text: string } {
  const prefix = input.catchUp ? "[Catch-up] " : "";
  const subject = `${prefix}Fitdog management briefing — ${input.slotLabel} (${input.pacificDate})`;
  const s = input.register.summary;
  const headline = [
    `Team Log open: ${s.openTeamLog}`,
    `Support open: ${s.openSupport}`,
    `Issues: ${s.openIssues}`,
    `Follow-ups: ${s.openFollowUps}`,
    `Notices active: ${s.activeNotices}`,
    `Fitdog alerts: ${s.openFitdogAlerts}`
  ].join(" · ");

  const rows = input.register.rows.slice(0, REGISTER_EMAIL_LIMIT);
  const rowLines = rows.map(
    (r) => `[${r.lifecycle}] ${r.source} ${r.title} — ${r.status} (upd ${r.updatedAt ?? r.createdAt})`
  );

  const outages =
    input.register.outages.length > 0
      ? `\n\nSource outages:\n${input.register.outages.map((o) => `• ${o}`).join("\n")}`
      : "";
  const freshnessLines = input.register.moduleFreshness
    .filter((m) => m.staleWarning || m.loadError)
    .map((m) => m.staleWarning || `${m.module} load error: ${m.loadError}`);
  const agenda = [...input.register.missingExpectations, ...freshnessLines, ...(input.extraAgenda ?? [])];
  const agendaBlock =
    agenda.length > 0 ? `\n\nAgenda / gaps\n${agenda.map((h) => `• ${h}`).join("\n")}` : "";

  const portal = absoluteAdminDeepLink("executive_assistant");
  const text = [subject, "", headline, "", ...rowLines, agendaBlock, outages, "", `Full workspace: ${portal}`, "", FOOTER].join(
    "\n"
  );

  const htmlRows = rows
    .map(
      (r) =>
        `<li><strong>[${escapeHtml(r.lifecycle)}]</strong> ${escapeHtml(r.source)} — ${escapeHtml(r.title)} <em>${escapeHtml(r.status)}</em> <span style="color:#666">${escapeHtml(r.updatedAt ?? r.createdAt ?? "")}</span></li>`
    )
    .join("");
  const html = `<!DOCTYPE html><html><body style="font-family:system-ui,sans-serif;line-height:1.5;color:#111">
  <h2>${escapeHtml(subject)}</h2>
  ${input.catchUp ? `<p style="color:#b45309">Catch-up briefing.</p>` : ""}
  <p>${escapeHtml(headline)}</p>
  <h3>Register (top ${REGISTER_EMAIL_LIMIT})</h3>
  <ul>${htmlRows}</ul>
  ${input.register.outages.length ? `<h3>Outages</h3><ul>${input.register.outages.map((o) => `<li>${escapeHtml(o)}</li>`).join("")}</ul>` : ""}
  ${agenda.length ? `<h3>Agenda / gaps</h3><ul>${agenda.map((h) => `<li>${escapeHtml(h)}</li>`).join("")}</ul>` : ""}
  <p><a href="${portal}">Open Executive Assistant workspace</a></p>
  <hr><p style="font-size:12px;color:#555">${escapeHtml(FOOTER)}</p>
  </body></html>`;
  return { subject, html, text };
}