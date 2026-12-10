import { z } from "zod";

export const DEFAULT_AI_MODEL = "glm-5-3-flash";
export const DEFAULT_SEARCH_MODEL = "gemini-3-flash";
export const DEFAULT_MCP_SERVER = "https://mcp.exa.ai/mcp";

export const SUPPORTED_REGIONS = [
  "aws-us-east-2",
  "aws-us-east-1",
  "aws-eu-central-1",
  "aws-ap-southeast-1",
] as const;

export type SupportedRegion = (typeof SUPPORTED_REGIONS)[number];

export function isSupportedRegion(regionId: string): boolean {
  return (SUPPORTED_REGIONS as readonly string[]).includes(regionId);
}

export const NodeTypeSchema = z.enum([
  "webhook_trigger",
  "schedule_trigger",
  "http_request",
  "postgres_query",
  "ai_generate",
  "web_search",
  "mcp_tool",
  "custom_function",
  "condition",
  "transform",
]);

export type WorkflowNodeType = z.infer<typeof NodeTypeSchema>;

export const WebhookTriggerConfigSchema = z.object({
  method: z.enum(["GET", "POST", "PUT", "ANY"]).default("POST"),
  path: z.string().default("/run"),
  requireSecret: z.boolean().default(true),
});

export const ScheduleTriggerConfigSchema = z.object({
  cron: z.string().default("0 9 * * *"),
  functionPath: z.string().default("/cron"),
  description: z.string().default("Every day at 09:00 UTC"),
});

export const HttpRequestConfigSchema = z.object({
  method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]).default("GET"),
  url: z.string().default("https://jsonplaceholder.typicode.com/todos/1"),
  headers: z.record(z.string(), z.string()).default({}),
  body: z.string().default(""),
  timeoutMs: z.number().int().min(500).max(60000).default(15000),
});

export const PostgresQueryConfigSchema = z.object({
  sql: z.string().default("SELECT NOW() AS current_time;"),
  params: z.array(z.string()).default([]),
});

export const AiGenerateConfigSchema = z.object({
  model: z.string().default(DEFAULT_AI_MODEL),
  systemPrompt: z.string().default("You are a helpful automation assistant."),
  prompt: z.string().default("Summarize the following input: {{trigger.body}}"),
  temperature: z.number().min(0).max(2).default(0.3),
  jsonMode: z.boolean().default(false),
  toolNodeIds: z.array(z.string()).default([]),
  maxToolSteps: z.number().int().min(1).max(8).default(4),
});

export const WebSearchConfigSchema = z.object({
  query: z.string().default("{{prev}}"),
  searchModel: z.string().default(DEFAULT_SEARCH_MODEL),
  model: z.string().default(DEFAULT_AI_MODEL),
  instruction: z
    .string()
    .default(
      "Answer the question using the web findings. Name the source domains you rely on. If the findings do not support an answer, say so.",
    ),
  temperature: z.number().min(0).max(2).default(0.2),
});

const StepNameSchema = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,40}$/);

export const CustomFunctionStepSchema = z.discriminatedUnion("op", [
  z.object({
    op: z.literal("template"),
    as: StepNameSchema,
    template: z.string().max(8000),
  }),
  z.object({
    op: z.literal("http"),
    as: StepNameSchema,
    method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]).default("GET"),
    url: z.string().min(1).max(2000),
    headers: z.record(z.string(), z.string()).default({}),
    body: z.string().max(20000).default(""),
    timeoutMs: z.number().int().min(500).max(60000).default(15000),
  }),
  z.object({
    op: z.literal("pick"),
    as: StepNameSchema,
    from: z.string().min(1).max(300),
  }),
]);

export type CustomFunctionStep = z.infer<typeof CustomFunctionStepSchema>;

export const CustomFunctionConfigSchema = z.object({
  source: z.string().default("Return the previous step unchanged."),
  description: z.string().default("Pass the previous step through."),
  steps: z
    .array(CustomFunctionStepSchema)
    .max(8)
    .default([{ op: "template", as: "result", template: "{{prev}}" }]),
  inputSchema: z
    .record(z.string(), z.unknown())
    .default({ type: "object", properties: {}, additionalProperties: true }),
});

export const McpToolConfigSchema = z.object({
  serverUrl: z.string().default(DEFAULT_MCP_SERVER),
  toolName: z.string().default("web_search_exa"),
  description: z.string().default("Search the web and return clean highlights."),
  argumentsTemplate: z
    .string()
    .default('{\n  "query": "{{prev}}",\n  "numResults": 3\n}'),
  authHeader: z.string().default(""),
  inputSchema: z.record(z.string(), z.unknown()).default({
    type: "object",
    properties: {
      query: { type: "string", description: "What to search for" },
      numResults: { type: "number", description: "How many results to return" },
    },
    required: ["query"],
  }),
});

