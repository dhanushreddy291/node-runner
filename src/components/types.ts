import type {
  AiGatewayModel,
  WorkflowNodeType,
  WorkflowSecretSpec,
} from "@/lib/workflow-types";
import type { TableSchemaSummary } from "@/lib/user-db";

export interface ConnectedUser {
  id: string;
  email: string;
  name: string;
  last_name: string;
  plan: string;
}

export interface ConnectedOrg {
  id: string;
  name: string;
  handle: string;
  plan: string;
}

export interface ConnectedProject {
  id: string;
  name: string;
  region_id: string;
  org_id: string | null;
  pg_version: number;
  created_at: string;
  updated_at: string;
  supportedRegion: boolean;
  hasIpAllow: boolean;
}

export interface ConnectedBranch {
  id: string;
  project_id: string;
  name: string;
  default: boolean;
  protected: boolean;
  current_state: string;
  parent_id?: string | null;
  expires_at?: string | null;
}

export interface AiGatewaySession {
  enabled: boolean;
  baseUrl: string;
  token: string;
  models: AiGatewayModel[];
  enabledModels: AiGatewayModel[];
  unavailableReason?: string;
  recoveryUrl?: string;
}

export interface NeonSession {
  apiKey: string;
  isProjectScoped?: boolean;
  keyScope?: "personal" | "organization" | "project";
  user: ConnectedUser | null;
  organizations: ConnectedOrg[];
  projects: ConnectedProject[];
  project: ConnectedProject;
  branch: ConnectedBranch;
  databaseName: string;
  roleName: string;
  tables: TableSchemaSummary[];
  aiGateway: AiGatewaySession | null;
  aiGatewayError: string | null;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  timestamp: string;
  requiredSecrets?: WorkflowSecretSpec[];
}

export interface NodeMeta {
  type: WorkflowNodeType;
  title: string;
  shortTitle: string;
  category: "Trigger" | "Action" | "Logic";
  description: string;
  accent: string;
  iconBgClass: string;
  borderClass: string;
  badgeClass: string;
}

export const NODE_CATALOG: NodeMeta[] = [
  {
    type: "webhook_trigger",
    title: "Webhook Trigger",
    shortTitle: "Webhook",
    category: "Trigger",
    description: "Start on an authenticated HTTP request",
    accent: "#101418",
    iconBgClass: "bg-[#101418] text-[#F7F9FB]",
    borderClass: "border-[#C3CED6]",
    badgeClass: "bg-[#E7EEF2] text-[#243038] border-[#C3CED6]",
  },
  {
    type: "schedule_trigger",
    title: "Schedule (Cron)",
    shortTitle: "Schedule",
    category: "Trigger",
    description: "Run automatically on a UTC cron schedule",
    accent: "#101418",
    iconBgClass: "bg-[#101418] text-[#F7F9FB]",
    borderClass: "border-[#C3CED6]",
    badgeClass: "bg-[#E7EEF2] text-[#243038] border-[#C3CED6]",
  },
  {
    type: "postgres_query",
    title: "Postgres Query",
    shortTitle: "Postgres",
    category: "Action",
    description: "Run parameterized SQL on your Neon branch",
    accent: "#101418",
    iconBgClass: "bg-[#101418] text-[#F7F9FB]",
    borderClass: "border-[#C3CED6]",
    badgeClass: "bg-[#E7EEF2] text-[#243038] border-[#C3CED6]",
  },
  {
    type: "ai_generate",
    title: "AI Generation",
    shortTitle: "AI Model",
    category: "Action",
    description: "Generate text or JSON via Neon AI Gateway",
    accent: "#101418",
    iconBgClass: "bg-[#101418] text-[#F7F9FB]",
    borderClass: "border-[#C3CED6]",
    badgeClass: "bg-[#E7EEF2] text-[#243038] border-[#C3CED6]",
  },
  {
    type: "http_request",
    title: "HTTP Request",
    shortTitle: "HTTP",
    category: "Action",
    description: "Call any external REST API or webhook",
    accent: "#101418",
    iconBgClass: "bg-[#101418] text-[#F7F9FB]",
    borderClass: "border-[#C3CED6]",
    badgeClass: "bg-[#E7EEF2] text-[#243038] border-[#C3CED6]",
  },
  {
    type: "web_search",
    title: "Web Search",
    shortTitle: "Search",
    category: "Action",
    description: "Search with Gemini, then answer with your base model",
    accent: "#101418",
    iconBgClass: "bg-[#101418] text-[#F7F9FB]",
    borderClass: "border-[#C3CED6]",
    badgeClass: "bg-[#E7EEF2] text-[#243038] border-[#C3CED6]",
  },
  {
    type: "mcp_tool",
    title: "MCP Tool",
    shortTitle: "MCP",
    category: "Action",
    description: "Call a tool on an HTTP MCP server you connect",
    accent: "#101418",
    iconBgClass: "bg-[#101418] text-[#F7F9FB]",
    borderClass: "border-[#C3CED6]",
    badgeClass: "bg-[#E7EEF2] text-[#243038] border-[#C3CED6]",
  },
  {
    type: "custom_function",
    title: "Function",
    shortTitle: "Function",
    category: "Action",
    description: "Describe a step or paste pseudocode, then compile it",
    accent: "#101418",
    iconBgClass: "bg-[#101418] text-[#F7F9FB]",
    borderClass: "border-[#C3CED6]",
    badgeClass: "bg-[#E7EEF2] text-[#243038] border-[#C3CED6]",
  },
  {
    type: "condition",
    title: "Condition (If / Else)",
    shortTitle: "Condition",
    category: "Logic",
    description: "Branch execution down True or False paths",
    accent: "#101418",
    iconBgClass: "bg-[#101418] text-[#F7F9FB]",
    borderClass: "border-[#C3CED6]",
    badgeClass: "bg-[#E7EEF2] text-[#243038] border-[#C3CED6]",
  },
  {
    type: "transform",
    title: "Transform / Output",
    shortTitle: "Output",
    category: "Logic",
    description: "Shape JSON payload for the final response",
    accent: "#101418",
    iconBgClass: "bg-[#101418] text-[#F7F9FB]",
    borderClass: "border-[#C3CED6]",
    badgeClass: "bg-[#E7EEF2] text-[#243038] border-[#C3CED6]",
  },
];

