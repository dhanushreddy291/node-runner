import { NextResponse } from "next/server";
import { z } from "zod";
import {
  deleteBranchTrigger,
  deleteNeonFunction,
  extractNeonApiKey,
  NeonApiError,
  resolveBranchDatabaseUrl,
} from "@/lib/neon-api";
import {
  createWorkflow,
  deleteWorkflow,
  ensureNodeRunnerSchema,
  getWorkflow,
  listExecutions,
  listWorkflows,
  listWorkflowVersions,
  restoreWorkflowVersion,
  saveWorkflowVersion,
} from "@/lib/user-db";
import { WorkflowDefinitionSchema } from "@/lib/workflow-types";

const ActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("list"),
    projectId: z.string().min(1),
    branchId: z.string().min(1),
  }),
  z.object({
    action: z.literal("create"),
    projectId: z.string().min(1),
    branchId: z.string().min(1),
    name: z.string().min(1).max(100),
    description: z.string().max(400).optional(),
    definition: WorkflowDefinitionSchema,
    summary: z.string().max(200).optional(),
  }),
  z.object({
    action: z.literal("save"),
    projectId: z.string().min(1),
    branchId: z.string().min(1),
    workflowId: z.string().min(1),
    name: z.string().min(1).max(100).optional(),
    description: z.string().max(400).optional(),
    definition: WorkflowDefinitionSchema,
    summary: z.string().max(200).optional(),
  }),
  z.object({
    action: z.literal("delete"),
    projectId: z.string().min(1),
    branchId: z.string().min(1),
    workflowId: z.string().min(1),
    deleteRemoteFunction: z.boolean().optional(),
  }),
  z.object({
    action: z.literal("versions"),
    projectId: z.string().min(1),
    branchId: z.string().min(1),
    workflowId: z.string().min(1),
  }),
  z.object({
    action: z.literal("restore"),
    projectId: z.string().min(1),
    branchId: z.string().min(1),
    workflowId: z.string().min(1),
    version: z.number().int().positive(),
  }),
  z.object({
    action: z.literal("executions"),
    projectId: z.string().min(1),
    branchId: z.string().min(1),
    workflowId: z.string().min(1),
  }),
]);

export async function POST(request: Request) {
  try {
    const apiKey = extractNeonApiKey(request);
    const body = ActionSchema.parse(await request.json());

    const { databaseUrl } = await resolveBranchDatabaseUrl(
      apiKey,
      body.projectId,
      body.branchId,
    );
    await ensureNodeRunnerSchema(databaseUrl);

    switch (body.action) {
      case "list": {
        const workflows = await listWorkflows(databaseUrl);
        return NextResponse.json({ workflows });
      }
      case "create": {
        const workflow = await createWorkflow(databaseUrl, {
          name: body.name,
          description: body.description,
          definition: body.definition,
          summary: body.summary,
        });
        return NextResponse.json({ workflow });
      }
      case "save": {
        const workflow = await saveWorkflowVersion(databaseUrl, {
          workflowId: body.workflowId,
          name: body.name,
          description: body.description,
          definition: body.definition,
          summary: body.summary,
        });
        return NextResponse.json({ workflow });
      }
      case "delete": {
        const existing = await getWorkflow(databaseUrl, body.workflowId);
        if (existing && body.deleteRemoteFunction) {
          if (existing.trigger_id) {
            await deleteBranchTrigger(
              apiKey,
              body.projectId,
              body.branchId,
              existing.trigger_id,
            ).catch(() => {});
          }
          if (existing.invocation_url) {
            await deleteNeonFunction(
              apiKey,
              body.projectId,
              body.branchId,
              existing.slug,
            ).catch(() => {});
          }
        }
        await deleteWorkflow(databaseUrl, body.workflowId);
        return NextResponse.json({ ok: true });
      }
      case "versions": {
        const versions = await listWorkflowVersions(databaseUrl, body.workflowId);
        return NextResponse.json({ versions });
      }
      case "restore": {
        const workflow = await restoreWorkflowVersion(
          databaseUrl,
          body.workflowId,
          body.version,
        );
        return NextResponse.json({ workflow });
      }
      case "executions": {
        const executions = await listExecutions(databaseUrl, body.workflowId);
        return NextResponse.json({ executions });
      }
    }
  } catch (err) {
    const status = err instanceof NeonApiError ? err.status : 400;
    const message = err instanceof Error ? err.message : "Workflow operation failed";
    return NextResponse.json({ error: message }, { status });
  }
}
