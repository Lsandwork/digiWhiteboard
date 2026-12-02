import { NextResponse } from "next/server";
import { unauthorizedAdminResponse } from "@/lib/admin/api-auth";
import { getAdminSessionFromRequest } from "@/lib/admin/session";
import { BreckenRequestError } from "@/lib/brecken/assessment-input";
import { searchBreckenDogs } from "@/lib/brecken/dogs";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const session = getAdminSessionFromRequest(request);
  if (!session) return unauthorizedAdminResponse();
  try {
    const query = new URL(request.url).searchParams.get("q") ?? "";
    return NextResponse.json({ dogs: await searchBreckenDogs(session, query) }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof BreckenRequestError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: "Unable to search dogs. Try again." }, { status: 503 });
  }
}
