import { NextResponse } from "next/server";
import { unauthorizedAdminResponse } from "@/lib/admin/api-auth";
import { getAdminSessionFromRequest } from "@/lib/admin/session";
import { BreckenRequestError, parseAssessmentPreferences } from "@/lib/brecken/assessment-input";
import { MAX_BRECKEN_REQUEST_BYTES } from "@/lib/brecken/media-policy";
import { createBreckenAssessment } from "@/lib/brecken/service";
import * as Sentry from "@/lib/sentry-runtime-cloudflare";

export const dynamic = "force-dynamic";
// Must stay a literal for Next segment config. Keep in sync with BRECKEN_ANALYZE_MAX_DURATION_SECONDS.
export const maxDuration = 60;

async function readAssessmentForm(request: Request) {
  const contentType = request.headers.get("content-type");
  if (!request.body || !contentType?.toLowerCase().startsWith("multipart/form-data;")) {
    throw new BreckenRequestError("Send an assessment form with a supported file.", 415);
  }
  if (Number(request.headers.get("content-length")) > MAX_BRECKEN_REQUEST_BYTES) {
    throw new BreckenRequestError("The assessment upload exceeds the 20 MiB file limit.", 413);
  }

  let received = 0;
  const limited = request.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      received += chunk.byteLength;
      if (received > MAX_BRECKEN_REQUEST_BYTES) throw new Error("Assessment body limit exceeded.");
      controller.enqueue(chunk);
    }
  }));
  try {
    return await new Response(limited, { headers: { "content-type": contentType } }).formData();
  } catch {
    if (received > MAX_BRECKEN_REQUEST_BYTES) throw new BreckenRequestError("The assessment upload exceeds the 20 MiB file limit.", 413);
    throw new BreckenRequestError("Unable to read the assessment upload. Choose the file again and retry.");
  }
}

export async function POST(request: Request) {
  const session = getAdminSessionFromRequest(request);
  if (!session) return unauthorizedAdminResponse();
  try {
    const form = await readAssessmentForm(request);
    const media = form.get("media");
    if (form.getAll("media").length > 1 || (media !== null && !(media instanceof File))) {
      throw new BreckenRequestError("Attach one supported image or video.");
    }
    let focusAreas: unknown;
    try {
      focusAreas = JSON.parse(String(form.get("focusAreas") ?? "[]"));
    } catch {
      throw new BreckenRequestError("Choose supported focus areas.");
    }
    const preferences = parseAssessmentPreferences(form.get("assessmentType") ?? "observational", focusAreas);
    const result = await createBreckenAssessment({
      session,
      concern: String(form.get("concern") ?? ""),
      file: media,
      dogExternalId: String(form.get("dogExternalId") ?? ""),
      submissionId: String(form.get("submissionId") ?? ""),
      preferences,
      abortSignal: request.signal
    });
    return NextResponse.json(result.assessment, { status: result.created ? 201 : 200, headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof BreckenRequestError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    Sentry.withScope((scope) => {
      scope.setTag("product", "brecken");
      scope.setTag("brecken.route", "analyze");
      scope.setContext("request", { method: "POST", path: "/api/brecken/analyze" });
      Sentry.captureException(error);
    });
    return NextResponse.json({ error: "Brecken could not complete the assessment. Try again." }, { status: 503 });
  }
}
