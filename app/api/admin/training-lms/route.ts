import { handleTrainingLmsGet, handleTrainingLmsPost } from "@/lib/training-lms/http";

export const dynamic = "force-dynamic";

export function GET(request: Request) {
  return handleTrainingLmsGet(request);
}

export function POST(request: Request) {
  return handleTrainingLmsPost(request);
}