export const ConditionConfigSchema = z.object({
  left: z.string().default("{{trigger.body.status}}"),
  operator: z
    .enum([
      "equals",
      "not_equals",
      "contains",
      "not_contains",
      "gt",
      "gte",
      "lt",
      "lte",
      "exists",
      "is_truthy",
    ])
    .default("equals"),
  right: z.string().default("active"),
});

export const TransformConfigSchema = z.object({
  outputTemplate: z
    .string()
    .default(
      JSON.stringify(
        {
          ok: true,
          timestamp: "{{meta.startedAt}}",
          data: "{{prev}}",
        },
        null,
        2,
      ),
    ),
});

export const WorkflowNodeSchema = z.object({
  id: z.string().min(1).max(64),
  type: NodeTypeSchema,
  label: z.string().min(1).max(120),
  position: z.object({
    x: z.number(),
    y: z.number(),
  }),
  config: z.record(z.string(), z.unknown()).default({}),
});

export type WorkflowNode = z.infer<typeof WorkflowNodeSchema>;

export const WorkflowEdgeSchema = z.object({
  id: z.string().min(1),
  source: z.string().min(1),
  target: z.string().min(1),
  sourceHandle: z.string().nullish(),
  targetHandle: z.string().nullish(),
  label: z.string().nullish(),
});

export type WorkflowEdge = z.infer<typeof WorkflowEdgeSchema>;

export function normalizeSecretKey(raw: string): string {
  const cleaned = raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (!cleaned) return "API_KEY";
  return /^[A-Z]/.test(cleaned) ? cleaned.slice(0, 64) : `KEY_${cleaned}`.slice(0, 64);
}

export function isReservedSecretKey(key: string): boolean {
  const upper = key.trim().toUpperCase();
  return (
    upper.startsWith("NEON_") ||
    upper === "DATABASE_URL" ||
    upper === "DATABASE_URL_UNPOOLED" ||
    upper === "NODERUNNER_WEBHOOK_SECRET"
  );
}

export const WorkflowSecretSpecSchema = z.object({
  key: z.string().min(1).max(64).transform(normalizeSecretKey),
  label: z.string().min(1).max(80),
  description: z.string().max(240).optional().default(""),
  placeholder: z.string().max(120).optional(),
  docsUrl: z.string().max(300).optional(),
  required: z.boolean().optional().default(true),
  isSecret: z.boolean().optional().default(true),
});

export type WorkflowSecretSpec = z.infer<typeof WorkflowSecretSpecSchema>;

export const WorkflowDefinitionSchema = z.object({
  nodes: z.array(WorkflowNodeSchema),
  edges: z.array(WorkflowEdgeSchema),
  sampleInput: z.record(z.string(), z.unknown()).optional(),
  requiredSecrets: z.array(WorkflowSecretSpecSchema).optional(),
});

export type WorkflowDefinition = z.infer<typeof WorkflowDefinitionSchema>;

const KNOWN_SECRET_PRESETS: Record<
  string,
  Omit<WorkflowSecretSpec, "key" | "required">
