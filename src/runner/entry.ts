import { readFileSync } from "node:fs";
import { timingSafeEqual } from "node:crypto";
import { Pool } from "pg";
import { attachDatabasePool, waitUntil } from "@neon/functions";
import { parseTriggerDelivery } from "@neon/functions/triggers";
import { runWorkflow } from "../lib/workflow-engine";
import {
  extractWorkflowSecrets,
  isReservedSecretKey,
  type WorkflowDefinition,
} from "../lib/workflow-types";

interface BundledWorkflowPayload {
  workflowId: string;
  workflowName: string;
  version: number;
  definition: WorkflowDefinition;
}

const payload: BundledWorkflowPayload = JSON.parse(
  readFileSync(new URL("./workflow.json", import.meta.url), "utf8"),
);

// Module-scope pg Pool reused across invocations on the same isolate
let pool: Pool | undefined;
if (process.env.DATABASE_URL) {
  pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    max: 5,
    connectionTimeoutMillis: 15000,
  });
  attachDatabasePool(pool);
}

function safeSecretEquals(provided: string, expected: string): boolean {
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

async function persistExecution(params: {
  executionId: string;
  mode: "webhook" | "schedule";
  status: "success" | "error";
  triggerInput: unknown;
  nodeResults: unknown;
  finalOutput: unknown;
  error: string | null;
  durationMs: number;
}): Promise<void> {
  if (!pool) return;
  try {
    await pool.query(
      `INSERT INTO noderunner.executions
        (id, workflow_id, workflow_version, mode, status, trigger_input, node_results, final_output, error, duration_ms, finished_at)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8::jsonb, $9, $10, NOW())`,
      [
        params.executionId,
        payload.workflowId,
        payload.version,
        params.mode,
        params.status,
        JSON.stringify(params.triggerInput ?? {}),
        JSON.stringify(params.nodeResults ?? []),
        JSON.stringify(params.finalOutput ?? null),
        params.error,
        params.durationMs,
      ],
    );
  } catch (err) {
    console.error("[noderunner] failed to record execution:", err);
  }
}

function getAiGatewayConfig() {
  const baseUrl = process.env.NEON_AI_GATEWAY_BASE_URL;
  const token = process.env.NEON_AI_GATEWAY_TOKEN;
  if (!baseUrl || !token) return undefined;
  return { baseUrl, token };
}

function getWorkflowSecrets(): Record<string, string> {
  const secrets: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (typeof value === "string" && value.length > 0 && !isReservedSecretKey(key)) {
      secrets[key] = value;
    }
  }
  return secrets;
}

