import { NextResponse } from "next/server";
import { z } from "zod";
import { extractNeonApiKey, listBranches, NeonApiError } from "@/lib/neon-api";

const BodySchema = z.object({
  projectId: z.string().min(1),
});

export async function POST(request: Request) {
  try {
    const apiKey = extractNeonApiKey(request);
    const { projectId } = BodySchema.parse(await request.json());
    const branches = await listBranches(apiKey, projectId);
    return NextResponse.json({ branches });
  } catch (err) {
    const status = err instanceof NeonApiError ? err.status : 400;
    const message = err instanceof Error ? err.message : "Failed to list branches";
    return NextResponse.json({ error: message }, { status });
  }
}
