import { NextResponse } from "next/server";
import { z } from "zod";
import {
  extractNeonApiKey,
  NeonApiError,
  resolveBranchDatabaseUrl,
} from "@/lib/neon-api";
import {
  ensureNodeRunnerSchema,
  recordExecution,
  withUserDb,
} from "@/lib/user-db";
import { runWorkflow } from "@/lib/workflow-engine";
import { WorkflowDefinitionSchema } from "@/lib/workflow-types";

const BodySchema = z.object({
  projectId: z.string().min(1),
  branchId: z.string().min(1),
  workflowId: z.string().optional(),
  workflowName: z.string().default("Untitled Workflow"),
  workflowVersion: z.number().int().positive().default(1),
  definition: WorkflowDefinitionSchema,
  sampleInput: z.unknown().optional(),
  mode: z.enum(["test", "schedule"]).default("test"),
  secrets: z.record(z.string(), z.string()).optional(),
});

export async function POST(request: Request) {
  try {
    const apiKey = extractNeonApiKey(request);
    const aiBaseUrl = request.headers.get("x-neon-ai-base-url")?.trim() || "";
    const aiToken = request.headers.get("x-neon-ai-token")?.trim() || "";

    const body = BodySchema.parse(await request.json());
    const { databaseUrl } = await resolveBranchDatabaseUrl(
      apiKey,
      body.projectId,
      body.branchId,
    );

    const runResult = await withUserDb(databaseUrl, async (client) => {
      return runWorkflow(body.definition, {
        workflowName: body.workflowName,
        trigger: {
          mode: body.mode,
          method: "POST",
          path: "/test",
          body: body.sampleInput ?? {},
          scheduledAt: body.mode === "schedule" ? new Date().toISOString() : undefined,
        },
        db: client,
        aiGateway:
          aiBaseUrl && aiToken ? { baseUrl: aiBaseUrl, token: aiToken } : undefined,
        secrets: body.secrets,
        blockPrivateHosts: true,
      });
    });

    let execution = null;
    if (body.workflowId) {
      await ensureNodeRunnerSchema(databaseUrl);
      execution = await recordExecution(databaseUrl, {
        workflowId: body.workflowId,
        workflowVersion: body.workflowVersion,
        mode: "test",
        status: runResult.status,
        triggerInput: body.sampleInput ?? {},
        nodeResults: runResult.nodeResults,
        finalOutput: runResult.finalOutput,
        error: runResult.error,
        durationMs: runResult.durationMs,
      }).catch(() => null);
    }

    return NextResponse.json({
      result: runResult,
      execution,
    });
  } catch (err) {
    const status = err instanceof NeonApiError ? err.status : 400;
    const message = err instanceof Error ? err.message : "Test execution failed";
    return NextResponse.json({ error: message }, { status });
  }
}
