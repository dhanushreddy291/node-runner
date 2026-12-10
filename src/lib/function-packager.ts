import { zipSync, strToU8 } from "fflate";
import { RUNNER_INDEX_MJS } from "./runner-bundle.generated";
import { extractWorkflowSecrets, type WorkflowDefinition } from "./workflow-types";

export function buildFunctionZip(params: {
  workflowId: string;
  workflowName: string;
  version: number;
  definition: WorkflowDefinition;
}): Uint8Array {
  const workflowJson = JSON.stringify(
    {
      workflowId: params.workflowId,
      workflowName: params.workflowName,
      version: params.version,
      definition: params.definition,
    },
    null,
    2,
  );

  return zipSync(
    {
      "index.mjs": strToU8(RUNNER_INDEX_MJS),
      "workflow.json": strToU8(workflowJson),
    },
    { level: 6 },
  );
}

function graphLabels(definition: WorkflowDefinition): string {
  const label = new Map(definition.nodes.map((node) => [node.id, node.label]));
  const incoming = new Map<string, number>();
  const next = new Map<string, string[]>();
  for (const node of definition.nodes) {
    incoming.set(node.id, 0);
    next.set(node.id, []);
  }
  for (const edge of definition.edges) {
    if (!next.has(edge.source) || !incoming.has(edge.target)) continue;
    next.get(edge.source)!.push(edge.target);
    incoming.set(edge.target, (incoming.get(edge.target) ?? 0) + 1);
  }

  const queue = definition.nodes
    .filter((node) => (incoming.get(node.id) ?? 0) === 0)
    .map((node) => node.id);
  const ordered: string[] = [];
  const seen = new Set<string>();
  while (queue.length > 0) {
    const id = queue.shift()!;
    if (seen.has(id)) continue;
    seen.add(id);
    ordered.push(label.get(id) || id);
    for (const target of next.get(id) ?? []) {
      incoming.set(target, (incoming.get(target) ?? 1) - 1);
      if ((incoming.get(target) ?? 0) <= 0) queue.push(target);
    }
  }
  for (const node of definition.nodes) {
    if (!seen.has(node.id)) ordered.push(node.label);
  }
  return ordered.join(" → ");
}

/**
 * Readable form of the zip `buildFunctionZip` uploads.
 * Keep the runner section aligned with src/runner/entry.ts.
 */
const RUNNER_SOURCE = `import { readFileSync } from "node:fs";
import { timingSafeEqual } from "node:crypto";
import { Pool } from "pg";
import { attachDatabasePool, waitUntil } from "@neon/functions";
import { parseTriggerDelivery } from "@neon/functions/triggers";
import { runWorkflow } from "./workflow-engine";
import { extractWorkflowSecrets, isReservedSecretKey } from "./workflow-types";

const payload = JSON.parse(
  readFileSync(new URL("./workflow.json", import.meta.url), "utf8"),
);

let pool;
if (process.env.DATABASE_URL) {
  pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    max: 5,
    connectionTimeoutMillis: 15000,
  });
  attachDatabasePool(pool);
}

function safeSecretEquals(provided, expected) {
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

async function persistExecution(params) {
  if (!pool) return;
  try {
    await pool.query(
      "INSERT INTO noderunner.executions (id, workflow_id, workflow_version, mode, status, trigger_input, node_results, final_output, error, duration_ms, finished_at) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8::jsonb, $9, $10, NOW())",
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

function getWorkflowSecrets() {
  const secrets = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (typeof value === "string" && value.length > 0 && !isReservedSecretKey(key)) {
      secrets[key] = value;
    }
  }
  return secrets;
}

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const pathname = url.pathname.replace(/\\/+$/, "") || "/";

    if (request.method === "GET" && pathname === "/health") {
      const secrets = getWorkflowSecrets();
      const missingSecrets = extractWorkflowSecrets(payload.definition)
        .filter((spec) => spec.required && !secrets[spec.key])
        .map((spec) => spec.key);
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

    const scheduleNode = payload.definition.nodes.find(
      (node) => node.type === "schedule_trigger",
    );
    const webhookNode = payload.definition.nodes.find(
      (node) => node.type === "webhook_trigger",
    );
    const schedulePath =
      String(scheduleNode?.config?.functionPath || "/cron").replace(/\\/+$/, "") || "/cron";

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
      const executionId = "exec_" + crypto.randomUUID().replace(/-/g, "").slice(0, 14);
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

    const expectedSecret = process.env.NODERUNNER_WEBHOOK_SECRET;
    const requireSecret = webhookNode
      ? webhookNode.config?.requireSecret !== false
      : Boolean(expectedSecret);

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
            error: "Unauthorized. Pass x-webhook-secret or Authorization: Bearer <secret>.",
          },
          { status: 401 },
        );
      }
    }

    let body = {};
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

    const query = {};
    url.searchParams.forEach((value, key) => {
      query[key] = value;
    });

    const headers = {};
    request.headers.forEach((value, key) => {
      const lower = key.toLowerCase();
      if (lower !== "authorization" && lower !== "x-webhook-secret" && lower !== "cookie") {
        headers[lower] = value;
      }
    });

    const executionId = "exec_" + crypto.randomUUID().replace(/-/g, "").slice(0, 14);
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
`;