> = {
  TELEGRAM_BOT_TOKEN: {
    label: "Telegram Bot Token",
    description: "Create a bot with @BotFather on Telegram (/newbot) and paste the HTTP API token.",
    placeholder: "123456789:AAH...",
    docsUrl: "https://core.telegram.org/bots/tutorial#obtain-your-bot-token",
    isSecret: true,
  },
  TELEGRAM_CHAT_ID: {
    label: "Telegram Chat ID",
    description: "Target user, group, or channel ID where the bot should send messages.",
    placeholder: "-1001234567890",
    isSecret: false,
  },
  SLACK_WEBHOOK_URL: {
    label: "Slack Webhook URL",
    description: "Incoming Webhook URL from your Slack app settings.",
    placeholder: "https://hooks.slack.com/services/T000/B000/XXXX",
    docsUrl: "https://api.slack.com/messaging/webhooks",
    isSecret: true,
  },
  SLACK_BOT_TOKEN: {
    label: "Slack Bot Token",
    description: "Bot User OAuth Token (xoxb-...) from your Slack app.",
    placeholder: "xoxb-...",
    isSecret: true,
  },
  DISCORD_WEBHOOK_URL: {
    label: "Discord Webhook URL",
    description: "Channel Integrations → Webhooks URL in Discord.",
    placeholder: "https://discord.com/api/webhooks/...",
    isSecret: true,
  },
  RESEND_API_KEY: {
    label: "Resend API Key",
    description: "API key from your Resend dashboard for sending emails.",
    placeholder: "re_...",
    docsUrl: "https://resend.com/api-keys",
    isSecret: true,
  },
  GITHUB_TOKEN: {
    label: "GitHub Token",
    description: "Personal access token or fine-grained token for GitHub API requests.",
    placeholder: "ghp_...",
    docsUrl: "https://github.com/settings/tokens",
    isSecret: true,
  },
  STRIPE_API_KEY: {
    label: "Stripe Secret Key",
    description: "Secret API key from your Stripe Developers dashboard.",
    placeholder: "sk_live_...",
    isSecret: true,
  },
  SENDGRID_API_KEY: {
    label: "SendGrid API Key",
    description: "API key from SendGrid Settings → API Keys.",
    placeholder: "SG....",
    isSecret: true,
  },
  TWILIO_ACCOUNT_SID: {
    label: "Twilio Account SID",
    description: "Account SID from the Twilio Console.",
    placeholder: "AC...",
    isSecret: false,
  },
  TWILIO_AUTH_TOKEN: {
    label: "Twilio Auth Token",
    description: "Auth Token from the Twilio Console.",
    placeholder: "••••••••",
    isSecret: true,
  },
  NOTION_API_KEY: {
    label: "Notion Integration Token",
    description: "Internal integration secret from notion.so/my-integrations.",
    placeholder: "ntn_...",
    isSecret: true,
  },
  LINEAR_API_KEY: {
    label: "Linear API Key",
    description: "Personal API key from Linear Settings → API.",
    placeholder: "lin_api_...",
    isSecret: true,
  },
  AIRTABLE_API_KEY: {
    label: "Airtable Personal Access Token",
    description: "Personal access token from airtable.com/create/tokens.",
    placeholder: "pat...",
    isSecret: true,
  },
};

export function humanizeSecretKey(key: string): string {
  return key
    .split("_")
    .filter(Boolean)
    .map((part) => {
      if (["API", "ID", "URL", "SID", "JWT", "SMTP", "HTTP", "SSH", "AWS"].includes(part)) {
        return part;
      }
      return part.charAt(0) + part.slice(1).toLowerCase();
    })
    .join(" ");
}

function collectSecretKeysFromValue(value: unknown, out: Set<string>): void {
  if (typeof value === "string") {
    const regex = /\{\{\s*(?:secrets|env)\.([A-Za-z0-9_.-]+)\s*\}\}/g;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(value)) !== null) {
      const normalized = normalizeSecretKey(match[1]);
      if (!isReservedSecretKey(normalized)) {
        out.add(normalized);
      }
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectSecretKeysFromValue(item, out);
    return;
  }
  if (value !== null && typeof value === "object") {
    for (const v of Object.values(value as Record<string, unknown>)) {
      collectSecretKeysFromValue(v, out);
    }
  }
}

export function extractNodeSecretKeys(node: WorkflowNode): string[] {
  const keys = new Set<string>();
  collectSecretKeysFromValue(node.config, keys);
  return Array.from(keys);
}

/**
 * Returns the deduplicated list of external API keys / tokens / config values
 * required by a workflow, combining explicit `requiredSecrets` metadata with
 * any `{{secrets.KEY}}` or `{{env.KEY}}` references found in node configs.
 */
export function extractWorkflowSecrets(def: WorkflowDefinition): WorkflowSecretSpec[] {
  const map = new Map<string, WorkflowSecretSpec>();

  for (const spec of def.requiredSecrets ?? []) {
    const key = normalizeSecretKey(spec.key);
    if (isReservedSecretKey(key)) continue;
    const preset = KNOWN_SECRET_PRESETS[key];
    map.set(key, {
      key,
      label: spec.label || preset?.label || humanizeSecretKey(key),
      description: spec.description || preset?.description || "",
      placeholder: spec.placeholder || preset?.placeholder,
      docsUrl: spec.docsUrl || preset?.docsUrl,
      required: spec.required !== false,
      isSecret: spec.isSecret ?? preset?.isSecret ?? !/_ID$|_USERNAME$|_EMAIL$|_REGION$|_HOST$/.test(key),
    });
  }

  const referenced = new Set<string>();
  for (const node of def.nodes) {
    collectSecretKeysFromValue(node.config, referenced);
  }

  for (const key of referenced) {
    if (!map.has(key)) {
      const preset = KNOWN_SECRET_PRESETS[key];
      map.set(key, {
        key,
        label: preset?.label || humanizeSecretKey(key),
        description:
          preset?.description ||
          `Referenced as {{secrets.${key}}} in this workflow.`,
        placeholder: preset?.placeholder,
        docsUrl: preset?.docsUrl,
        required: true,
        isSecret:
          preset?.isSecret ?? !/_ID$|_USERNAME$|_EMAIL$|_REGION$|_HOST$/.test(key),
      });
    }
  }

  return Array.from(map.values());
}