export default {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const pathname = url.pathname.replace(/\/+$/, "") || "/";

    // Health check endpoint
    if (request.method === "GET" && pathname === "/health") {
      const secrets = getWorkflowSecrets();
      const requiredSpecs = extractWorkflowSecrets(payload.definition);
      const missingSecrets = requiredSpecs
        .filter((s) => s.required && !secrets[s.key])
        .map((s) => s.key);
      return Response.json({
        ok: true,
        workflowId: payload.workflowId,
        workflowName: payload.workflowName,
        version: payload.version,
        hasPostgres: Boolean(pool),
        hasAiGateway: Boolean(getAiGatewayConfig()),
        missingSecrets,
        branch: process.env.NEON_BRANCH ?? null,
      });
    }

    // Determine configured trigger routes
    const scheduleNode = payload.definition.nodes.find(
      (n) => n.type === "schedule_trigger",
    );
    const webhookNode = payload.definition.nodes.find(
      (n) => n.type === "webhook_trigger",
    );

    const schedulePath = (
      String(scheduleNode?.config?.functionPath || "/cron").replace(/\/+$/, "") ||
      "/cron"
    );

    // 1. Scheduled Function Trigger path (authenticated via Neon's parseTriggerDelivery)
    if (scheduleNode && request.method === "POST" && pathname === schedulePath) {
      const parsed = await parseTriggerDelivery(request);
      if (!parsed.ok) {
        const status = parsed.error === "invalid_body" ? 400 : 401;
        return Response.json({ ok: false, error: parsed.error }, { status });
      }

      const invocation = parsed.invocation;
      const scheduledAt =
        invocation.type === "schedule"
          ? invocation.data.scheduledAt
          : new Date().toISOString();

      const executionId = `exec_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`;
      const triggerInput = {
        triggerId: invocation.trigger.id,
        triggerName: invocation.trigger.name,
        invocationId: invocation.invocationId,
        scheduledAt,
      };

      const result = await runWorkflow(payload.definition, {
        workflowName: payload.workflowName,
        trigger: {
          mode: "schedule",
          method: "POST",
          path: pathname,
          body: triggerInput,
          scheduledAt,
        },
        db: pool,
        aiGateway: getAiGatewayConfig(),
        secrets: getWorkflowSecrets(),
        blockPrivateHosts: false,
      });

      waitUntil(
        persistExecution({
          executionId,
          mode: "schedule",
          status: result.status,
          triggerInput,
          nodeResults: result.nodeResults,
          finalOutput: result.finalOutput,
          error: result.error,
          durationMs: result.durationMs,
        }),
      );

      return Response.json(
        {
          ok: result.status === "success",
          executionId,
          status: result.status,
          durationMs: result.durationMs,
          output: result.finalOutput,
          error: result.error,
        },
        { status: result.status === "success" ? 200 : 500 },
      );
    }

    // 2. Webhook / HTTP invocation path
    const expectedSecret = process.env.NODERUNNER_WEBHOOK_SECRET;
    const requireSecret =
      webhookNode ? webhookNode.config?.requireSecret !== false : Boolean(expectedSecret);

    if (requireSecret && expectedSecret) {
      const headerSecret = request.headers.get("x-webhook-secret") || "";
      const authHeader = request.headers.get("authorization") || "";
      const bearerSecret = authHeader.toLowerCase().startsWith("bearer ")
        ? authHeader.slice(7).trim()
        : "";
      const candidate = headerSecret || bearerSecret;

      if (!candidate || !safeSecretEquals(candidate, expectedSecret)) {
        return Response.json(
          {
            ok: false,
            error:
              "Unauthorized. Pass x-webhook-secret or Authorization: Bearer <secret>.",
          },
          { status: 401 },
        );
      }
    }

    let body: unknown = {};
    if (request.method !== "GET" && request.method !== "HEAD") {
      const text = await request.text();
      if (text) {
        try {
          body = JSON.parse(text);
        } catch {
          body = { raw: text };
        }
      }
    }

    const query: Record<string, string> = {};
    url.searchParams.forEach((value, key) => {
      query[key] = value;
    });

    const headers: Record<string, string> = {};
    request.headers.forEach((value, key) => {
      const lower = key.toLowerCase();
      if (lower !== "authorization" && lower !== "x-webhook-secret" && lower !== "cookie") {
        headers[lower] = value;
      }
    });

    const executionId = `exec_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`;
    const result = await runWorkflow(payload.definition, {
      workflowName: payload.workflowName,
      trigger: {
        mode: "webhook",
        method: request.method,
        path: pathname,
        query,
        headers,
        body,
      },
      db: pool,
      aiGateway: getAiGatewayConfig(),
      secrets: getWorkflowSecrets(),
      blockPrivateHosts: false,
    });

    waitUntil(
      persistExecution({
        executionId,
        mode: "webhook",
        status: result.status,
        triggerInput: { method: request.method, path: pathname, query, body },
        nodeResults: result.nodeResults,
        finalOutput: result.finalOutput,
        error: result.error,
        durationMs: result.durationMs,
      }),
    );

    return Response.json(
      {
        ok: result.status === "success",
        executionId,
        status: result.status,
        durationMs: result.durationMs,
        output: result.finalOutput,
        error: result.error,
        nodes: result.nodeResults,
      },
      { status: result.status === "success" ? 200 : 500 },
    );
  },
};
