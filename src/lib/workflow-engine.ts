import { runCustomFunction } from "./custom-function";
import { executeHttpCall } from "./http-call";
import { callMcpTool } from "./mcp-client";
import {
  resolveDeep,
  resolveTemplateString,
  toolInput,
  type TemplateScope,
} from "./templates";
import { runWebSearch } from "./web-search";
import {
  DEFAULT_AI_MODEL,
  DEFAULT_SEARCH_MODEL,
  normalizeSecretKey,
  type NodeExecutionResult,
  type WorkflowDefinition,
  type WorkflowEdge,
  type WorkflowNode,
  type WorkflowNodeType,
} from "./workflow-types";

export interface QueryRunner {
  query(
    sql: string,
    params?: unknown[],
  ): Promise<{ rows: Record<string, unknown>[]; rowCount: number | null }>;
}

export interface ExecutionContextInput {
  workflowName: string;
  trigger: {
    mode: "test" | "webhook" | "schedule";
    method?: string;
    path?: string;
    headers?: Record<string, string>;
    query?: Record<string, string>;
    body?: unknown;
    scheduledAt?: string;
  };
  db?: QueryRunner;
  aiGateway?: {
    baseUrl: string;
    token: string;
  };
  /** User-supplied workflow API keys / tokens (e.g. TELEGRAM_BOT_TOKEN) */
  secrets?: Record<string, string>;
  /** Guard against SSRF to internal/metadata hosts when running on shared test host */
  blockPrivateHosts?: boolean;
}

export interface WorkflowRunResult {
  status: "success" | "error";
  nodeResults: NodeExecutionResult[];
  finalOutput: unknown;
  error: string | null;
  durationMs: number;
}

function redactSecrets(text: string, secrets?: Record<string, string>): string {
  if (!secrets || !text) return text;
  let result = text;
  for (const val of Object.values(secrets)) {
    if (typeof val === "string" && val.length >= 4) {
      result = result.split(val).join("[REDACTED]");
    }
  }
  return result;
}

function asText(value: unknown): string {
  if (typeof value === "string") return value;
  if (value === undefined || value === null) return "";
  return JSON.stringify(value);
}

function objectSchema(schema: unknown): Record<string, unknown> {
  if (schema && typeof schema === "object" && !Array.isArray(schema)) {
    const record = schema as Record<string, unknown>;
    if (record.type === "object") return record;
  }
  return { type: "object", properties: {}, additionalProperties: true };
}

function toolParameters(node: WorkflowNode): Record<string, unknown> {
  const cfg = node.config ?? {};
  if (node.type === "web_search") {
    return {
      type: "object",
      properties: {
        query: { type: "string", description: "The question or search query" },
      },
      required: ["query"],
    };
  }
  if (node.type === "http_request") {
    return {
      type: "object",
      properties: {
        body: {
          type: "string",
          description: "Optional request body. Omit it to use the configured body.",
        },
      },
    };
  }
  if (node.type === "postgres_query") {
    return {
      type: "object",
      properties: {
        params: {
          type: "array",
          items: { type: "string" },
          description: "Optional bound parameters, in order.",
        },
      },
    };
  }
  return objectSchema(cfg.inputSchema);
}

function toolDescription(node: WorkflowNode): string {
  const cfg = node.config ?? {};
  if (node.type === "web_search") {
    return `Search the web with Google, then answer with this node's base model. ${String(cfg.instruction || "")}`.slice(
      0,
      500,
    );
  }
  if (node.type === "mcp_tool") {
    return `Call MCP tool ${String(cfg.toolName || "tool")} at ${String(cfg.serverUrl || "the configured server")}. ${String(cfg.description || "")}`.slice(
      0,
      500,
    );
  }
  if (node.type === "custom_function") {
    return String(cfg.description || cfg.source || "Run this workflow function").slice(0, 500);
  }
  if (node.type === "http_request") {
    return `Send the configured ${String(cfg.method || "GET")} request to ${String(cfg.url || "the configured URL").slice(0, 180)}`;
  }
  return `Run the configured SQL on this branch. ${String(cfg.sql || "").replace(/\s+/g, " ").slice(0, 180)}`;
}

