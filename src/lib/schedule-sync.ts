import {
  createScheduleTrigger,
  deleteBranchTrigger,
  listBranchTriggers,
  updateScheduleTrigger,
} from "@/lib/neon-api";
import type { WorkflowDefinition } from "@/lib/workflow-types";

export async function syncWorkflowSchedule(params: {
  apiKey: string;
  projectId: string;
  branchId: string;
  slug: string;
  definition: WorkflowDefinition;
  existingTriggerId: string | null;
}): Promise<{
  triggerId: string | null;
  triggerCron: string | null;
  warning: string | null;
}> {
  const scheduleNode = params.definition.nodes.find((n) => n.type === "schedule_trigger");
  const triggerId = params.existingTriggerId;

  if (!scheduleNode) {
    if (triggerId) {
      await deleteBranchTrigger(
        params.apiKey,
        params.projectId,
        params.branchId,
        triggerId,
      ).catch(() => {});
    }
    return { triggerId: null, triggerCron: null, warning: null };
  }

  const cron = String(scheduleNode.config?.cron || "0 9 * * *").trim();
  const functionPath = String(scheduleNode.config?.functionPath || "/cron").trim() || "/cron";

  try {
    const existingTriggers = await listBranchTriggers(
      params.apiKey,
      params.projectId,
      params.branchId,
    );
    const match = existingTriggers.find(
      (t) =>
        (triggerId && t.id === triggerId) ||
        (t.type === "schedule" && t.function_slug === params.slug),
    );

    if (match) {
      const updated = await updateScheduleTrigger(
        params.apiKey,
        params.projectId,
        params.branchId,
        match.id,
        {
          functionSlug: params.slug,
          functionPath,
          cron,
          enabled: true,
        },
      );
      return { triggerId: updated.id, triggerCron: cron, warning: null };
    }

    const created = await createScheduleTrigger(params.apiKey, params.projectId, params.branchId, {
      name: `${params.slug}-schedule`,
      functionSlug: params.slug,
      functionPath,
      cron,
      enabled: true,
    });
    return { triggerId: created.id, triggerCron: cron, warning: null };
  } catch (err) {
    return {
      triggerId,
      triggerCron: cron,
      warning:
        err instanceof Error
          ? `Function deployed, but cron trigger could not be synced: ${err.message}`
          : "Function deployed, but cron trigger could not be synced.",
    };
  }
}
