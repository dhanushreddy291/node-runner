"use client";

import React from "react";
import { Handle, Position, type NodeProps } from "@xyflow/react";
import {
  CheckCircle2,
  Clock,
  Code2,
  Database,
  Braces,
  GitFork,
  Globe,
  KeyRound,
  Plug,
  Search,
  SkipForward,
  Sparkles,
  Webhook,
  XCircle,
} from "lucide-react";
import {
  DEFAULT_AI_MODEL,
  type NodeExecutionResult,
  type WorkflowNodeType,
} from "@/lib/workflow-types";
import { CRON_PRESETS, NODE_META_MAP } from "./types";

export interface CanvasNodeData extends Record<string, unknown> {
  nodeType: WorkflowNodeType;
  label: string;
  config: Record<string, unknown>;
  lastRun?: NodeExecutionResult;
  missingSecretKeys?: string[];
}

export function NodeIcon({
  type,
  className = "h-4 w-4",
}: {
  type: WorkflowNodeType;
  className?: string;
}) {
  switch (type) {
    case "webhook_trigger":
      return <Webhook className={className} />;
    case "schedule_trigger":
      return <Clock className={className} />;
    case "postgres_query":
      return <Database className={className} />;
    case "ai_generate":
      return <Sparkles className={className} />;
    case "http_request":
      return <Globe className={className} />;
    case "web_search":
      return <Search className={className} />;
    case "mcp_tool":
      return <Plug className={className} />;
    case "custom_function":
      return <Braces className={className} />;
    case "condition":
      return <GitFork className={className} />;
    case "transform":
      return <Code2 className={className} />;
  }
}

function summarizeConfig(
  type: WorkflowNodeType,
  config: Record<string, unknown>,
): string {
  switch (type) {
    case "webhook_trigger":
      return `${String(config.method || "POST")} ${String(config.path || "/run")}`;
    case "schedule_trigger": {
      const cron = String(config.cron || "0 9 * * *");
      const known = CRON_PRESETS.find((preset) => preset.cron === cron);
      return known ? known.detail : `${cron} UTC`;
    }
    case "postgres_query":
      return String(config.sql || "SELECT NOW();")
        .replace(/\s+/g, " ")
        .slice(0, 52);
    case "ai_generate":
      return `${String(config.model || DEFAULT_AI_MODEL)}${config.jsonMode ? " · JSON" : ""}`;
    case "http_request": {
      const url = String(config.url || "").replace(/^https?:\/\//, "");
      return `${String(config.method || "GET")} ${url || "Set URL..."}`.slice(0, 44);
    }
    case "web_search":
      return String(config.query || "Search the web").replace(/\s+/g, " ").slice(0, 46);
    case "mcp_tool":
      return `${String(config.toolName || "tool")} · ${String(config.serverUrl || "")
        .replace(/^https?:\/\//, "")
        .slice(0, 28)}`;
    case "custom_function":
      return String(config.description || "Compiled function").replace(/\s+/g, " ").slice(0, 46);
    case "condition":
      return `${String(config.left || "value")} ${String(config.operator || "=").replace(/_/g, " ")} ${String(config.right || "")}`.slice(
        0,
        46,
      );
    case "transform":
      return "Format JSON response";
  }
}

export function WorkflowNodeCard({ data, selected }: NodeProps) {
  const typed = data as CanvasNodeData;
  const meta = NODE_META_MAP[typed.nodeType] || NODE_META_MAP.transform;
  const isTrigger =
    typed.nodeType === "webhook_trigger" || typed.nodeType === "schedule_trigger";
  const isCondition = typed.nodeType === "condition";
  const run = typed.lastRun;

  let containerBorder = selected
    ? "border-[#C2410C]"
    : "border-[#C3CED6] hover:border-[#101418]";

  if (run?.status === "error") {
    containerBorder = "border-[#C2410C]";
  } else if (run?.status === "success" && !selected) {
    containerBorder = "border-[#101418]";
  }

  const skipped = run?.status === "skipped";

  return (
    <div
      className={`group relative w-[280px] border bg-[#F7F9FB] ${containerBorder} ${
        skipped ? "border-dashed opacity-50" : ""
      }`}
    >
      <div
        className="absolute top-0 bottom-0 left-0 w-[3px]"
        style={{ background: selected || run?.status === "error" ? "#C2410C" : "#101418" }}
      />

      {!isTrigger && <Handle type="target" position={Position.Left} id="in" />}

      <div className="flex items-center gap-2.5 px-3.5 pt-3 pb-2.5">
        <div className="flex h-8 w-8 shrink-0 items-center justify-center bg-[#101418] text-[#F7F9FB]">
          <NodeIcon type={typed.nodeType} className="h-4 w-4" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold leading-tight text-[#101418]">
            {typed.label}
          </p>
          <p className="mt-0.5 truncate text-xs text-[#4A5C68]">{meta.shortTitle}</p>
        </div>

        {run && (
          <div className="shrink-0">
            {run.status === "success" ? (
              <CheckCircle2 className="h-4 w-4 text-[#101418]" />
            ) : run.status === "error" ? (
              <XCircle className="h-4 w-4 text-[#C2410C]" />
            ) : (
              <SkipForward className="h-3.5 w-3.5 text-[#4A5C68]" />
            )}
          </div>
        )}
      </div>

      <div className="space-y-2 px-3.5 pb-3">
        <div className="truncate border border-[#C3CED6] bg-[#E7EEF2] px-2.5 py-1.5 font-mono text-xs text-[#243038]">
          {summarizeConfig(typed.nodeType, typed.config || {})}
        </div>

        {typed.missingSecretKeys && typed.missingSecretKeys.length > 0 && (
          <div className="flex items-center gap-1.5 border border-[#C2410C] bg-[#F6D2C8] px-2.5 py-1 text-xs text-[#7A3412]">
            <KeyRound className="h-3 w-3 shrink-0" />
            <span className="truncate font-medium">
              {typed.missingSecretKeys.length === 1
                ? `Needs ${typed.missingSecretKeys[0]}`
                : `${typed.missingSecretKeys.length} keys needed`}
            </span>
          </div>
        )}

        {run && run.status !== "skipped" && (
          <div className="flex items-center justify-between pt-0.5 text-xs">
            <span
              className={
                run.status === "success"
                  ? "font-medium text-[#101418]"
                  : "font-medium text-[#C2410C]"
              }
            >
              {run.status === "success" ? "Passed" : "Failed"}
            </span>
            <span className="font-mono text-[#4A5C68]">{run.durationMs}ms</span>
          </div>
        )}
      </div>

      {isCondition ? (
        <>
          <Handle
            type="source"
            position={Position.Right}
            id="true"
            style={{ top: "38%" }}
          />
          <span className="pointer-events-none absolute top-[31%] right-3.5 text-xs font-medium text-[#101418] select-none">
            True
          </span>
          <Handle
            type="source"
            position={Position.Right}
            id="false"
            style={{ top: "72%" }}
          />
          <span className="pointer-events-none absolute top-[65%] right-3.5 text-xs font-medium text-[#C2410C] select-none">
            False
          </span>
        </>
      ) : (
        <Handle type="source" position={Position.Right} id="out" />
      )}
    </div>
  );
}