const TOOL_NODE_TYPES = new Set<WorkflowNodeType>([
  "web_search",
  "mcp_tool",
  "custom_function",
  "http_request",
  "postgres_query",
]);

function parseToolArguments(raw: unknown): Record<string, unknown> {
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  if (typeof raw !== "string" || !raw.trim()) return {};
  const parsed = JSON.parse(raw) as unknown;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Tool arguments must be a JSON object");
  }
  return parsed as Record<string, unknown>;
}

function toolResultContent(value: unknown): string {
  const text = JSON.stringify(value) ?? "null";
  return text.length > 12000 ? `${text.slice(0, 12000)}…(truncated)` : text;
}

interface ChatMessagePayload {
  role: string;
  content?: string | null;
  tool_calls?: Array<{
    id: string;
    type: "function";
    function: { name: string; arguments: string };
  }>;
  tool_call_id?: string;
}

async function completeChat(params: {
  baseUrl: string;
  token: string;
  payload: Record<string, unknown>;
}): Promise<{
  message: ChatMessagePayload;
  usage: unknown;
  model?: string;
}> {
  const res = await fetch(`${params.baseUrl.replace(/\/+$/, "")}/v1/chat/completions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${params.token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(params.payload),
    signal: AbortSignal.timeout(120000),
  });
  const bodyText = await res.text();
  if (!res.ok) {
    throw new Error(`AI Gateway error (${res.status}): ${bodyText.slice(0, 400)}`);
  }
  const json = JSON.parse(bodyText) as {
    choices?: Array<{ message?: ChatMessagePayload }>;
    usage?: unknown;
    model?: string;
  };
  const message = json.choices?.[0]?.message;
  if (!message) throw new Error("AI Gateway returned no message");
  return { message, usage: json.usage ?? null, model: json.model };
}

function mcpArguments(
  cfg: Record<string, unknown>,
  scope: TemplateScope,
): Record<string, unknown> {
  const provided = toolInput(scope);
  if (scope.input !== undefined && Object.keys(provided).length > 0) {
    return provided;
  }
  const resolved = resolveTemplateString(String(cfg.argumentsTemplate || "{}"), scope);
  const text = asText(resolved).trim();
  let parsed: unknown;
  try {
    parsed = text ? JSON.parse(text) : {};
  } catch {
    throw new Error("MCP arguments are not valid JSON");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("MCP arguments must be a JSON object");
  }
  return parsed as Record<string, unknown>;
}

function evaluateCondition(left: unknown, operator: string, rightRaw: unknown): boolean {
  const leftStr = left === undefined || left === null ? "" : String(left);
  const rightStr = rightRaw === undefined || rightRaw === null ? "" : String(rightRaw);

  switch (operator) {
    case "equals":
      return leftStr === rightStr;
    case "not_equals":
      return leftStr !== rightStr;
    case "contains":
      return leftStr.toLowerCase().includes(rightStr.toLowerCase());
    case "not_contains":
      return !leftStr.toLowerCase().includes(rightStr.toLowerCase());
    case "gt":
      return Number(left) > Number(rightRaw);
    case "gte":
      return Number(left) >= Number(rightRaw);
    case "lt":
      return Number(left) < Number(rightRaw);
    case "lte":
      return Number(left) <= Number(rightRaw);
    case "exists":
      return left !== undefined && left !== null && leftStr !== "";
    case "is_truthy":
      return Boolean(left) && leftStr !== "false" && leftStr !== "0";
    default:
      return false;
  }
}

function requireGateway(ctx: ExecutionContextInput): { baseUrl: string; token: string } {
  if (!ctx.aiGateway?.baseUrl || !ctx.aiGateway?.token) {
    throw new Error(
      "Neon AI Gateway is not configured on this branch (check region support and AI Gateway credits).",
    );
  }
  return ctx.aiGateway;
}

function parseJsonMode(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    const match = text.match(/\{[\s\S]*\}/);
    if (!match) return null;
    try {
      return JSON.parse(match[0]);
    } catch {
      return null;
    }
  }
}

async function runAiGenerate(
  node: WorkflowNode,
  cfg: Record<string, unknown>,
  scope: TemplateScope,
  ctx: ExecutionContextInput,
  allNodes: WorkflowNode[],
): Promise<unknown> {
  const gateway = requireGateway(ctx);
  const model = String(cfg.model || DEFAULT_AI_MODEL);
  const systemPrompt = asText(
    resolveTemplateString(
      String(cfg.systemPrompt || "You are a helpful automation assistant."),
      scope,
    ),
  );
  const prompt = asText(resolveTemplateString(String(cfg.prompt || ""), scope));
  const temperature = typeof cfg.temperature === "number" ? cfg.temperature : 0.3;
  const jsonMode = Boolean(cfg.jsonMode);
  const requestedIds = Array.isArray(cfg.toolNodeIds)
    ? cfg.toolNodeIds.filter((id): id is string => typeof id === "string")
    : [];
  const toolNodes = requestedIds
    .map((id) => allNodes.find((candidate) => candidate.id === id))
    .filter(
      (candidate): candidate is WorkflowNode =>
        Boolean(candidate) && candidate!.id !== node.id && TOOL_NODE_TYPES.has(candidate!.type),
    );
  const maxToolSteps = Math.min(8, Math.max(1, Number(cfg.maxToolSteps || 4)));

  const messages: ChatMessagePayload[] = [
    ...(systemPrompt ? [{ role: "system", content: systemPrompt }] : []),
    { role: "user", content: prompt },
  ];

  if (toolNodes.length === 0) {
    const payload: Record<string, unknown> = { model, temperature, messages };
    if (jsonMode) payload.response_format = { type: "json_object" };
    const completed = await completeChat({
      baseUrl: gateway.baseUrl,
      token: gateway.token,
      payload,
    });
    const text = completed.message.content ?? "";
    return {
      model: completed.model || model,
      text,
      parsed: jsonMode ? parseJsonMode(text) : null,
      usage: completed.usage,
      toolCalls: [],
    };
  }

  const tools = toolNodes.map((toolNode) => ({
    type: "function",
    function: {
      name: toolNode.id,
      description: toolDescription(toolNode),
      parameters: toolParameters(toolNode),
    },
  }));
  const toolCalls: Array<{ name: string; input: unknown; output?: unknown; error?: string }> = [];
  let steps = 0;

  while (steps <= maxToolSteps) {
    const completed = await completeChat({
      baseUrl: gateway.baseUrl,
      token: gateway.token,
      payload: { model, temperature, messages, tools },
    });
    const calls = completed.message.tool_calls ?? [];
    if (calls.length === 0 || steps === maxToolSteps) {
      const text = completed.message.content ?? "";
      if (!text.trim() && calls.length > 0) {
        throw new Error(`Stopped after ${maxToolSteps} tool steps before the model wrote an answer`);
      }
      return {
        model: completed.model || model,
        text,
        parsed: jsonMode ? parseJsonMode(text) : null,
        usage: completed.usage,
        toolCalls,
      };
    }

    messages.push({
      role: "assistant",
      content: completed.message.content ?? "",
      tool_calls: calls.map((call) => ({
        id: call.id,
        type: "function" as const,
        function: {
          name: call.function.name,
          arguments:
            typeof call.function.arguments === "string"
              ? call.function.arguments
              : JSON.stringify(call.function.arguments ?? {}),
        },
      })),
    });

    for (const call of calls) {
      const name = call.function?.name;
      const toolNode = toolNodes.find((candidate) => candidate.id === name);
      let args: Record<string, unknown> = {};
      try {
        args = parseToolArguments(call.function?.arguments);
        if (!toolNode) throw new Error(`Unknown tool "${name}"`);
        const output = await executeNode(
          toolNode,
          { ...scope, input: args },
          ctx,
          allNodes,
        );
        toolCalls.push({ name, input: args, output });
        messages.push({
          role: "tool",
          tool_call_id: call.id,
          content: toolResultContent(output),
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        toolCalls.push({ name: name || "unknown", input: args, error: message });
        messages.push({
          role: "tool",
          tool_call_id: call.id,
          content: toolResultContent({ error: message }),
        });
      }
    }
    steps += 1;
  }

  throw new Error(`Stopped after ${maxToolSteps} tool steps`);
}

async function executeNode(
  node: WorkflowNode,
  scope: TemplateScope,
  ctx: ExecutionContextInput,
  allNodes: WorkflowNode[] = [],
): Promise<unknown> {
  const cfg = (node.config ?? {}) as Record<string, unknown>;

  switch (node.type) {
    case "webhook_trigger":
    case "schedule_trigger": {
      return {
        mode: ctx.trigger.mode,
        method: ctx.trigger.method ?? "POST",
        path: ctx.trigger.path ?? "/",
        headers: ctx.trigger.headers ?? {},
        query: ctx.trigger.query ?? {},
        body: ctx.trigger.body ?? {},
        scheduledAt: ctx.trigger.scheduledAt ?? null,
      };
    }

    case "http_request": {
      const method = String(cfg.method || "GET").toUpperCase();
      const rawUrl = asText(resolveTemplateString(String(cfg.url || ""), scope));
      const timeoutMs = Math.min(Math.max(Number(cfg.timeoutMs || 15000), 500), 60000);
      const headers: Record<string, string> = {};
      if (cfg.headers && typeof cfg.headers === "object") {
        for (const [key, value] of Object.entries(cfg.headers as Record<string, unknown>)) {
          if (key.trim()) {
            headers[key] = asText(resolveTemplateString(String(value ?? ""), scope));
          }
        }
      }

      const overrideBody = toolInput(scope).body;
      let body: string | undefined;
      if (method !== "GET" && method !== "HEAD") {
        if (typeof overrideBody === "string" && overrideBody.length > 0) {
          body = overrideBody;
        } else if (cfg.body) {
          body = asText(resolveTemplateString(String(cfg.body), scope));
        }
      }

      return executeHttpCall({
        method,
        url: rawUrl,
        headers,
        body,
        timeoutMs,
        blockPrivateHosts: ctx.blockPrivateHosts,
      });
    }

    case "postgres_query": {
      if (!ctx.db) {
        throw new Error("Postgres database connection is not available");
      }
      const sql = String(cfg.sql || "").trim();
      if (!sql) {
        throw new Error("SQL query is empty");
      }
      const overrideParams = toolInput(scope).params;
      const resolvedParams = Array.isArray(overrideParams)
        ? overrideParams.map((param) => (typeof param === "string" ? param : JSON.stringify(param ?? null)))
        : (Array.isArray(cfg.params) ? cfg.params : []).map((param) =>
            resolveTemplateString(String(param), scope),
          );
      const res = await ctx.db.query(sql, resolvedParams);
      return {
        rowCount: res.rowCount ?? res.rows.length,
        rows: res.rows,
      };
    }

    case "ai_generate":
      return runAiGenerate(node, cfg, scope, ctx, allNodes);

    case "web_search": {
      const gateway = requireGateway(ctx);
      const providedQuery = toolInput(scope).query;
      const query =
        typeof providedQuery === "string" && providedQuery.trim()
          ? providedQuery.trim()
          : asText(resolveTemplateString(String(cfg.query || ""), scope)).trim();
      if (!query) throw new Error("Search query is empty");
      const instruction = asText(
        resolveTemplateString(String(cfg.instruction || ""), scope),
      ).trim();
      return runWebSearch({
        baseUrl: gateway.baseUrl,
        token: gateway.token,
        query,
        searchModel: String(cfg.searchModel || DEFAULT_SEARCH_MODEL),
        model: String(cfg.model || DEFAULT_AI_MODEL),
        instruction:
          instruction ||
          "Answer the question using the web findings. Name the source domains you rely on.",
        temperature: typeof cfg.temperature === "number" ? cfg.temperature : 0.2,
      });
    }

    case "mcp_tool": {
      const serverUrl = asText(resolveTemplateString(String(cfg.serverUrl || ""), scope)).trim();
      const toolName = asText(resolveTemplateString(String(cfg.toolName || ""), scope)).trim();
      if (!serverUrl) throw new Error("MCP server URL is empty");
      if (!toolName) throw new Error("MCP tool name is empty");
      const authHeader = asText(resolveTemplateString(String(cfg.authHeader || ""), scope)).trim();
      const result = await callMcpTool({
        serverUrl,
        toolName,
        args: mcpArguments(cfg, scope),
        authHeader,
        blockPrivateHosts: Boolean(ctx.blockPrivateHosts),
      });
      return {
        text: result.text,
        tool: toolName,
        serverUrl,
      };
    }

    case "custom_function":
      return runCustomFunction(cfg.steps, scope, {
        blockPrivateHosts: ctx.blockPrivateHosts,
      });

    case "condition": {
      const left = resolveTemplateString(String(cfg.left || ""), scope);
      const right = resolveTemplateString(String(cfg.right || ""), scope);
      const operator = String(cfg.operator || "equals");
      const passed = evaluateCondition(left, operator, right);
      return { passed, left, operator, right };
    }

    case "transform": {
      const raw = String(cfg.outputTemplate || "{}");
      try {
        const parsed = JSON.parse(raw);
        return resolveDeep(parsed, scope);
      } catch {
        return resolveTemplateString(raw, scope);
      }
    }
  }
}

export async function runWorkflow(
  definition: WorkflowDefinition,
  ctx: ExecutionContextInput,
): Promise<WorkflowRunResult> {
  const startMs = Date.now();
  const startedAt = new Date(startMs).toISOString();

  const nodeMap = new Map<string, WorkflowNode>();
  for (const n of definition.nodes) {
    nodeMap.set(n.id, n);
  }

  const incomingCount = new Map<string, number>();
  const outgoing = new Map<string, WorkflowEdge[]>();
  for (const n of definition.nodes) {
    incomingCount.set(n.id, 0);
    outgoing.set(n.id, []);
  }
  for (const e of definition.edges) {
    if (nodeMap.has(e.source) && nodeMap.has(e.target)) {
      outgoing.get(e.source)!.push(e);
      incomingCount.set(e.target, (incomingCount.get(e.target) ?? 0) + 1);
    }
  }

  // Pick starting trigger node(s)
  let roots = definition.nodes.filter(
    (n) =>
      (ctx.trigger.mode === "schedule" && n.type === "schedule_trigger") ||
      (ctx.trigger.mode !== "schedule" && n.type === "webhook_trigger"),
  );
  if (roots.length === 0) {
    roots = definition.nodes.filter(
      (n) => n.type === "webhook_trigger" || n.type === "schedule_trigger",
    );
  }
  if (roots.length === 0) {
    roots = definition.nodes.filter((n) => (incomingCount.get(n.id) ?? 0) === 0);
  }
  if (roots.length === 0 && definition.nodes.length > 0) {
    roots = [definition.nodes[0]];
  }

  const normalizedSecrets: Record<string, string> = {};
  if (ctx.secrets) {
    for (const [k, v] of Object.entries(ctx.secrets)) {
      if (typeof v === "string" && v.length > 0) {
        normalizedSecrets[k] = v;
        normalizedSecrets[normalizeSecretKey(k)] = v;
      }
    }
  }

  const scope: TemplateScope = {
    trigger: ctx.trigger,
    nodes: {},
    prev: ctx.trigger.body ?? {},
    secrets: normalizedSecrets,
    env: normalizedSecrets,
    meta: { startedAt, workflowName: ctx.workflowName },
  };

  const nodeResults: NodeExecutionResult[] = [];
  const executed = new Set<string>();
  const queue: string[] = roots.map((r) => r.id);
  let lastOutput: unknown = ctx.trigger.body ?? {};
  let fatalError: string | null = null;
  let steps = 0;

  while (queue.length > 0 && steps < 50) {
    const nodeId = queue.shift()!;
    if (executed.has(nodeId)) continue;
    const node = nodeMap.get(nodeId);
    if (!node) continue;

    executed.add(nodeId);
    steps++;
    const nodeStart = Date.now();
    const nodeStartedAt = new Date(nodeStart).toISOString();

    try {
      const output = await executeNode(node, scope, ctx, definition.nodes);
      scope.nodes[node.id] = output;
      scope.prev = output;
      lastOutput = output;

      nodeResults.push({
        nodeId: node.id,
        nodeLabel: node.label,
        nodeType: node.type,
        status: "success",
        startedAt: nodeStartedAt,
        durationMs: Date.now() - nodeStart,
        output,
      });

      const edges = outgoing.get(node.id) ?? [];
      if (node.type === "condition") {
        const passed = Boolean((output as { passed?: boolean }).passed);
        for (const edge of edges) {
          const handle = (edge.sourceHandle || edge.label || "").toLowerCase();
          const isTrueEdge = handle === "true" || handle === "yes" || handle === "";
          const isFalseEdge = handle === "false" || handle === "no";
          if ((passed && isTrueEdge) || (!passed && isFalseEdge)) {
            if (!executed.has(edge.target)) queue.push(edge.target);
          }
        }
      } else {
        for (const edge of edges) {
          if (!executed.has(edge.target)) queue.push(edge.target);
        }
      }
    } catch (err) {
      const rawMessage = err instanceof Error ? err.message : String(err);
      const message = redactSecrets(rawMessage, normalizedSecrets);
      fatalError = `Node "${node.label}" failed: ${message}`;
      nodeResults.push({
        nodeId: node.id,
        nodeLabel: node.label,
        nodeType: node.type,
        status: "error",
        startedAt: nodeStartedAt,
        durationMs: Date.now() - nodeStart,
        error: message,
      });
      break;
    }
  }

  // A node the model called as a tool is not in the edge walk. Show that call on the card.
  const invokedTools = new Map<string, { output?: unknown; error?: string }>();
  for (const result of nodeResults) {
    const calls = (result.output as { toolCalls?: unknown } | null)?.toolCalls;
    if (!Array.isArray(calls)) continue;
    for (const call of calls) {
      if (!call || typeof call !== "object") continue;
      const record = call as { name?: unknown; output?: unknown; error?: unknown };
      if (typeof record.name !== "string") continue;
      invokedTools.set(record.name, {
        output: record.output,
        error: typeof record.error === "string" ? record.error : undefined,
      });
    }
  }

  for (const n of definition.nodes) {
    if (executed.has(n.id)) continue;
    const invoked = invokedTools.get(n.id);
    if (!invoked) {
      nodeResults.push({
        nodeId: n.id,
        nodeLabel: n.label,
        nodeType: n.type,
        status: "skipped",
        startedAt: new Date().toISOString(),
        durationMs: 0,
      });
      continue;
    }
    nodeResults.push({
      nodeId: n.id,
      nodeLabel: n.label,
      nodeType: n.type,
      status: invoked.error ? "error" : "success",
      startedAt: new Date().toISOString(),
      durationMs: 0,
      output: invoked.output,
      error: invoked.error,
    });
  }

  return {
    status: fatalError ? "error" : "success",
    nodeResults,
    finalOutput: fatalError ? null : lastOutput,
    error: fatalError,
    durationMs: Date.now() - startMs,
  };
}
