import { NextResponse } from "next/server";
import { z } from "zod";
import { createProject, extractNeonApiKey, NeonApiError } from "@/lib/neon-api";
import { SUPPORTED_REGIONS } from "@/lib/workflow-types";

const CreateProjectBodySchema = z.object({
  name: z.string().min(1).max(64),
  regionId: z.enum(SUPPORTED_REGIONS).default("aws-us-east-2"),
  orgId: z.string().optional(),
});

export async function POST(request: Request) {
  try {
    const apiKey = extractNeonApiKey(request);
    const body = CreateProjectBodySchema.parse(await request.json());

    const created = await createProject(apiKey, {
      name: body.name.trim(),
      regionId: body.regionId,
      orgId: body.orgId || undefined,
    });

    return NextResponse.json({
      project: {
        ...created.project,
        supportedRegion: true,
        hasIpAllow: false,
      },
      branch: created.branch,
    });
  } catch (err) {
    const status = err instanceof NeonApiError ? err.status : 400;
    const message = err instanceof Error ? err.message : "Failed to create Neon project";
    return NextResponse.json({ error: message }, { status });
  }
}
