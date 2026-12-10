import { NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { buildFunctionZip } from "@/lib/function-packager";
import {
  deployNeonFunction,
  extractNeonApiKey,
  getBranch,
  getNeonFunction,
  NeonApiError,
  resolveBranchDatabaseUrl,
} from "@/lib/neon-api";
import { syncWorkflowSchedule } from "@/lib/schedule-sync";
import {
  copyWorkflowOntoBranch,
  ensureNodeRunnerSchema,
  getWorkflow,
  updateWorkflowDeployment,
} from "@/lib/user-db";
import {
  isReservedSecretKey,
  makeFunctionSlug,
  normalizeSecretKey,
  WorkflowDefinitionSchema,
} from "@/lib/workflow-types";

const BodySchema = z.object({
  projectId: z.string().min(1),
  sourceBranchId: z.string().min(1),
  targetBranchId: z.string().min(1),
  workflowId: z.string().min(1),
  name: z.string().min(1).max(100),
  description: z.string().max(400).optional(),
  definition: WorkflowDefinitionSchema,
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

    if (body.sourceBranchId === body.targetBranchId) {
      return NextResponse.json(
        { error: "Promote deploys onto the branch this experiment was created from" },
        { status: 400 },
      );
    }

    const source = await getBranch(apiKey, body.projectId, body.sourceBranchId);
    if (source.parent_id && source.parent_id !== body.targetBranchId) {
      return NextResponse.json(
        { error: "Promote deploys onto the branch this experiment was created from" },
        { status: 400 },
      );
    }

    const [{ databaseUrl }, sourceDb] = await Promise.all([
      resolveBranchDatabaseUrl(apiKey, body.projectId, body.targetBranchId),
      resolveBranchDatabaseUrl(apiKey, body.projectId, body.sourceBranchId),
    ]);
    await ensureNodeRunnerSchema(databaseUrl);

    const sourceWorkflow = await getWorkflow(sourceDb.databaseUrl, body.workflowId).catch(
      () => null,
    );
    const slug = sourceWorkflow?.slug || makeFunctionSlug(body.name, body.workflowId);

    const workflow = await copyWorkflowOntoBranch(databaseUrl, {
      id: body.workflowId,
      name: body.name,
      description: body.description ?? "",
      slug,
      definition: body.definition,
      summary: `Promoted from ${source.name}`,
    });

    const zipBytes = buildFunctionZip({
      workflowId: workflow.id,
      workflowName: workflow.name,
      version: workflow.version,
      definition: workflow.definition,
    });

    const existingFunction = await getNeonFunction(
      apiKey,
      body.projectId,
      body.targetBranchId,
      workflow.slug,
    );

    const webhookNode = workflow.definition.nodes.find((n) => n.type === "webhook_trigger");
    const requireSecret = webhookNode ? webhookNode.config?.requireSecret !== false : true;

    let generatedWebhookSecret: string | null = null;
    let environment: Record<string, string> | undefined;

    // An existing parent function keeps its keys. Omitted environment inherits them.
    if (!existingFunction) {
      environment = {};
      if (body.extraEnv) {
        for (const [k, v] of Object.entries(body.extraEnv)) {
          const key = normalizeSecretKey(k);
          if (key && v.trim().length > 0 && !isReservedSecretKey(key)) {
            environment[key] = v;
          }
        }
      }
      if (requireSecret) {
        const secret = `nr_live_${randomBytes(18).toString("hex")}`;
        environment.NODERUNNER_WEBHOOK_SECRET = secret;
        generatedWebhookSecret = secret;
      }
    }

    let deployment;
    try {
      deployment = await deployNeonFunction(
        apiKey,
        body.projectId,
        body.targetBranchId,
        workflow.slug,
        {
          zipBytes,
          environment,
          runtime: "nodejs24",
        },
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : "Deployment failed";
      return NextResponse.json(
        {
          error: `Saved the workflow on the parent branch, but the function deploy failed: ${message}`,
          workflow,
          graphSaved: true,
        },
        { status: 502 },
      );
    }

    const functionInfo = await getNeonFunction(
      apiKey,
      body.projectId,
      body.targetBranchId,
      workflow.slug,
    );

    const schedule = await syncWorkflowSchedule({
      apiKey,
      projectId: body.projectId,
      branchId: body.targetBranchId,
      slug: workflow.slug,
      definition: workflow.definition,
      existingTriggerId: workflow.trigger_id,
    });

    const updated = await updateWorkflowDeployment(databaseUrl, {
      workflowId: workflow.id,
      deployedVersion: workflow.version,
      invocationUrl: functionInfo?.invocation_url || workflow.invocation_url || "",
      webhookSecretHint: generatedWebhookSecret ? maskSecret(generatedWebhookSecret) : undefined,
      triggerId: schedule.triggerId,
      triggerCron: schedule.triggerCron,
      status: deployment.status === "failed" ? "error" : "deployed",
    });

    return NextResponse.json({
      workflow: updated,
      deployment,
      functionInfo,
      webhookSecret: generatedWebhookSecret,
      triggerWarning: schedule.warning,
      preservedEnvironment: Boolean(existingFunction),
      graphSaved: true,
    });
  } catch (err) {
    const status = err instanceof NeonApiError ? err.status : 400;
    const message = err instanceof Error ? err.message : "Promote failed";
    return NextResponse.json({ error: message }, { status });
  }
}
