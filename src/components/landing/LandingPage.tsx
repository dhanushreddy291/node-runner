"use client";

import React, { useEffect, useState } from "react";
import { ConnectScreen, type ConnectScreenProps } from "@/components/ConnectScreen";
import { NODE_CATALOG } from "@/components/types";
import type { WorkflowNodeType } from "@/lib/workflow-types";
import { WorkflowStage } from "./WorkflowStage";

const NAV = [
  { href: "#run", label: "How it works" },
  { href: "#experiments", label: "Experiments" },
  { href: "#nodes", label: "Nodes" },
];

const RUN_STEPS = [
  {
    title: "Describe",
    body: "Write the job the way you would explain it to another engineer. A morning database note in Telegram, the Hacker News front page in Slack, today's GitHub commits, or a question answered from the web. When the AI Gateway is available on the branch, the agent drafts the graph. You can also start from a blank canvas.",
  },
  {
    title: "Edit",
    body: "Place a trigger, then Postgres, HTTP, the AI Gateway, web search, an MCP tool, a compiled function, a condition, or a JSON output.",
  },
  {
    title: "Keys",
    body: "If the job needs a bot token, a webhook, or another third-party key, the graph uses a placeholder such as {{secrets.TELEGRAM_BOT_TOKEN}} or {{secrets.SLACK_WEBHOOK_URL}}. The agent then asks you to paste the value. You can close that dialog and add it later. The token stays in this browser until you deploy, when it becomes an environment variable on your Neon Function. The graph never contains the token.",
  },
  {
    title: "Test",
    body: "Run the graph against sample input on the branch you selected, before anything is deployed.",
  },
  {
    title: "Deploy",
    body: "Node Runner packages a Node.js runner and the graph as a Neon Function on that branch. Neon injects the branch database URL and the AI Gateway credentials. A schedule becomes a Function Trigger.",
  },
];

const NODE_DETAILS: Record<WorkflowNodeType, string> = {
  webhook_trigger: "POST /run\nOptional shared secret, or a bearer token.",
  schedule_trigger: "0 9 * * *\nEvery day at 09:00 UTC. Deployed as a Function Trigger.",
  postgres_query: "SELECT NOW() AS current_time;\nParameters bind as $1, $2, and so on.",
  ai_generate:
    "Summarize the following input: {{trigger.body}}\nAny model enabled on your AI Gateway. JSON mode is optional.",
  http_request: "Method, URL, headers, and body.\n{{template}} fields pull values from earlier nodes.",
  web_search:
    "Query: {{prev}}\nGemini searches Google with today's date. Your base model writes the answer.",
  mcp_tool:
    "https://mcp.exa.ai/mcp\nweb_search_exa · no API key required on the free server.",
  custom_function:
    "Describe the step, or paste pseudocode.\nCompile turns it into template, HTTP, and pick steps.",
  condition: "{{trigger.body.status}} equals active\nTrue and False are separate paths.",
  transform: '{ "ok": true, "timestamp": "{{meta.startedAt}}", "data": "{{prev}}" }',
};

const DATA_ROWS = [
  {
    label: "This site",
    body: "No account and no database. Each request sends your key to Neon as the x-neon-api-key header and does not write it down. Closing the tab drops the key from this browser.",
  },
  {
    label: "Key",
    body: "Use a project-scoped key. It can reach only that one project. In the Neon console, open your organization, then Settings, API keys, Create new, and choose Project-scoped. A personal key can reach every project on the account.",
  },
  {
    label: "Branch",
    body: "Workflows, versions, and execution history are rows in a noderunner schema on the branch you pick: workflows, workflow_versions, and executions. They branch with your data.",
  },
  {
    label: "Tokens",
    body: "Bot tokens and webhooks stay in this browser until you deploy. Deploy writes them as environment variables on your Neon Function.",
  },
];

const EXPERIMENT_STEPS = [
  {
    title: "Experiment",
    body: "Forks the branch you have open. The child is named exp- and expires after 7 days when the project allows it. Workflows and rows come with the copy. Deploys and database writes stay on the child. The parent is unchanged.",
  },
  {
    title: "Promote",
    body: "Saves the open workflow's graph on the parent and deploys the same function bundle there. Environment variables already on the parent stay. Rows that exist only on the experiment are not copied back.",
  },
  {
    title: "Leave",
    body: "Back returns to the parent without copying. Delete removes the experiment branch. You can keep more than one. The project and branch name in the header lists every branch, and experiments are marked.",
  },
];

