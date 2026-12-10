import { NextResponse } from "next/server";
import { z } from "zod";
import {
  extractNeonApiKey,
  getNeonFunction,
  listBranchTriggers,
  NeonApiError,
} from "@/lib/neon-api";

const BodySchema = z.object({
  projectId: z.string().min(1),
  branchId: z.string().min(1),
  slug: z.string().min(1),
});

export async function POST(request: Request) {
  try {
    const apiKey = extractNeonApiKey(request);
    const { projectId, branchId, slug } = BodySchema.parse(await request.json());

    const [fn, triggers] = await Promise.all([
      getNeonFunction(apiKey, projectId, branchId, slug),
      listBranchTriggers(apiKey, projectId, branchId),
    ]);

    const matchingTriggers = triggers.filter((t) => t.function_slug === slug);

    return NextResponse.json({
      functionInfo: fn,
      triggers: matchingTriggers,
    });
  } catch (err) {
    const status = err instanceof NeonApiError ? err.status : 400;
    const message = err instanceof Error ? err.message : "Failed to fetch function status";
    return NextResponse.json({ error: message }, { status });
  }
}
