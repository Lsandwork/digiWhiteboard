import { NextResponse } from "next/server";
import { isAdminRequest, unauthorizedAdminResponse } from "@/lib/admin/api-auth";
import { getAdminSessionFromRequest } from "@/lib/admin/session";
import { getUserAccess } from "@/lib/admin/user-access";
import {
  executiveAssistantOperational,
  executiveRecipientEmail,
  loadExecutiveAssistantSettings,
  saveExecutiveAssistantSettings
} from "@/lib/executive-assistant/config";
import { draftExecutiveAssistantReply } from "@/lib/executive-assistant/ask";
import {
  assertExecutiveReadOnlyAction,
  ExecutiveReadOnlyViolationError
} from "@/lib/executive-assistant/forbidden-writes";
import { canAskExecutiveAssistant, canViewExecutiveAssistant } from "@/lib/executive-assistant/permissions";
import { buildManagementSnapshot } from "@/lib/executive-assistant/snapshot";
import { buildOperationalRegister } from "@/lib/executive-assistant/register";
import { persistExecutiveEventEmail } from "@/lib/executive-assistant/events";
import { listExecutiveOutboxHistory } from "@/lib/executive-assistant/outbox";
import { getServiceSupabase } from "@/lib/supabase/server";
import { isSuperAdminAccess, isSuperAdminLegacyRole } from "@/lib/admin/permissions";

export const dynamic = "force-dynamic";

async function sessionContext(request: Request) {
  const session = getAdminSessionFromRequest(request);
  const supabase = getServiceSupabase();
  const access = session?.adminUserId
    ? await getUserAccess(supabase, session.adminUserId, session.role, session.email)
    : null;
  return { session, access, supabase };
}

export async function GET(request: Request) {
  if (!isAdminRequest(request)) return unauthorizedAdminResponse();
  const { session, access, supabase } = await sessionContext(request);
  if (!canViewExecutiveAssistant(access, session?.role)) {
    return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  }

  const settings = await loadExecutiveAssistantSettings(supabase);
  const [snapshot, register, outbox] = await Promise.all([
    buildManagementSnapshot(supabase),
    buildOperationalRegister(supabase),
    listExecutiveOutboxHistory(supabase, 50)
  ]);
  const recipient = executiveRecipientEmail();
  return NextResponse.json({
    settings,
    operational: executiveAssistantOperational(settings),
    recipient_configured: Boolean(recipient),
    approved_recipient_hint: "lonnie@fitdog.com",
    snapshot,
    register,
    outbox,
    gemini_configured: Boolean(process.env.GEMINI_API_KEY?.trim()),
    resend_configured: Boolean(process.env.RESEND_API_KEY?.trim() && process.env.RUFFLY_EMAIL_FROM?.trim()),
    enrichment_default: false
  });
}

export async function POST(request: Request) {
  if (!isAdminRequest(request)) return unauthorizedAdminResponse();
  const { session, access, supabase } = await sessionContext(request);
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const action = typeof body.action === "string" ? body.action : "";

  try {
    assertExecutiveReadOnlyAction(action === "ask" ? "ask" : action);
  } catch (error) {
    if (error instanceof ExecutiveReadOnlyViolationError) {
      return NextResponse.json({ error: error.message }, { status: error.httpStatus });
    }
    throw error;
  }

  if (action === "ask") {
    if (!canAskExecutiveAssistant(access, session?.role)) {
      return NextResponse.json({ error: "Forbidden." }, { status: 403 });
    }
    const prompt = typeof body.prompt === "string" ? body.prompt : "";
    const draft = await draftExecutiveAssistantReply(supabase, {
      prompt,
      askedByUserId: session?.adminUserId ?? null
    });
    return NextResponse.json({ ok: true, draft, auto_send: false });
  }

  if (action === "save_settings") {
    if (!isSuperAdminLegacyRole(session?.role) && !isSuperAdminAccess(access)) {
      return NextResponse.json({ error: "Only Super Admin can change assistant settings." }, { status: 403 });
    }
    const current = await loadExecutiveAssistantSettings(supabase);
    const next = {
      ...current,
      enabled: body.enabled === true,
      qaMode: body.qaMode !== false,
      qaLabel: typeof body.qaLabel === "string" ? body.qaLabel.slice(0, 80) : current.qaLabel,
      includeGeminiEnrichment: body.includeGeminiEnrichment === true
    };
    await saveExecutiveAssistantSettings(supabase, next);
    return NextResponse.json({ ok: true, settings: next });
  }

  if (action === "send_test") {
    if (!canAskExecutiveAssistant(access, session?.role)) {
      return NextResponse.json({ error: "Forbidden." }, { status: 403 });
    }
    await persistExecutiveEventEmail(supabase, {
      eventType: "test",
      title: "Executive assistant test",
      body: "This is a labeled test message from the Fitdog executive assistant workspace.",
      urgent: false,
      dedupeKey: `test:${Date.now()}`,
      adminPath: "/admin?board=staff&tab=executive_assistant"
    });
    return NextResponse.json({ ok: true });
  }

  return NextResponse.json({ error: "Unsupported action." }, { status: 400 });
}