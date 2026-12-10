import { z } from "zod";
import {
  extractWorkflowSecrets,
  WorkflowDefinitionSchema,
  type WorkflowDefinition,
  type WorkflowNode,
} from "./workflow-types";
import type { TableSchemaSummary } from "./user-db";

const AiWorkflowResponseSchema = z.object({
  name: z.string().min(1).max(80).optional(),
  description: z.string().max(300).optional(),
  assistantMessage: z.string().min(1),
  workflow: WorkflowDefinitionSchema,
});

export type AiWorkflowResponse = z.infer<typeof AiWorkflowResponseSchema>;

export function autoLayoutWorkflow(def: WorkflowDefinition): WorkflowDefinition {
  if (def.nodes.length === 0) return def;

  // Build adjacency & compute BFS depth levels from root nodes
  const inDegree = new Map<string, number>();
  const adj = new Map<string, string[]>();
  for (const n of def.nodes) {
    inDegree.set(n.id, 0);
    adj.set(n.id, []);
  }
  for (const e of def.edges) {
    if (adj.has(e.source) && inDegree.has(e.target)) {
      adj.get(e.source)!.push(e.target);
      inDegree.set(e.target, (inDegree.get(e.target) ?? 0) + 1);
    }
  }

  const level = new Map<string, number>();
  const queue: string[] = [];
  for (const n of def.nodes) {
    if ((inDegree.get(n.id) ?? 0) === 0) {
      level.set(n.id, 0);
      queue.push(n.id);
    }
  }
  if (queue.length === 0) {
    level.set(def.nodes[0].id, 0);
    queue.push(def.nodes[0].id);
  }

  while (queue.length > 0) {
    const id = queue.shift()!;
    const curLevel = level.get(id) ?? 0;
    for (const next of adj.get(id) ?? []) {
      const nextLevel = Math.max(level.get(next) ?? 0, curLevel + 1);
      if (nextLevel <= def.nodes.length) {
        level.set(next, nextLevel);
        queue.push(next);
      }
    }
  }

  const columns = new Map<number, WorkflowNode[]>();
  for (const n of def.nodes) {
    const col = level.get(n.id) ?? 0;
    const arr = columns.get(col) ?? [];
    arr.push(n);
    columns.set(col, arr);
  }

  const laidOutNodes: WorkflowNode[] = [];
  for (const [col, nodes] of Array.from(columns.entries()).sort((a, b) => a[0] - b[0])) {
    const totalHeight = (nodes.length - 1) * 190;
    const startY = 180 - totalHeight / 2;
    nodes.forEach((node, idx) => {
      laidOutNodes.push({
        ...node,
        position: {
          x: 70 + col * 310,
          y: Math.max(40, Math.round(startY + idx * 190)),
        },
      });
    });
  }

  return {
    ...def,
    nodes: laidOutNodes,
  };
}