function focusStudioKey(event: React.MouseEvent<HTMLAnchorElement>) {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
  const field = document.getElementById("neon-api-key");
  if (!field) return;
  window.setTimeout(() => {
    field.focus({ preventScroll: true });
  }, 0);
}

interface LandingPageProps extends ConnectScreenProps {
  onOpenDemo: () => void;
  focusKey?: boolean;
  onFocusKeyHandled?: () => void;
}

export function LandingPage({
  initialApiKey = "",
  onConnected,
  onOpenDemo,
  focusKey = false,
  onFocusKeyHandled,
}: LandingPageProps) {
  const [scrolled, setScrolled] = useState(false);
  const [inkNav, setInkNav] = useState(false);
  const [openNode, setOpenNode] = useState<WorkflowNodeType>("webhook_trigger");

  useEffect(() => {
    const previousBackground = document.body.style.background;
    const theme = document.querySelector('meta[name="theme-color"]');
    const previousTheme = theme?.getAttribute("content");
    document.body.style.background = "#D5DDE3";
    theme?.setAttribute("content", "#D5DDE3");
    return () => {
      document.body.style.background = previousBackground;
      if (previousTheme) theme?.setAttribute("content", previousTheme);
    };
  }, []);

  useEffect(() => {
    if (!focusKey) return;
    document.getElementById("studio")?.scrollIntoView({ block: "start" });
    const timer = window.setTimeout(() => {
      document.getElementById("neon-api-key")?.focus({ preventScroll: true });
      onFocusKeyHandled?.();
    }, 60);
    return () => window.clearTimeout(timer);
  }, [focusKey, onFocusKeyHandled]);

  useEffect(() => {
    const root = document.documentElement;
    const previousPadding = root.style.scrollPaddingTop;
    const previousScrollbar = root.style.scrollbarColor;
    const theme = document.querySelector('meta[name="theme-color"]');
    const sync = () => {
      const header = document.querySelector("header");
      const height = header?.getBoundingClientRect().height ?? 80;
      root.style.scrollPaddingTop = `${Math.ceil(height)}px`;
      setScrolled(window.scrollY > 8);
      const studio = document.getElementById("studio");
      const ink = Boolean(studio && studio.getBoundingClientRect().top <= height + 28);
      setInkNav(ink);
      theme?.setAttribute("content", ink ? "#101418" : "#D5DDE3");
    };
    root.style.scrollbarColor = "#8AA0AD transparent";
    sync();
    window.addEventListener("scroll", sync, { passive: true });
    window.addEventListener("resize", sync);
    return () => {
      window.removeEventListener("scroll", sync);
      window.removeEventListener("resize", sync);
      root.style.scrollPaddingTop = previousPadding;
      root.style.scrollbarColor = previousScrollbar;
    };
  }, []);

  const activeNode = NODE_CATALOG.find((node) => node.type === openNode) ?? NODE_CATALOG[0];

  return (
    <div id="top" className="landing min-h-dvh text-[#101418]">
      <a href="#content" className="skip-link">
        Skip to content
      </a>

      <header
        className={`sticky top-0 z-40 ${
          inkNav
            ? "landing-ink border-b border-[#2A3842] bg-[#101418] text-[#E8EEF2]"
            : scrolled
              ? "border-b border-[#C3CED6] bg-[#D5DDE3]"
              : "border-b border-transparent bg-[#D5DDE3]"
        }`}
      >
        <div className="landing-bar mx-auto max-w-[1180px] px-5 py-4 sm:px-8 lg:px-10">
          <a
            href="#top"
            className={`landing-logo text-[1.55rem] font-semibold tracking-[-0.03em] ${
              inkNav ? "text-[#E8EEF2]" : "text-[#101418]"
            }`}
          >
            Node Runner
          </a>
          <nav aria-label="Page" className="landing-links">
            {NAV.map((item) => (
              <a
                key={item.href}
                href={item.href}
                className={inkNav ? "landing-nav landing-nav-ink" : "landing-nav"}
              >
                {item.label}
              </a>
            ))}
          </nav>
          <a href="#studio" className="landing-btn landing-cta" onClick={focusStudioKey}>
            Open the studio
          </a>
        </div>
      </header>

      <main id="content">
        <section aria-labelledby="hero-title" className="mx-auto max-w-[1180px] px-5 sm:px-8 lg:px-10">
          <div className="pt-8 sm:pt-12">
            <h1
              id="hero-title"
              className="max-w-[18ch] text-[clamp(2.7rem,4.7vw,4.15rem)] font-bold leading-[0.98] tracking-[-0.035em] text-[#101418] sm:max-w-none"
            >
              <span className="block">Write the workflow in a sentence.</span>
              <span className="block">Deploy it on your branch.</span>
            </h1>
            <p className="mt-5 max-w-[42rem] text-[1.0625rem] leading-relaxed text-[#243038] text-pretty sm:mt-6 sm:text-[1.125rem]">
              Describe the automation in plain English, edit the graph, and test it on the Neon branch you pick. Deploy writes a Neon Function onto that branch. This site stores nothing of its own.
            </p>
            <div className="mt-6 flex flex-wrap items-center gap-x-3 gap-y-3 sm:mt-8">
              <a href="#studio" className="landing-btn" onClick={focusStudioKey}>
                Open the studio
              </a>
              <button type="button" className="landing-btn-ghost" onClick={onOpenDemo}>
                Open demo
              </button>
              <p className="text-[0.9375rem] text-[#3A4C58]">
                {initialApiKey
                  ? "Your key is still in this session."
                  : "The API key stays in this browser."}
              </p>
            </div>
          </div>
          <div className="pt-8 pb-12 sm:pt-10 sm:pb-14">
            <WorkflowStage />
          </div>
        </section>

        <section id="run" aria-labelledby="run-title" className="border-t border-[#C3CED6]">
          <div className="mx-auto max-w-[1180px] px-5 py-12 sm:px-8 sm:py-14 lg:px-10">
            <h2
              id="run-title"
              className="max-w-[16ch] text-[clamp(2.15rem,4vw,3.35rem)] font-bold leading-[1.02] tracking-[-0.03em]"
            >
              From a sentence to a function.
            </h2>
            <ol className="mt-8 border-t border-[#C3CED6]">
              {RUN_STEPS.map((step) => (
                <li
                  key={step.title}
                  className="grid grid-cols-1 gap-2 border-b border-[#C3CED6] py-5 sm:grid-cols-[11rem_minmax(0,1fr)] sm:items-baseline sm:gap-8 sm:py-5"
                >
                  <h3 className="text-[1.7rem] font-semibold tracking-[-0.03em]">{step.title}</h3>
                  <p className="max-w-[58ch] text-[1.05rem] leading-relaxed text-[#243038]">{step.body}</p>
                </li>
              ))}
            </ol>
            <div className="mt-10 grid items-start gap-8 lg:grid-cols-3 lg:gap-6">
              <figure className="lg:col-span-2">
                <img
                  src="/landing/studio.webp"
                  width={1440}
                  height={900}
                  alt="The Node Runner studio editing Daily DB Health Digest. The graph queries Postgres, writes a summary, and sends it to Telegram. The inspector lists TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID."
                  className="w-full border border-[#C3CED6]"
                />
                <figcaption className="mt-3 text-[0.9375rem] leading-relaxed text-[#3A4C58]">
                  Daily DB Health Digest in the studio, on a project-scoped key. The graph reads Postgres, writes a summary, and sends it with a Telegram bot token. The Slack briefing is in the list beside it.
                </figcaption>
              </figure>
              <figure>
                <img
                  src="/landing/keys.webp"
                  width={512}
                  height={683}
                  alt="A dialog asking for a Telegram bot token and chat id. It says the values stay in browser session memory and are injected as Neon Function environment variables on deploy."
                  className="w-full border border-[#C3CED6]"
                />
                <figcaption className="mt-3 text-[0.9375rem] leading-relaxed text-[#3A4C58]">
                  When the graph needs a bot token, the studio asks you to add it. Nothing is saved until you choose Save keys.
                </figcaption>
              </figure>
            </div>
          </div>
        </section>

        <section id="custody" aria-labelledby="custody-title" className="border-t border-[#C3CED6]">
          <div className="mx-auto max-w-[1180px] px-5 py-12 sm:px-8 sm:py-14 lg:px-10">
            <h2
              id="custody-title"
              className="max-w-[16ch] text-[clamp(2.15rem,4vw,3.35rem)] font-bold leading-[1.02] tracking-[-0.03em]"
            >
              This site stores nothing.
            </h2>
            <p className="mt-5 max-w-[46ch] text-[1.05rem] leading-relaxed text-[#243038]">
              Node Runner does not keep what you send. The page forwards a request to your Neon project and then forgets it. The work lives on the branch you open.
            </p>
            <div className="mt-8 grid grid-cols-1 gap-x-8 gap-y-8 border-t border-[#C3CED6] pt-6 sm:grid-cols-2 lg:grid-cols-4">
              {DATA_ROWS.map((row) => (
                <div key={row.label}>
                  <h3 className="text-[1.7rem] font-semibold tracking-[-0.03em]">{row.label}</h3>
                  <p className="mt-3 text-[0.98rem] leading-relaxed text-[#243038]">{row.body}</p>
                </div>
              ))}
            </div>
            <p className="mt-10 max-w-[62ch] text-[0.98rem] leading-relaxed text-[#243038]">
              Functions, triggers, and the AI Gateway run in four regions. A project elsewhere can still be edited.
            </p>
            <p className="mt-3 font-mono text-[0.8125rem] leading-relaxed text-[#3A4C58]">
              aws-us-east-1, aws-us-east-2, aws-eu-central-1, aws-ap-southeast-1
            </p>
          </div>
        </section>

        <section id="experiments" aria-labelledby="experiments-title" className="border-t border-[#C3CED6]">
          <div className="mx-auto max-w-[1180px] px-5 py-12 sm:px-8 sm:py-14 lg:px-10">
            <h2
              id="experiments-title"
              className="max-w-[18ch] text-[clamp(2.15rem,4vw,3.35rem)] font-bold leading-[1.02] tracking-[-0.03em]"
            >
              Try the change on a copy of the branch.
            </h2>
            <p className="mt-5 max-w-[46ch] text-[1.05rem] leading-relaxed text-[#243038]">
              Experiment forks the branch open in the studio, so a deploy or a database write does not land on the parent until you promote it.
            </p>
            <ol className="mt-8 border-t border-[#C3CED6]">
              {EXPERIMENT_STEPS.map((step) => (
                <li
                  key={step.title}
                  className="grid grid-cols-1 gap-2 border-b border-[#C3CED6] py-5 sm:grid-cols-[11rem_minmax(0,1fr)] sm:items-baseline sm:gap-8 sm:py-5"
                >
                  <h3 className="text-[1.7rem] font-semibold tracking-[-0.03em]">{step.title}</h3>
                  <p className="max-w-[58ch] text-[1.05rem] leading-relaxed text-[#243038]">{step.body}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section id="nodes" aria-labelledby="nodes-title" className="border-t border-[#C3CED6]">
          <div className="mx-auto max-w-[1180px] px-5 py-12 sm:px-8 sm:py-14 lg:px-10">
            <h2
              id="nodes-title"
              className="max-w-[14ch] text-[clamp(2.15rem,4vw,3.35rem)] font-bold leading-[1.02] tracking-[-0.03em]"
            >
              Ten nodes. That is the canvas.
            </h2>
            <p className="mt-5 max-w-[42ch] text-[1.05rem] leading-relaxed text-[#243038]">
              Triggers start a run. Actions do the work. Logic decides what leaves the function.
            </p>
            <div className="mt-8 lg:grid lg:grid-cols-[minmax(0,1.05fr)_minmax(18rem,0.85fr)] lg:items-start lg:gap-x-10">
              <div
                id="node-plate"
                role="region"
                aria-label={activeNode.title}
                className="mb-8 bg-[#101418] px-4 py-4 text-[#E8EEF2] sm:px-5 lg:sticky lg:top-24 lg:col-start-2 lg:row-start-1 lg:mb-0"
              >
                <p className="text-[1.35rem] font-semibold tracking-[-0.03em]">{activeNode.shortTitle}</p>
                <p className="mt-2 text-[1.02rem] leading-relaxed text-[#C5D2DA]">{activeNode.description}</p>
                <pre className="mt-4 overflow-x-auto font-mono text-[0.8125rem] leading-relaxed whitespace-pre-wrap text-[#E8EEF2]">
                  {NODE_DETAILS[activeNode.type]}
                </pre>
              </div>
              <div className="lg:col-start-1">
                <div role="group" aria-label="Workflow nodes" className="border-t border-[#C3CED6]">
                  {NODE_CATALOG.map((node) => {
                    const open = openNode === node.type;
                    return (
                      <button
                        key={node.type}
                        type="button"
                        aria-pressed={open}
                        aria-controls="node-plate"
                        onClick={() => setOpenNode(node.type)}
                        className="flex w-full cursor-pointer items-baseline justify-between gap-4 border-b border-[#C3CED6] py-3.5 text-left"
                      >
                        <span className="flex items-center gap-3">
                          <span
                            aria-hidden
                            className={`size-[10px] shrink-0 ${open ? "bg-[#C2410C]" : "bg-transparent"}`}
                          />
                          <span
                            className={`text-[1.35rem] tracking-[-0.03em] sm:text-[1.45rem] ${
                              open ? "font-semibold text-[#101418]" : "font-medium text-[#243038]"
                            }`}
                          >
                            {node.shortTitle}
                          </span>
                        </span>
                        <span className="shrink-0 text-[0.9375rem] text-[#4A5C68]">{node.category}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        </section>

        <section id="studio" aria-labelledby="studio-title" className="landing-ink bg-[#101418] text-[#E8EEF2]">
          <div className="mx-auto grid max-w-[1180px] grid-cols-1 gap-8 px-5 py-12 sm:px-8 sm:py-14 lg:grid-cols-[minmax(0,0.82fr)_minmax(0,1.08fr)] lg:items-start lg:gap-12 lg:px-10">
            <div className="lg:sticky lg:top-28 lg:self-start">
              <h2
                id="studio-title"
                className="text-[clamp(2.15rem,4vw,3.25rem)] font-bold leading-[1.02] tracking-[-0.03em]"
              >
                Open the studio with a project-scoped key.
              </h2>
              <p className="mt-5 max-w-[38ch] text-[1.05rem] leading-relaxed text-[#C5D2DA]">
                In the Neon console, open your organization, then Settings, API keys, and create a key scoped to one project. A personal key can reach every project on the account.
              </p>
              <button type="button" onClick={onOpenDemo} className="landing-btn-ghost-ink mt-6">
                Open demo
              </button>
              <p className="mt-3 max-w-[36ch] text-[0.9375rem] leading-relaxed text-[#8FA3AE]">
                Drag the sample graph first. Connecting, editing, testing, and deploy wait for a key.
              </p>
              <p className="mt-6 text-[0.9375rem] leading-relaxed text-[#8FA3AE]">
                <a
                  href="https://console.neon.tech/"
                  target="_blank"
                  rel="noreferrer"
                  className="landing-link-ink"
                >
                  Open the Neon console
                </a>{" "}
                to create the key, or use the CLI.
              </p>
              <p className="mt-2 font-mono text-[0.8125rem] leading-relaxed break-words text-[#C5D2DA]">
                neon api-keys create --name noderunner --project-id &lt;project-id&gt;
              </p>
            </div>
            <ConnectScreen initialApiKey={initialApiKey} onConnected={onConnected} />
          </div>
          <footer className="border-t border-[#2A3842]">
            <div className="mx-auto flex max-w-[1180px] flex-col gap-4 px-5 py-8 sm:flex-row sm:items-end sm:justify-between sm:px-8 lg:px-10">
              <div>
                <p className="text-[1.2rem] font-semibold tracking-[-0.03em]">Node Runner</p>
                <p className="mt-1 max-w-[36ch] text-[0.9375rem] leading-relaxed text-[#8FA3AE]">
                  Visual workflows for the Neon project you already have.
                </p>
              </div>
              <a
                href="https://console.neon.tech/"
                target="_blank"
                rel="noreferrer"
                className="landing-link-ink text-[0.9375rem]"
              >
                Open the Neon console
              </a>
            </div>
          </footer>
        </section>
      </main>
    </div>
  );
}
