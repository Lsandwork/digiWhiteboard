import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function getPublicRealtimeConfig() {
  // Read from the running Worker, including when Workers Builds has no local env file.
  const url = Reflect.get(process.env, "NEXT_PUBLIC_SUPABASE_URL")?.trim();
  const anonKey = Reflect.get(process.env, "NEXT_PUBLIC_SUPABASE_ANON_KEY")?.trim();
  const project = /^https:\/\/([a-z0-9]+)\.supabase\.co\/?$/.exec(url ?? "");
  if (!project || !anonKey || !url) return null;

  if (!/^sb_publishable_[A-Za-z0-9_-]+$/.test(anonKey)) {
    const segments = /^[A-Za-z0-9_-]+\.([A-Za-z0-9_-]+)\.[A-Za-z0-9_-]+$/.exec(anonKey);
    if (!segments) return null;
    try {
      const payload = JSON.parse(Buffer.from(segments[1], "base64url").toString("utf8"));
      if (payload.role !== "anon" || payload.ref !== project[1]) return null;
    } catch {
      return null;
    }
  }

  return { url, anonKey };
}

export function GET() {
  const config = getPublicRealtimeConfig();
  if (!config) return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });

  return NextResponse.json(config, { headers: { "Cache-Control": "public, max-age=300" } });
}
