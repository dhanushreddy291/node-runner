import type { NeonSession } from "@/components/types";
import {
  DEFAULT_AI_MODEL,
  type WorkflowDefinition,
  type WorkflowRecord,
} from "@/lib/workflow-types";

export const HN_DEMO_WORKFLOW: WorkflowDefinition = {
  nodes: [
    {
      id: "cron_1",
      type: "schedule_trigger",
      label: "Every hour",
      position: { x: 40, y: 160 },
      config: {
        cron: "0 * * * *",
        functionPath: "/cron",
        description: "Every hour at minute 0, UTC",
      },
    },
    {
      id: "http_hn",
      type: "http_request",
      label: "Fetch front page",
      position: { x: 360, y: 160 },
      config: {
        method: "GET",
        url: "https://hn.algolia.com/api/v1/search?tags=front_page&hitsPerPage=8",
        headers: {},
        body: "",
        timeoutMs: 15000,
      },
    },
    {
      id: "ai_1",
      type: "ai_generate",
      label: "Spoken summary",
      position: { x: 700, y: 160 },
      config: {
        model: DEFAULT_AI_MODEL,
        systemPrompt:
          "Write a short briefing a person could read aloud. Plain sentences. No markdown, no stage directions.",
        prompt:
          "Turn this Hacker News front page into a spoken summary of about a minute:\n{{nodes.http_hn.data}}",
        temperature: 0.3,
        jsonMode: false,
      },
    },
    {
      id: "http_slack",
      type: "http_request",
      label: "Post text to Slack",
      position: { x: 1040, y: 160 },
      config: {
        method: "POST",
        url: "{{secrets.SLACK_WEBHOOK_URL}}",
        headers: { "Content-Type": "application/json" },
        body: '{"text":"{{nodes.ai_1.text}}"}',
        timeoutMs: 15000,
      },
    },
  ],
  edges: [
    { id: "e_hn_1", source: "cron_1", target: "http_hn" },
    { id: "e_hn_2", source: "http_hn", target: "ai_1" },
    { id: "e_hn_3", source: "ai_1", target: "http_slack" },
  ],
  sampleInput: {},
  requiredSecrets: [
    {
      key: "SLACK_WEBHOOK_URL",
      label: "Slack Webhook URL",
      description: "Incoming webhook. The summary is posted as text.",
      required: true,
      isSecret: true,
    },
  ],
};

export const DEMO_WORKFLOW_RECORD: WorkflowRecord = {
  id: "demo_hn_hour",
  name: "Hacker News hour",
  description:
    "Every hour, fetch the Hacker News front page, write a summary meant to be read aloud, and post that text to Slack.",
  slug: "hnhour",
  definition: HN_DEMO_WORKFLOW,
  version: 1,
  deployed_version: null,
  invocation_url: null,
  webhook_secret_hint: null,
  trigger_id: null,
  trigger_cron: "0 * * * *",
  status: "draft",
  created_at: "2026-01-01T00:00:00.000Z",
  updated_at: "2026-01-01T00:00:00.000Z",
};

/** Display stand-in. Never sent to Neon. The demo does not call the API. */
export const DEMO_DISPLAY_SESSION: NeonSession = {
  apiKey: "",
  user: null,
  organizations: [],
  projects: [],
  project: {
    id: "demo",
    name: "Demo",
    region_id: "not-connected",
    org_id: null,
    pg_version: 17,
    created_at: "",
    updated_at: "",
    supportedRegion: false,
    hasIpAllow: false,
  },
  branch: {
    id: "demo",
    project_id: "demo",
    name: "preview",
    default: false,
    protected: false,
    current_state: "ready",
  },
  databaseName: "",
  roleName: "",
  tables: [],
  aiGateway: null,
  aiGatewayError: null,
};
