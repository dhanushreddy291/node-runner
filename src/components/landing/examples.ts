export interface TraceStep {
  id: string;
  name: string;
  detail: string;
  clause: string;
  trace: string;
}

export interface WorkflowExample {
  id: string;
  label: string;
  steps: TraceStep[];
  note?: string;
}

export const DEFAULT_WORKFLOW_EXAMPLE_ID = "hn";

export const WORKFLOW_EXAMPLES: WorkflowExample[] = [
  {
    id: "hn",
    label: "Hacker News to Slack",
    steps: [
      {
        id: "cron",
        name: "Every hour",
        detail: "0 * * * *, Function Trigger",
        clause: "Every hour",
        trace: "Fires at minute 0, UTC. No one has to call the function.",
      },
      {
        id: "hn",
        name: "Front page",
        detail: "GET the public Algolia front page",
        clause: "fetch the Hacker News front page",
        trace: "8 stories, each with a title, a link, and points.",
      },
      {
        id: "ai",
        name: "Summary",
        detail: "Short summary of the front page",
        clause: "write a short summary",
        trace: "On Hacker News this hour: a Show HN, a Postgres thread, and six more.",
      },
      {
        id: "slack",
        name: "Slack",
        detail: "Incoming webhook, text field",
        clause: "post it to Slack",
        trace: '{ "text": "On Hacker News this hour: …" }',
      },
    ],
    note: "Slack receives the summary as text. The webhook URL stays in this browser.",
  },
  {
    id: "news",
    label: "Latest AI news",
    steps: [
      {
        id: "cron",
        name: "Every morning",
        detail: "0 9 * * *, Function Trigger",
        clause: "Every morning",
        trace: "Fires at 09:00 UTC. No one has to call the function.",
      },
      {
        id: "exa",
        name: "Exa",
        detail: "mcp.exa.ai · web_search_exa",
        clause: "look up the latest AI news with Exa",
        trace: "The top stories from this morning. The Exa server does not need a key.",
      },
      {
        id: "ai",
        name: "Briefing",
        detail: "Short summary of the top stories",
        clause: "write a short briefing",
        trace: "This morning: a model release, a research note, and four more.",
      },
      {
        id: "output",
        name: "Reply",
        detail: "JSON for the caller",
        clause: "return that briefing",
        trace: '{ "briefing": "This morning: a model release, a research note, and four more." }',
      },
    ],
    note: "The server is https://mcp.exa.ai/mcp. It does not need a key.",
  },
  {
    id: "github",
    label: "GitHub activity",
    steps: [
      {
        id: "webhook",
        name: "Repo",
        detail: "POST /run with owner and repo",
        clause: "When I send a repo",
        trace: '{ "owner": "neondatabase", "repo": "neon" }',
      },
      {
        id: "github",
        name: "GitHub",
        detail: "GET commits, issues, and pull requests",
        clause: "fetch recent commits, issues, and pull requests",
        trace: "8 commits, 8 open issues, and 8 open pull requests. A public repo needs no token.",
      },
      {
        id: "ai",
        name: "Report",
        detail: "A short activity note",
        clause: "write a short activity report",
        trace: "Three commits landed overnight. Four issues are still open. Two pull requests are waiting.",
      },
      {
        id: "output",
        name: "Reply",
        detail: "JSON for the caller",
        clause: "return that report",
        trace: '{ "repo": "neondatabase/neon", "report": "Three commits landed overnight. …" }',
      },
    ],
    note: "Three public GitHub requests. A public repo needs no token.",
  },
  {
    id: "digest",
    label: "Daily digest to Telegram",
    steps: [
      {
        id: "cron",
        name: "Every morning",
        detail: "0 9 * * *, Function Trigger",
        clause: "Every morning at 09:00 UTC",
        trace: "Fires once a day. No one has to call the function.",
      },
      {
        id: "postgres",
        name: "Health snapshot",
        detail: "Time, size, and connections",
        clause: "query this branch for a health snapshot",
        trace: '{ "current_time": "09:00 UTC", "db_size": "1.8 GB", "connections": 42 }',
      },
      {
        id: "ai",
        name: "Health note",
        detail: "A model on your AI Gateway",
        clause: "write a short note",
        trace: "42 connections at 09:00 UTC. Database size is 1.8 GB. Nothing else needs a look.",
      },
      {
        id: "http",
        name: "Telegram",
        detail: "Bot API, your chat",
        clause: "send it to Telegram",
        trace: "The note is posted to your chat. You paste the bot token in the studio.",
      },
    ],
    note: "The bot token stays in this browser, alongside the API key.",
  },
  {
    id: "triage",
    label: "Score a new lead",
    steps: [
      {
        id: "webhook",
        name: "New lead",
        detail: "POST /run with the lead",
        clause: "When a new lead arrives",
        trace: '{ "name": "Kai", "email": "kai@northwind.io", "company": "Northwind", "message": "We need branching for preview databases." }',
      },
      {
        id: "ai",
        name: "Score",
        detail: "1–100 and a one-sentence reason",
        clause: "score how likely they are to buy",
        trace: '{ "score": 84, "reason": "Asked for preview databases. Named a company." }',
      },
      {
        id: "condition",
        name: "Worth keeping",
        detail: "Continue only if score > 70",
        clause: "keep it if the score clears 70",
        trace: "84 clears 70, so the lead is saved. A lower score gets a JSON reply and no new row.",
      },
      {
        id: "postgres",
        name: "Save the lead",
        detail: "INSERT on this branch",
        clause: "save that lead in Postgres",
        trace: "Kai at Northwind is written on your branch, with the score and the reason.",
      },
    ],
    note: "A lead under 70 gets a JSON reply and is not inserted.",
  },
  {
    id: "ticket",
    label: "Sort a support ticket",
    steps: [
      {
        id: "webhook",
        name: "Ticket",
        detail: "POST /run with subject, body, and email",
        clause: "When a support ticket arrives",
        trace: '{ "subject": "Cannot connect", "body": "The pooled connection times out.", "customerEmail": "ada@example.com" }',
      },
      {
        id: "ai",
        name: "Urgency",
        detail: "Urgent or normal",
        clause: "decide if it is urgent or normal",
        trace: '{ "urgency": "urgent", "reason": "The database connection is down." }',
      },
      {
        id: "reply",
        name: "Reply draft",
        detail: "A short note for the customer",
        clause: "draft a short reply",
        trace: "Someone will follow up today. The pooled connection timeout is the first thing we will check.",
      },
      {
        id: "output",
        name: "Return",
        detail: "JSON for the caller",
        clause: "return the urgency and the reply",
        trace: '{ "urgency": "urgent", "reply": "Someone will follow up today. …" }',
      },
    ],
    note: "An urgent ticket says someone will follow up today. A normal ticket gets the drafted answer.",
  },
  {
    id: "grounding",
    label: "Answer from the web",
    steps: [
      {
        id: "webhook",
        name: "Question",
        detail: "POST /run with a question",
        clause: "When a question comes in",
        trace: '{ "question": "What changed in AI this month?" }',
      },
      {
        id: "search",
        name: "Google Search",
        detail: "Gemini searches Google, with today's date",
        clause: "search Google",
        trace: "Pages Google returned for this month, with their domains.",
      },
      {
        id: "answer",
        name: "Answer",
        detail: "Your gateway model writes from those pages",
        clause: "write the answer from those pages",
        trace: "A short answer that names the sites it used.",
      },
      {
        id: "output",
        name: "Reply",
        detail: "JSON for the caller",
        clause: "return it with the sources",
        trace:
          '{ "question": "What changed in AI this month?", "answer": "…", "sources": [{ "domain": "…", "title": "…", "uri": "…" }] }',
      },
    ],
    note: "Search and the written answer are one web search node. Gemini is sent today's date. No Google API key.",
  },
  {
    id: "link",
    label: "Summarize a link",
    steps: [
      {
        id: "webhook",
        name: "Link",
        detail: "POST /run with a URL",
        clause: "When I send a URL",
        trace: '{ "url": "https://neon.com/docs/introduction" }',
      },
      {
        id: "http",
        name: "Page",
        detail: "GET that URL",
        clause: "fetch that page",
        trace: "The introduction page comes back as HTML.",
      },
      {
        id: "ai",
        name: "Summary",
        detail: "A short note on what it says",
        clause: "write a short summary",
        trace: "Neon is a Postgres service. The page explains how to create a project and connect.",
      },
      {
        id: "output",
        name: "Reply",
        detail: "JSON for the caller",
        clause: "return the summary",
        trace: '{ "url": "https://neon.com/docs/introduction", "summary": "Neon is a Postgres service. …" }',
      },
    ],
    note: "Any public URL. The page is fetched, then summarized.",
  },
];
