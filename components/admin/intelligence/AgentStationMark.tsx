"use client";

import type { IntelligenceAgentId } from "@/lib/intelligence/types";

type Props = {
  agentId: IntelligenceAgentId;
  accent?: string;
  className?: string;
};

/**
 * Original professional vector marks for Intelligence Command Center.
 * Distinct department identifiers and workstation frames (no cartoon mascots).
 */
export function AgentStationMark({ agentId, accent = "#67e8f9", className }: Props) {
  const common = {
    width: "100%",
    height: "100%",
    viewBox: "0 0 96 128",
    role: "img" as const,
    "aria-hidden": true as const,
    className
  };

  switch (agentId) {
    case "grok_command":
      return (
        <svg {...common}>
          <defs>
            <linearGradient id="gc-panel" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={accent} stopOpacity="0.35" />
              <stop offset="100%" stopColor="#0b1220" stopOpacity="0.95" />
            </linearGradient>
          </defs>
          <rect x="10" y="8" width="76" height="112" rx="18" fill="url(#gc-panel)" stroke={accent} strokeOpacity="0.55" />
          <rect x="22" y="22" width="52" height="28" rx="6" fill="#020617" stroke={accent} strokeOpacity="0.7" />
          <path d="M30 30h36M30 36h28M30 42h20" stroke={accent} strokeWidth="2" strokeLinecap="round" />
          <circle cx="48" cy="72" r="16" fill="#111827" stroke={accent} strokeWidth="2.5" />
          <path d="M48 62v20M38 72h20" stroke={accent} strokeWidth="2.5" strokeLinecap="round" />
          <rect x="28" y="96" width="40" height="10" rx="3" fill="#0f172a" stroke={accent} strokeOpacity="0.45" />
        </svg>
      );
    case "atlas":
      return (
        <svg {...common}>
          <rect x="12" y="10" width="72" height="108" rx="16" fill="#0b1528" stroke={accent} strokeOpacity="0.5" />
          <ellipse cx="48" cy="46" rx="22" ry="18" fill="#111827" stroke={accent} strokeWidth="2" />
          <path d="M30 46c4-10 14-16 18-16s14 6 18 16c-4 10-14 16-18 16s-14-6-18-16z" fill="none" stroke={accent} strokeWidth="2" />
          <path d="M48 28v36M26 46h44" stroke={accent} strokeWidth="1.6" opacity="0.7" />
          <rect x="24" y="78" width="48" height="26" rx="5" fill="#020617" stroke={accent} strokeOpacity="0.55" />
          <path d="M30 86h36M30 94h24" stroke={accent} strokeWidth="2" strokeLinecap="round" />
        </svg>
      );
    case "scout":
      return (
        <svg {...common}>
          <rect x="10" y="12" width="76" height="104" rx="16" fill="#08111f" stroke={accent} strokeOpacity="0.5" />
          <path d="M22 78h52l-8 18H30z" fill="#111827" stroke={accent} strokeWidth="2" />
          <circle cx="34" cy="96" r="6" fill="#020617" stroke={accent} />
          <circle cx="62" cy="96" r="6" fill="#020617" stroke={accent} />
          <path d="M28 54c8-18 32-18 40 0" fill="none" stroke={accent} strokeWidth="2.5" strokeLinecap="round" />
          <circle cx="48" cy="42" r="9" fill="#0f172a" stroke={accent} strokeWidth="2" />
          <path d="M48 33v18M39 42h18" stroke={accent} strokeWidth="1.8" />
        </svg>
      );
    case "sentinel":
      return (
        <svg {...common}>
          <path
            d="M48 12l30 12v28c0 24-18 42-30 50C36 94 18 76 18 52V24z"
            fill="#0a1424"
            stroke={accent}
            strokeWidth="2.5"
          />
          <path d="M34 58l10 10 18-22" fill="none" stroke={accent} strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="48" cy="40" r="4" fill={accent} />
        </svg>
      );
    case "meridian":
      return (
        <svg {...common}>
          <rect x="12" y="10" width="72" height="108" rx="16" fill="#0b1322" stroke={accent} strokeOpacity="0.5" />
          <rect x="22" y="24" width="52" height="40" rx="6" fill="#020617" stroke={accent} strokeOpacity="0.65" />
          <path d="M28 54V36l10 8 10-14 10 18" fill="none" stroke={accent} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
          <rect x="24" y="76" width="14" height="28" rx="3" fill="#111827" stroke={accent} strokeOpacity="0.45" />
          <rect x="42" y="68" width="14" height="36" rx="3" fill="#111827" stroke={accent} strokeOpacity="0.55" />
          <rect x="60" y="84" width="14" height="20" rx="3" fill="#111827" stroke={accent} strokeOpacity="0.45" />
        </svg>
      );
    case "harbor":
      return (
        <svg {...common}>
          <rect x="12" y="10" width="72" height="108" rx="16" fill="#0a1526" stroke={accent} strokeOpacity="0.5" />
          <path d="M28 70c0-14 9-24 20-24s20 10 20 24v6H28z" fill="#111827" stroke={accent} strokeWidth="2" />
          <circle cx="48" cy="36" r="12" fill="#0f172a" stroke={accent} strokeWidth="2.2" />
          <path d="M24 92h48" stroke={accent} strokeWidth="2.5" strokeLinecap="round" />
          <path d="M32 84h32M36 100h24" stroke={accent} strokeWidth="2" strokeLinecap="round" opacity="0.7" />
        </svg>
      );
    case "nexus":
      return (
        <svg {...common}>
          <rect x="12" y="10" width="72" height="108" rx="16" fill="#0b1220" stroke={accent} strokeOpacity="0.5" />
          <circle cx="34" cy="40" r="9" fill="#111827" stroke={accent} />
          <circle cx="62" cy="40" r="9" fill="#111827" stroke={accent} />
          <circle cx="48" cy="64" r="9" fill="#111827" stroke={accent} />
          <path d="M34 40h28M34 40l14 24M62 40L48 64" stroke={accent} strokeWidth="2" />
          <rect x="26" y="88" width="44" height="16" rx="4" fill="#020617" stroke={accent} strokeOpacity="0.5" />
        </svg>
      );
    case "pixel":
      return (
        <svg {...common}>
          <rect x="12" y="10" width="72" height="108" rx="16" fill="#0c1424" stroke={accent} strokeOpacity="0.5" />
          <rect x="24" y="26" width="48" height="34" rx="5" fill="#020617" stroke={accent} strokeOpacity="0.7" />
          <rect x="30" y="32" width="12" height="10" fill={accent} opacity="0.85" />
          <rect x="44" y="32" width="12" height="10" fill={accent} opacity="0.45" />
          <rect x="30" y="44" width="12" height="10" fill={accent} opacity="0.35" />
          <rect x="44" y="44" width="18" height="10" fill={accent} opacity="0.65" />
          <path d="M36 78h24M32 88h32M40 98h16" stroke={accent} strokeWidth="2.4" strokeLinecap="round" />
        </svg>
      );
    default:
      return (
        <svg {...common}>
          <rect x="18" y="16" width="60" height="96" rx="16" fill="#0f172a" stroke={accent} strokeOpacity="0.45" />
        </svg>
      );
  }
}