export interface WorkflowRecord {
  id: string;
  name: string;
  description: string;
  slug: string;
  definition: WorkflowDefinition;
  version: number;
  deployed_version: number | null;
  invocation_url: string | null;
  webhook_secret_hint: string | null;
  trigger_id: string | null;
  trigger_cron: string | null;
  status: "draft" | "deployed" | "error";
  created_at: string;
  updated_at: string;
}

export interface WorkflowVersionRecord {
  id: string;
  workflow_id: string;
  version: number;
  summary: string;
  definition: WorkflowDefinition;
  created_at: string;
}

export interface NodeExecutionResult {
  nodeId: string;
  nodeLabel: string;
  nodeType: WorkflowNodeType;
  status: "success" | "error" | "skipped";
  startedAt: string;
  durationMs: number;
  input?: unknown;
  output?: unknown;
  error?: string;
}

export interface ExecutionRecord {
  id: string;
  workflow_id: string;
  workflow_version: number;
  mode: "test" | "webhook" | "schedule";
  status: "running" | "success" | "error";
  trigger_input: unknown;
  node_results: NodeExecutionResult[];
  final_output: unknown;
  error: string | null;
  duration_ms: number | null;
  started_at: string;
  finished_at: string | null;
}

export interface AiGatewayModel {
  id: string;
  name: string;
  owned_by: string;
  enabled: boolean;
  unavailable_reason?: string;
  recovery_url?: string;
}

export function makeFunctionSlug(name: string, id?: string): string {
  const cleaned = name
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
    .slice(0, 12);
  const suffix = (id || crypto.randomUUID())
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
    .slice(0, 6);
  const base = cleaned.length >= 2 ? cleaned : "wf";
  const slug = `${base}${suffix}`.slice(0, 20);
  return /^[a-z0-9]{1,20}$/.test(slug) ? slug : `wf${suffix}`;
}

export function defaultConfigForType(type: WorkflowNodeType): Record<string, unknown> {
  switch (type) {
    case "webhook_trigger":
      return WebhookTriggerConfigSchema.parse({});
    case "schedule_trigger":
      return ScheduleTriggerConfigSchema.parse({});
    case "http_request":
      return HttpRequestConfigSchema.parse({});
    case "postgres_query":
      return PostgresQueryConfigSchema.parse({});
    case "ai_generate":
      return AiGenerateConfigSchema.parse({});
    case "web_search":
      return WebSearchConfigSchema.parse({});
    case "mcp_tool":
      return McpToolConfigSchema.parse({});
    case "custom_function":
      return CustomFunctionConfigSchema.parse({});
    case "condition":
      return ConditionConfigSchema.parse({});
    case "transform":
      return TransformConfigSchema.parse({});
  }
}

export const STARTER_WORKFLOW: WorkflowDefinition = {
  nodes: [
    {
      id: "trigger_1",
      type: "webhook_trigger",
      label: "Incoming Webhook",
      position: { x: 80, y: 180 },
      config: { method: "POST", path: "/run", requireSecret: true },
    },
    {
      id: "pg_1",
      type: "postgres_query",
      label: "Check DB Clock",
      position: { x: 370, y: 180 },
      config: {
        sql: "SELECT NOW() AS checked_at, current_database() AS db_name;",
        params: [],
      },
    },
    {
      id: "ai_1",
      type: "ai_generate",
      label: "Summarize with AI",
      position: { x: 670, y: 180 },
      config: {
        model: DEFAULT_AI_MODEL,
        systemPrompt:
          "You are a concise backend automation assistant. Return a brief 1-sentence summary.",
        prompt:
          "Event message: {{trigger.body.message}}. Database: {{nodes.pg_1.rows.0.db_name}} at {{nodes.pg_1.rows.0.checked_at}}.",
        temperature: 0.2,
        jsonMode: false,
      },
    },
    {
      id: "transform_1",
      type: "transform",
      label: "Format Response",
      position: { x: 970, y: 180 },
      config: {
        outputTemplate: JSON.stringify(
          {
            ok: true,
            summary: "{{nodes.ai_1.text}}",
            database: "{{nodes.pg_1.rows.0.db_name}}",
            checkedAt: "{{nodes.pg_1.rows.0.checked_at}}",
          },
          null,
          2,
        ),
      },
    },
  ],
  edges: [
    { id: "e_1", source: "trigger_1", target: "pg_1" },
    { id: "e_2", source: "pg_1", target: "ai_1" },
    { id: "e_3", source: "ai_1", target: "transform_1" },
  ],
  sampleInput: {
    message: "New user signed up for Node Runner Pro",
    priority: "high",
  },
};