function buildSystemPrompt(params: {
  availableModel: string;
  tables: TableSchemaSummary[];
  currentWorkflow?: WorkflowDefinition;
  currentName?: string;
}): string {
  const schemaText =
    params.tables.length > 0
      ? params.tables
          .map(
            (t) =>
              `- ${t.schema}.${t.table} (${t.columns.map((c) => `${c.name}: ${c.type}`).join(", ")})`,
          )
          .join("\n")
      : "(No user tables exist yet — Postgres nodes can use SELECT NOW() or CREATE TABLE IF NOT EXISTS ... statements.)";

  return `You are Node Runner, an AI that designs and edits executable visual backend workflows deployed directly as Neon Functions on Lakebase Postgres.

You MUST return a single valid JSON object matching this exact structure (no markdown fences, no extra text outside JSON):
{
  "name": "Short workflow name (2-5 words)",
  "description": "One-sentence description of what the workflow does",
  "assistantMessage": "Brief friendly explanation of what you created or changed",
  "workflow": {
    "nodes": [
      {
        "id": "unique_snake_case_id",
        "type": "webhook_trigger" | "schedule_trigger" | "http_request" | "postgres_query" | "ai_generate" | "web_search" | "mcp_tool" | "custom_function" | "condition" | "transform",
        "label": "Human readable step name",
        "position": { "x": 80, "y": 180 },
        "config": { ... }
      }
    ],
    "edges": [
      {
        "id": "e1",
        "source": "source_node_id",
        "target": "target_node_id",
        "sourceHandle": null | "true" | "false",
        "label": null | "True" | "False"
      }
    ],
    "sampleInput": { "example": "payload for testing" },
    "requiredSecrets": [
      {
        "key": "TELEGRAM_BOT_TOKEN",
        "label": "Telegram Bot Token",
        "description": "Create a bot with @BotFather on Telegram and paste its token",
        "placeholder": "123456789:AAH...",
        "required": true,
        "isSecret": true
      }
    ]
  }
}

NODE CONFIG SCHEMAS:
1. "webhook_trigger": { "method": "POST"|"GET"|"PUT"|"ANY", "path": "/run", "requireSecret": true }
2. "schedule_trigger": { "cron": "0 9 * * *" (5-field UTC cron), "functionPath": "/cron", "description": "Daily at 9am UTC" }
3. "http_request": { "method": "GET"|"POST"|"PUT"|"PATCH"|"DELETE", "url": "https://...", "headers": {}, "body": "", "timeoutMs": 15000 }
4. "postgres_query": { "sql": "SELECT ...", "params": ["{{trigger.body.email}}"] }
   - Use $1, $2 placeholders in "sql" matching "params" array!
5. "ai_generate": { "model": "${params.availableModel}", "systemPrompt": "...", "prompt": "...", "temperature": 0.3, "jsonMode": false, "toolNodeIds": [], "maxToolSteps": 4 }
   - Output is { "text": "...", "parsed": {...}, "model": "...", "toolCalls": [] }
   - toolNodeIds lists ids of web_search, mcp_tool, custom_function, http_request, or postgres_query nodes the model may call. Leave it empty unless the user wants the model to decide when to call a tool. maxToolSteps is 1-8.
6. "web_search": { "query": "{{prev}}", "searchModel": "gemini-3-flash", "model": "${params.availableModel}", "instruction": "Answer using the web findings and name the source domains.", "temperature": 0.2 }
   - searchModel must be a Gemini model. It calls Google Search through Neon AI Gateway. No Google API key.
   - model is the base model that writes the final answer. Use "${params.availableModel}" unless the user names another enabled model.
   - Output is { "text": "base model answer", "searchText": "grounded findings", "sources": [{ "domain": "", "title": "", "uri": "" }], "queries": [] }
7. "mcp_tool": { "serverUrl": "https://mcp.exa.ai/mcp", "toolName": "web_search_exa", "description": "Search the web", "argumentsTemplate": "{\\"query\\": \\"{{prev}}\\", \\"numResults\\": 3}", "authHeader": "", "inputSchema": { "type": "object", "properties": { "query": { "type": "string" } }, "required": ["query"] } }
   - argumentsTemplate is a JSON object encoded as a string.
   - https://mcp.exa.ai/mcp needs no key. Tools include web_search_exa and web_fetch_exa.
   - If a server needs a token, set authHeader to "Bearer {{secrets.SOME_KEY}}" and declare that key. Never hardcode the token.
   - Output is { "text": "tool text", "tool": "web_search_exa", "serverUrl": "https://..." }
8. "custom_function": { "source": "the user's description or pseudocode", "description": "One sentence", "steps": [{ "op": "template", "as": "result", "template": "Hello {{prev}}" }], "inputSchema": { "type": "object", "properties": {}, "additionalProperties": true } }
   - Use this when the user describes a step or pastes pseudocode that is not a single SQL query, one HTTP call, or a JSON reshape. Prefer postgres_query, http_request, or transform when those fit.
   - steps is 1 to 6 objects. op is only "template", "http", or "pick".
   - template: { "op": "template", "as": "title", "template": "Report: {{steps.name}}" }
   - http: { "op": "http", "as": "page", "method": "GET", "url": "https://example.com", "headers": {}, "body": "", "timeoutMs": 15000 }
   - pick: { "op": "pick", "as": "headline", "from": "steps.page.data.title" }
   - "as" matches [A-Za-z_][A-Za-z0-9_]{0,40}. Paths can read {{prev}}, {{input.field}}, {{steps.name}}, {{trigger.body}}, {{secrets.KEY}}, {{nodes.id.field}}.
   - Do not emit JavaScript, eval, or SQL inside a custom function. Output is { "result": ..., "steps": { "title": ... } }
9. "condition": { "left": "{{nodes.step.data.score}}", "operator": "equals"|"not_equals"|"contains"|"not_contains"|"gt"|"gte"|"lt"|"lte"|"exists"|"is_truthy", "right": "80" }
   - Outgoing edges MUST set "sourceHandle": "true" (and label "True") or "sourceHandle": "false" (and label "False").
10. "transform": { "outputTemplate": "{\\"ok\\": true, \\"summary\\": \\"{{nodes.ai_1.text}}\\"}" }
   - outputTemplate is a JSON string (or plain string) using {{...}} template variables.

TEMPLATE SYNTAX:
- Trigger input: {{trigger.body.field}}, {{trigger.query.field}}, {{trigger.scheduledAt}}
- Workflow secrets / external API keys: {{secrets.KEY_NAME}} (e.g., {{secrets.TELEGRAM_BOT_TOKEN}}, {{secrets.TELEGRAM_CHAT_ID}}, {{secrets.RESEND_API_KEY}}, {{secrets.SLACK_WEBHOOK_URL}})
- Previous node output: {{prev}}
- Named node output:
  - postgres_query: {{nodes.<id>.rows.0.<col>}}, {{nodes.<id>.rowCount}}, {{nodes.<id>.rows}}
  - http_request: {{nodes.<id>.data.<field>}}, {{nodes.<id>.status}}
  - ai_generate: {{nodes.<id>.text}}, {{nodes.<id>.parsed.<field>}}
  - web_search: {{nodes.<id>.text}} (base model answer), {{nodes.<id>.searchText}}, {{nodes.<id>.sources}}
  - mcp_tool: {{nodes.<id>.text}}
  - custom_function: {{nodes.<id>.result}}, {{nodes.<id>.steps.<name>}}
  - condition: {{nodes.<id>.passed}}
  - transform: {{nodes.<id>.<field>}}
- Metadata: {{meta.startedAt}}, {{meta.workflowName}}

API KEYS & EXTERNAL SECRETS RULES:
- Whenever any node calls a third-party API or service that needs an API key, bot token, webhook URL, or account/chat ID (e.g. Telegram, Slack, Discord, Resend, Stripe, GitHub, Twilio, Notion, Linear, SendGrid, OpenWeather, etc.):
  1. NEVER hardcode fake tokens like "YOUR_BOT_TOKEN" or "<API_KEY>" in URLs, headers, or bodies.
  2. ALWAYS reference them using {{secrets.UPPER_SNAKE_CASE_KEY}} (e.g. "https://api.telegram.org/bot{{secrets.TELEGRAM_BOT_TOKEN}}/sendMessage", header "Authorization": "Bearer {{secrets.RESEND_API_KEY}}", or body "{\"chat_id\": \"{{secrets.TELEGRAM_CHAT_ID}}\", \"text\": \"{{nodes.ai_1.text}}\"}").
  3. ALWAYS declare every needed key in "workflow.requiredSecrets" with a clear "key", user-friendly "label", short 1-sentence "description" explaining where to get it, "placeholder", "required": true, and "isSecret": true (set "isSecret": false for non-sensitive IDs like TELEGRAM_CHAT_ID or FROM_EMAIL).
  4. NEVER include Neon-managed credentials (DATABASE_URL, NEON_*, or AI Gateway / LLM provider keys for "ai_generate" nodes) in "requiredSecrets" — Neon injects those automatically.
  5. If the workflow needs no external keys, set "requiredSecrets": [].
  6. When keys are required, briefly mention in "assistantMessage" that Node Runner will prompt for those keys.

USER'S CURRENT POSTGRES TABLES:
${schemaText}

${
  params.currentWorkflow
    ? `CURRENT WORKFLOW ("${params.currentName || "Untitled"}") TO MODIFY IF THE USER ASKS FOR AN EDIT (OR REPLACE IF THEY ASK FOR SOMETHING COMPLETELY NEW):
${JSON.stringify(params.currentWorkflow, null, 2)}`
    : ""
}

GUIDELINES:
- Always start with either a "webhook_trigger" or "schedule_trigger" node (use "schedule_trigger" when the user mentions daily/hourly/cron/scheduled/periodic).
- Default AI nodes and web_search base models to "${params.availableModel}". web_search searchModel stays "gemini-3-flash".
- Every web_search call sends Gemini "Today's date: YYYY-MM-DD" (UTC) ahead of the query. Do not hardcode a date into the query.
- A web_search node already returns the base model's answer in "text". Add a separate ai_generate node only when a later step needs a different prompt.
- Put toolNodeIds on an ai_generate node only when the user wants that model to call search, MCP, a function, HTTP, or Postgres as needed. Required steps should still be wired with edges.
- Keep workflows practical, realistic, and immediately testable with "sampleInput".
- Prefer real public endpoints (like jsonplaceholder.typicode.com or api.github.com) if the user doesn't specify a URL, or use {{secrets.*}} placeholders when integrating with authenticated external services.
- Always end with a clean "transform" or action node so the HTTP response is informative.`;
}