export function generateFunctionPreviewCode(params: {
  workflowId?: string;
  workflowName: string;
  slug: string;
  version: number;
  definition: WorkflowDefinition;
}): string {
  const scheduleNode = params.definition.nodes.find((node) => node.type === "schedule_trigger");
  const webhookNode = params.definition.nodes.find((node) => node.type === "webhook_trigger");
  const cron = scheduleNode ? String(scheduleNode.config?.cron || "0 9 * * *") : null;
  const cronPath = scheduleNode
    ? String(scheduleNode.config?.functionPath || "/cron").trim() || "/cron"
    : null;
  const secretKeys = extractWorkflowSecrets(params.definition).map((secret) => secret.key);
  const requireWebhookSecret = webhookNode
    ? webhookNode.config?.requireSecret !== false
    : true;
  const deployEnv = [
    ...(requireWebhookSecret ? ["NODERUNNER_WEBHOOK_SECRET"] : []),
    ...secretKeys,
  ];

  const workflowJson = JSON.stringify(
    {
      workflowId: params.workflowId ?? "unsaved",
      workflowName: params.workflowName,
      version: params.version,
      definition: params.definition,
    },
    null,
    2,
  );

  const header = [
    `// Neon Function bundle: ${params.workflowName}`,
    `// slug: "${params.slug}" · v${params.version} · runtime Node.js 24`,
    "//",
    "// Deployed zip:",
    "//   index.mjs      runner below, minified. Reads workflow.json at startup.",
    "//   workflow.json  the graph at the bottom of this preview",
    "//",
    "// Neon injects: DATABASE_URL, NEON_AI_GATEWAY_BASE_URL, NEON_AI_GATEWAY_TOKEN, NEON_BRANCH",
    deployEnv.length > 0 ? `// Deploy env: ${deployEnv.join(", ")}` : "// Deploy env: (none)",
    cron && cronPath ? `// Function Trigger: ${cron} UTC → POST ${cronPath}` : null,
    `// Graph: ${graphLabels(params.definition) || "(empty)"}`,
    "//",
    "// GET /health",
    "//   { ok, workflowId, workflowName, version, hasPostgres, hasAiGateway, missingSecrets, branch }",
    cron && cronPath
      ? `// POST ${cronPath} checks parseTriggerDelivery, runs the graph, writes noderunner.executions`
      : null,
    "// Other routes check x-webhook-secret or Authorization: Bearer when a webhook secret is set.",
    "",
    "// ---------- index.mjs ----------",
  ]
    .filter((line): line is string => line !== null)
    .join("\n");

  return `${header}\n${RUNNER_SOURCE}\n// ---------- workflow.json ----------\n${workflowJson}\n`;
}
