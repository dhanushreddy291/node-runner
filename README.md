# Node Runner

Describe a backend workflow in plain English, edit it on a visual canvas, test it against your Neon branch, and deploy it as a Neon Function.

[Try it live](https://noderunner.vercel.app/). This repository is the app built in the Neon guide [Build full-stack apps with AI coding agents and Neon](https://neon.com/guides/build-apps-with-ai-coding-agents-neon).

Node Runner is a stateless Next.js app. It has no server database and no required environment variables. You paste a [project-scoped Neon API key](https://neon.com/docs/manage/api-keys#types-of-api-keys) into the browser. That key stays in `sessionStorage` and is sent per request as `x-neon-api-key`. Workflows, runs, and deployed functions live in your Neon project.

## Features

- Ten node types: webhook, cron schedule, Postgres query, AI model, HTTP request, web search, MCP tool, custom function, condition, and formatted output.
- Plain-English generation and edits through your branch's [Neon AI Gateway](https://neon.com/docs/ai-gateway/overview).
- Test runs against live branch data, with Markdown and tables in the Test panel.
- Deploy a self-contained Node.js runner to [Neon Functions](https://neon.com/docs/compute/functions/overview), and cron workflows as [Function Triggers](https://neon.com/docs/compute/functions/triggers/overview).
- Workflow keys such as Slack webhook URLs and Telegram bot tokens stay out of Postgres. Placeholders like `{{secrets.SLACK_WEBHOOK_URL}}` are saved in the graph. On deploy, the values are written as Function environment variables.
- Experiment branches: copy the open branch, edit and deploy there, then promote a workflow back to the parent.
- **Open demo** on the landing page loads a read-only hourly Hacker News to Slack workflow. Saving, test runs, and deploy ask for an API key.

## Prerequisites

- Node.js 22 or later
- A [Neon account](https://console.neon.tech/)
- A project in a region that supports Functions and AI Gateway: `aws-us-east-1`, `aws-us-east-2`, `aws-eu-central-1`, or `aws-ap-southeast-1`
- [AI Gateway prepaid credits](https://neon.com/docs/ai-gateway/prepaid-credits) for generation, AI nodes, and web search

## Run locally

```bash
npm install
npm run dev
```

Open [http://localhost:3005](http://localhost:3005).

`npm run dev` bundles the function runner, then starts Next.js. The dev server is port **3005**. `npm start` after a production build uses port 3000.

You can click **Open demo** and inspect the sample graph without a key.

## Connect a Neon project

1. Open the [Neon Console](https://console.neon.tech/), switch to your organization, then **Settings → API keys → Create new → Project-scoped**. A personal key can reach every project on the account.
2. Paste that key into Node Runner and choose the project and branch.

The same key can be created with the Neon CLI:

```bash
neon api-keys create --name noderunner --project-id <project-id>
```

On connect, Node Runner creates a `noderunner` schema in that branch if it is missing:

| Table | Contents |
| --- | --- |
| `noderunner.workflows` | Current workflow graph, deploy URL, and status |
| `noderunner.workflow_versions` | Version snapshots |
| `noderunner.executions` | Test runs and deployed invocations |

## Deploy the site

The Next.js app itself needs no environment variables. Import the repository into Vercel, or run it on any Node.js host:

```bash
npm run build
npm start
```

Deployed *workflows* are separate. **Deploy** in the studio uploads a function bundle to the selected Neon branch. Neon injects `DATABASE_URL` and the AI Gateway credentials. Webhook workflows receive `NODERUNNER_WEBHOOK_SECRET`.

## How it works

| Piece | Role |
| --- | --- |
| Next.js app | Landing page, canvas, inspector, and API routes that forward your project-scoped key |
| Lakebase Postgres | Workflow definitions, versions, and execution history on your branch |
| Neon AI Gateway | Turns a description into a graph and runs AI and web search nodes |
| Neon Functions and Function Triggers | HTTP endpoints and native cron schedules for deployed workflows |
| Neon branches | Isolated experiment copies so edits can be tested before promotion to the parent |

The canvas and the deployed runner share one executor. `scripts/build-runner.mjs` bundles `src/runner/entry.ts` into the artifact the Deploy panel shows and uploads.

## Project layout

```text
src/app/            Landing page and API routes
src/components/     Studio, connect screen, and landing page
src/lib/            Graph types, engine, Neon API client, and packager
src/runner/entry.ts Deployed Neon Function entry
scripts/            Runner bundle build
```

`.agents/skills` holds the agent skill packs used while building this app. They are not required to install or run Node Runner. The guide covers how they were used.

## Learn more

- [Guide: Build full-stack apps with AI coding agents and Neon](https://neon.com/guides/build-apps-with-ai-coding-agents-neon)
- [Node Runner live demo](https://noderunner.vercel.app/)
- [Agent Skills](https://neon.com/docs/ai/agent-skills)
- [Neon Functions](https://neon.com/docs/compute/functions/overview)
- [Neon AI Gateway](https://neon.com/docs/ai-gateway/overview)
- [Branch your backend](https://neon.com/docs/concepts/branch-your-backend)