export async function generateWorkflowWithAi(params: {
  baseUrl: string;
  token: string;
  model: string;
  prompt: string;
  history: Array<{ role: "user" | "assistant"; content: string }>;
  tables: TableSchemaSummary[];
  currentWorkflow?: WorkflowDefinition;
  currentName?: string;
}): Promise<AiWorkflowResponse> {
  const cleanBase = params.baseUrl.replace(/\/+$/, "");
  const systemPrompt = buildSystemPrompt({
    availableModel: params.model,
    tables: params.tables,
    currentWorkflow: params.currentWorkflow,
    currentName: params.currentName,
  });

  const messages = [
    { role: "system", content: systemPrompt },
    ...params.history.slice(-6).map((m) => ({
      role: m.role,
      content: m.content,
    })),
    { role: "user", content: params.prompt },
  ];

  const callGateway = async (withJsonMode: boolean) => {
    const payload: Record<string, unknown> = {
      model: params.model,
      temperature: 0.2,
      messages,
    };
    if (withJsonMode) {
      payload.response_format = { type: "json_object" };
    }
    return fetch(`${cleanBase}/v1/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${params.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(120000),
    });
  };

  let res = await callGateway(true);
  let rawText = await res.text();
  if (!res.ok && res.status === 400 && /response_format|json_object/i.test(rawText)) {
    res = await callGateway(false);
    rawText = await res.text();
  }
  if (!res.ok) {
    throw new Error(`Neon AI Gateway returned ${res.status}: ${rawText.slice(0, 400)}`);
  }

  const json = JSON.parse(rawText) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const content = json.choices?.[0]?.message?.content?.trim() ?? "";
  if (!content) {
    throw new Error("Neon AI Gateway returned an empty response");
  }

  let parsedRaw: unknown;
  try {
    parsedRaw = JSON.parse(content);
  } catch {
    const fenced = content.match(/```(?:json)?\s*([\s\S]*?)```/i);
    const candidate = fenced ? fenced[1].trim() : content.match(/\{[\s\S]*\}/)?.[0];
    if (!candidate) {
      throw new Error("AI response did not contain valid JSON");
    }
    parsedRaw = JSON.parse(candidate);
  }

  const validated = AiWorkflowResponseSchema.parse(parsedRaw);
  const laidOut = autoLayoutWorkflow(validated.workflow);
  const mergedSecrets = extractWorkflowSecrets(laidOut);
  return {
    ...validated,
    workflow: {
      ...laidOut,
      ...(mergedSecrets.length > 0 ? { requiredSecrets: mergedSecrets } : {}),
    },
  };
}
