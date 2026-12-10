import { NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import {
  deployNeonFunction,
  extractNeonApiKey,
  getNeonFunction,
  NeonApiError,
  resolveBranchDatabaseUrl,
} from "@/lib/neon-api";
import { buildFunctionZip } from "@/lib/function-packager";
import { syncWorkflowSchedule } from "@/lib/schedule-sync";
import {
  ensureNodeRunnerSchema,
  getWorkflow,
  saveWorkflowVersion,
  updateWorkflowDeployment,
} from "@/lib/user-db";
import {
  isReservedSecretKey,
  normalizeSecretKey,
  WorkflowDefinitionSchema,
} from "@/lib/workflow-types";

const BodySchema = z.object({
  projectId: z.string().min(1),
  branchId: z.string().min(1),
  workflowId: z.string().min(1),
  name: z.string().min(1).max(100).optional(),
  description: z.string().max(400).optional(),
  definition: WorkflowDefinitionSchema,
  customWebhookSecret: z.string().max(256).optional(),
  extraEnv: z.record(z.string(), z.string()).optional(),
});

function maskSecret(secret: string): string {
  if (secret.length <= 10) return "••••••••";
  return `${secret.slice(0, 10)}••••••`;
}

export async function POST(request: Request) {
  try {
    const apiKey = extractNeonApiKey(request);
    const body = BodySchema.parse(await request.json());

    const { databaseUrl } = await resolveBranchDatabaseUrl(
      apiKey,
      body.projectId,
      body.branchId,
    );
    await ensureNodeRunnerSchema(databaseUrl);

    let workflow = await getWorkflow(databaseUrl, body.workflowId);
    if (!workflow) {
      return NextResponse.json({ error: "Workflow not found" }, { status: 404 });
    }

    // Save a fresh version snapshot before deploying if definition changed
    const defChanged =
      JSON.stringify(workflow.definition) !== JSON.stringify(body.definition) ||
      (body.name && body.name !== workflow.name);
    if (defChanged) {
      workflow = await saveWorkflowVersion(databaseUrl, {
        workflowId: workflow.id,
        name: body.name ?? workflow.name,
        description: body.description ?? workflow.description,
        definition: body.definition,
        summary: `Pre-deploy snapshot`,
      });
    }

    // Build deployable function.zip (pre-bundled Node 24 ESM runner + workflow.json)
    const zipBytes = buildFunctionZip({
      workflowId: workflow.id,
      workflowName: workflow.name,
      version: workflow.version,
      definition: workflow.definition,
    });

    const webhookNode = workflow.definition.nodes.find(
      (n) => n.type === "webhook_trigger",
    );
    const requireSecret = webhookNode
      ? webhookNode.config?.requireSecret !== false
      : true;

    let generatedWebhookSecret: string | null = null;
    const environment: Record<string, string> = {};

    if (body.extraEnv) {
      for (const [k, v] of Object.entries(body.extraEnv)) {
        const key = normalizeSecretKey(k);
        if (key && v.trim().length > 0 && !isReservedSecretKey(key)) {
          environment[key] = v;
        }
      }
    }

    if (requireSecret) {
      const secret =
        body.customWebhookSecret?.trim() ||
        `nr_live_${randomBytes(18).toString("hex")}`;
      environment.NODERUNNER_WEBHOOK_SECRET = secret;
      generatedWebhookSecret = secret;
    }

    // Deploy Function to the user's Neon branch
    const deployment = await deployNeonFunction(
      apiKey,
      body.projectId,
      body.branchId,
      workflow.slug,
      {
        zipBytes,
        environment,
        runtime: "nodejs24",
      },
    );

    const functionInfo = await getNeonFunction(
      apiKey,
      body.projectId,
      body.branchId,
      workflow.slug,
    );

    const schedule = await syncWorkflowSchedule({
      apiKey,
      projectId: body.projectId,
      branchId: body.branchId,
      slug: workflow.slug,
      definition: workflow.definition,
      existingTriggerId: workflow.trigger_id,
    });
    const triggerId = schedule.triggerId;
    const triggerCron = schedule.triggerCron;
    const triggerWarning = schedule.warning;

    const invocationUrl = functionInfo?.invocation_url || workflow.invocation_url || "";

    const updatedWorkflow = await updateWorkflowDeployment(databaseUrl, {
      workflowId: workflow.id,
      deployedVersion: workflow.version,
      invocationUrl,
      webhookSecretHint: generatedWebhookSecret
        ? maskSecret(generatedWebhookSecret)
        : undefined,
      triggerId,
      triggerCron,
      status: deployment.status === "failed" ? "error" : "deployed",
    });

    return NextResponse.json({
      workflow: updatedWorkflow,
      deployment,
      functionInfo,
      webhookSecret: generatedWebhookSecret,
      triggerWarning,
    });
  } catch (err) {
    const status = err instanceof NeonApiError ? err.status : 400;
    const message = err instanceof Error ? err.message : "Deployment failed";
    return NextResponse.json({ error: message }, { status });
  }
}