export const NODE_META_MAP: Record<WorkflowNodeType, NodeMeta> = Object.fromEntries(
  NODE_CATALOG.map((m) => [m.type, m]),
) as Record<WorkflowNodeType, NodeMeta>;

export const CRON_PRESETS: Array<{ label: string; cron: string; detail: string }> = [
  { label: "Every 5m", cron: "*/5 * * * *", detail: "Every 5 minutes" },
  { label: "Hourly", cron: "0 * * * *", detail: "Every hour" },
  { label: "Daily 9am", cron: "0 9 * * *", detail: "Every day at 09:00 UTC" },
  { label: "Mon 9am", cron: "0 9 * * 1", detail: "Every Monday at 09:00 UTC" },
];

export const PROMPT_TEMPLATES = [
  {
    title: "Latest AI news",
    summary: "Morning briefing of the latest AI news, via Exa",
    prompt:
      "Every morning, use the Exa MCP server at https://mcp.exa.ai/mcp (tool web_search_exa, no API key) to find the latest AI news. Write a short briefing of the top stories and return that briefing.",
  },
  {
    title: "Hacker News to Slack",
    summary: "Hourly front-page summary as a Slack message",
    prompt:
      "Every hour, fetch the Hacker News front page from https://hn.algolia.com/api/v1/search?tags=front_page&hitsPerPage=8, write a short summary of the top stories, and post that summary to Slack as a message using an incoming webhook.",
  },
  {
    title: "GitHub activity",
    summary: "Latest commits, open issues, and pull requests",
    prompt:
      "When I send a GitHub owner and repo, fetch the latest commits, the open issues, and the open pull requests from the public GitHub API, then write a short activity report and return it. Sample input is { \"owner\": \"neondatabase\", \"repo\": \"neon\" }. Use three GET requests, filling owner and repo from the input: https://api.github.com/repos/{owner}/{repo}/commits?per_page=8, https://api.github.com/repos/{owner}/{repo}/issues?state=open&per_page=8, and https://api.github.com/repos/{owner}/{repo}/pulls?state=open&per_page=8. A public repo needs no token. Separate pull requests from issues in the report.",
  },
  {
    title: "Daily digest to Telegram",
    summary: "Morning database note sent to your chat",
    prompt:
      "Every morning at 09:00 UTC, query this Postgres branch for a health snapshot (current time, database size, and connection count), write a short note about it, and send that note to my Telegram chat with the Telegram Bot API.",
  },
  {
    title: "Score a new lead",
    summary: "Score the lead and save it when it clears 70",
    prompt:
      "When a new lead arrives as JSON with name, email, company, and message, score how likely they are to buy from 1 to 100 and give a one-sentence reason. If the score is over 70, save the lead in Postgres, creating the table if it does not exist. Reply with the score, the reason, and whether it was saved.",
  },
  {
    title: "Sort a support ticket",
    summary: "Mark it urgent or normal, then draft the reply",
    prompt:
      "When a support ticket arrives with subject, body, and customerEmail, decide whether it is urgent or normal and draft a short reply. If it is urgent, the reply should say someone will follow up today. Return the urgency and the reply.",
  },
  {
    title: "Answer from the web",
    summary: "Google Search, then a short answer with sources",
    prompt:
      "When I send a question, search the web with Google and reply with a short answer and the sources you used. Sample question: What changed in AI this month?",
  },
  {
    title: "Summarize a link",
    summary: "Fetch a URL and return a short summary",
    prompt:
      "When I send a URL, fetch that page and reply with a short summary of what it says. Sample input is { \"url\": \"https://neon.com/docs/introduction\" }.",
  },
];
