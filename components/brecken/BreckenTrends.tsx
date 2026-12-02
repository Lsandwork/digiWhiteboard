"use client";

import { useId, useState } from "react";
import { ChartNoAxesColumnIncreasing, Lightbulb } from "lucide-react";
import {
  Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";
import type { BreckenAssessmentSummary } from "@/lib/brecken/types";
import { BRECKEN_FOCUS_AREAS, type BreckenFocusArea } from "@/lib/brecken/assessment-input";

const FOCUS_AREAS = BRECKEN_FOCUS_AREAS;
type FocusArea = BreckenFocusArea;
const LABELS: Record<FocusArea, string> = { behavior: "Behavior", mobility: "Mobility", condition: "Condition" };
const COLORS: Record<FocusArea, string> = { behavior: "#7c35ed", mobility: "#078cce", condition: "#008b75" };

function dateLabel(date: Date) {
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" }).format(date);
}

export function BreckenTrends({ assessments, pending, partial, unavailable }: { assessments: BreckenAssessmentSummary[]; pending: boolean; partial: boolean; unavailable: boolean }) {
  const [days, setDays] = useState(30);
  const [visible, setVisible] = useState<FocusArea[]>([...FOCUS_AREAS]);
  const selectId = useId();
  // UTC buckets have deterministic day edges and keep the chart stable across locale settings.
  const end = new Date();
  end.setUTCHours(0, 0, 0, 0);
  const day = 86_400_000;
  const span = days === 7 ? 1 : 7;
  const start = end.getTime() - (days - 1) * day;
  const rows = Array.from({ length: Math.ceil(days / span) }, (_, index) => ({
    date: dateLabel(new Date(start + index * span * day)), behavior: 0, mobility: 0, condition: 0,
  }));
  for (const item of assessments) {
    const time = Date.parse(item.createdAt);
    const index = Math.floor((time - start) / (span * day));
    const row = rows[index];
    if (!row || time >= end.getTime() + day || (item.status !== "analyzed" && item.status !== "reviewed")) continue;
    const focusAreas = item.focusAreas ?? [];
    for (const area of FOCUS_AREAS) if (focusAreas.includes(area)) row[area] += 1;
  }
  const hasData = rows.some((row) => visible.some((area) => row[area] > 0));

  return <section className="bk-card bk-trends" aria-labelledby={`${selectId}-heading`}>
    <div className="bk-card-heading"><h3 id={`${selectId}-heading`}><ChartNoAxesColumnIncreasing /> Assessment Trends</h3>
      <label className="sr-only" htmlFor={selectId}>Trend date range</label>
      <select id={selectId} value={days} onChange={(event) => setDays(Number(event.target.value))}>
        <option value={7}>Last 7 Days</option><option value={30}>Last 30 Days</option><option value={90}>Last 90 Days</option>
      </select>
    </div>
    <div className="bk-series" role="group" aria-label="Trend series">{FOCUS_AREAS.map((area) =>
      <button key={area} type="button" aria-pressed={visible.includes(area)} onClick={() => setVisible((current) =>
        current.includes(area) ? current.filter((value) => value !== area) : [...current, area]
      )}><span aria-hidden style={{ background: COLORS[area] }} />{LABELS[area]}</button>
    )}</div>
    {partial && <p className="bk-muted">Counts reflect the assessments loaded so far.</p>}
    {pending ? <p role="status" className="bk-empty">Loading assessment totals…</p> : unavailable ? <p className="bk-empty">Trends are unavailable until saved assessments can be loaded.</p> : hasData ? <>
      <div className="bk-chart" aria-hidden>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={rows} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
            <CartesianGrid vertical={false} strokeDasharray="3 3" /><XAxis dataKey="date" tick={{ fontSize: 10 }} interval="preserveStartEnd" />
            <YAxis width={28} allowDecimals={false} tick={{ fontSize: 10 }} /><Tooltip />
            {visible.map((area) => <Bar key={area} name={LABELS[area]} dataKey={area} fill={COLORS[area]} isAnimationActive={false} />)}
          </BarChart>
        </ResponsiveContainer>
      </div>
      <details className="bk-data-table"><summary>View assessment totals as a table</summary><table><caption>Completed saved assessments by focus area (UTC)</caption>
        <thead><tr><th scope="col">Period starting</th>{visible.map((area) => <th key={area} scope="col">{LABELS[area]}</th>)}</tr></thead>
        <tbody>{rows.map((row) => <tr key={row.date}><th scope="row">{row.date}</th>{visible.map((area) => <td key={area}>{row[area]}</td>)}</tr>)}</tbody>
      </table></details>
    </> : <p className="bk-empty">{visible.length ? "No completed assessments with these focus areas in this time range." : "Select a focus area to view its assessment count."}</p>}
  </section>;
}

export function BreckenInsights({ assessments, state, openAssessment }: {
  assessments: BreckenAssessmentSummary[];
  state: "loading" | "ready" | "failed";
  openAssessment: (id: string) => void;
}) {
  const latest = assessments.find((item) => (item.status === "analyzed" || item.status === "reviewed") && item.actions.length);
  return <section className="bk-card bk-insights" id="brecken-insights" tabIndex={-1} aria-labelledby="bk-insights-label">
    <h3 id="bk-insights-label"><Lightbulb /> Brecken Insights</h3>
    {state === "loading" ? <p className="bk-empty" role="status">Loading saved recommendations…</p>
      : state === "failed" ? <p className="bk-empty">Saved recommendations could not be loaded.</p>
      : latest ? <>
      <p className="bk-insight-copy"><strong>From the latest recorded assessment</strong><span>{latest.actions[0]}</span></p>
      <button type="button" className="bk-link" onClick={() => openAssessment(latest.id)}>Open supporting assessment</button>
      <p className="bk-muted">Observational guidance. A single assessment cannot establish a trend.</p>
    </> : <p className="bk-empty">Recorded recommendations will appear here after a completed assessment. Assessments alone do not establish a clinical trend.</p>}
  </section>;
}
