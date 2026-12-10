"use client";

import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Code2,
  Copy,
  CopyPlus,
  History,
  KeyRound,
  Loader2,
  PanelRightClose,
  Play,
  RefreshCw,
  Rocket,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
  XCircle,
} from "lucide-react";
import {
  DEFAULT_AI_MODEL,
  DEFAULT_SEARCH_MODEL,
  extractNodeSecretKeys,
  normalizeSecretKey,
  type ExecutionRecord,
  type NodeExecutionResult,
  type WorkflowDefinition,
  type WorkflowNode,
  type WorkflowNodeType,
  type WorkflowRecord,
  type WorkflowSecretSpec,
  type WorkflowVersionRecord,
} from "@/lib/workflow-types";
import type { NeonFunction } from "@/lib/neon-api";
import { generateFunctionPreviewCode } from "@/lib/function-packager";
import type { SecretsModalReason } from "./SecretsPromptModal";
import { NodeIcon } from "./WorkflowNodeCard";
import { StructuredOutput } from "./StructuredOutput";
import { CRON_PRESETS, NODE_META_MAP, type NeonSession } from "./types";

export type InspectorTab = "config" | "test" | "deploy" | "history";

interface RightInspectorProps {
  session: NeonSession;
  activeTab: InspectorTab;
  onChangeTab: (tab: InspectorTab) => void;
  workflow: WorkflowRecord | null;
  workflowName: string;
  workflowDescription: string;
  onChangeWorkflowName: (name: string) => void;
  onChangeWorkflowDescription: (desc: string) => void;
  definition: WorkflowDefinition;
  selectedNode: WorkflowNode | null;
  onUpdateNode: (nodeId: string, patch: Partial<WorkflowNode>) => void;
  onDeleteNode: (nodeId: string) => void;
  onDuplicateNode: (nodeId: string) => void;
  onSelectNode: (nodeId: string) => void;
  // Test runner
  sampleInputText: string;
  onChangeSampleInputText: (text: string) => void;
  testing: boolean;
  creatingFlow?: boolean;
  lastTestResult: {
    status: "success" | "error";
    nodeResults: NodeExecutionResult[];
    finalOutput: unknown;
    error: string | null;
    durationMs: number;
  } | null;
  onRunTest: (mode: "test" | "schedule") => Promise<void>;
  // Deploy
  deploying: boolean;
  deployError: string | null;
  deployTriggerWarning: string | null;
  liveFunction: NeonFunction | null;
  lastWebhookSecret: string | null;
  onDeploy: () => Promise<void>;
  onRefreshDeployStatus: () => Promise<void>;
  experimentParentName?: string | null;
  onPromote?: () => void;
  promoteBusy?: boolean;
  // Versions & History
  versions: WorkflowVersionRecord[];
  loadingVersions: boolean;
  onRefreshVersions: () => Promise<void>;
  onRestoreVersion: (version: number) => Promise<void>;
  executions: ExecutionRecord[];
  loadingExecutions: boolean;
  onRefreshExecutions: () => Promise<void>;
  // Workflow Secrets / API Keys
  workflowSecrets: WorkflowSecretSpec[];
  secretValues: Record<string, string>;
  deployedEnvKeys: string[];
  onOpenSecretsModal: (reason?: SecretsModalReason) => void;
  onCollapse?: () => void;
  editorModel: string;
  /** Show the same details without writing. Demo uses this. */
  readOnly?: boolean;
}

function CopyButton({
  text,
  label = "Copy",
  compact = false,
}: {
  text: string;
  label?: string;
  compact?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={() => {
        navigator.clipboard.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
      className={`inline-flex items-center gap-1 rounded-none bg-[#E7EEF2] hover:bg-[#DDE6EC] text-[#243038] hover:text-[#101418] border border-[#C3CED6] transition-colors cursor-pointer ${
        compact ? "text-xs px-1.5 py-0.5 font-mono" : "text-xs px-2 py-1"
      }`}
    >
      {copied ? (
        <>
          <Check className="h-3 w-3 text-[#C2410C]" />
          <span>Copied</span>
        </>
      ) : (
        <>
          <Copy className="h-3 w-3 text-[#4A5C68]" />
          <span>{label}</span>
        </>
      )}
    </button>
  );
}

function ToggleSwitch({
  checked,
  onChange,
  label,
  hint,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  hint?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="w-full flex items-center justify-between gap-3 py-2 px-3 rounded-none bg-[#E7EEF2] hover:bg-[#DDE6EC] border border-[#C3CED6] transition-colors cursor-pointer text-left"
    >
      <div className="min-w-0">
        <p className="text-xs font-medium text-[#243038]">{label}</p>
        {hint && <p className="text-xs text-[#4A5C68] mt-0.5">{hint}</p>}
      </div>
      <div
        className={`relative w-9 h-5 rounded-none transition-colors shrink-0 ${
          checked ? "bg-[#C2410C]" : "bg-zinc-700"
        }`}
      >
        <span
          className={`absolute top-0.5 left-0.5 h-4 w-4 rounded-none bg-white shadow transition-transform ${
            checked ? "translate-x-4" : "translate-x-0"
          }`}
        />
      </div>
    </button>
  );
}

const CONDITION_OPERATORS = [
  { value: "equals", label: "Equals (=)" },
  { value: "not_equals", label: "Does not equal (≠)" },
  { value: "contains", label: "Contains" },
  { value: "not_contains", label: "Does not contain" },
  { value: "gt", label: "Greater than (>)" },
  { value: "gte", label: "Greater or equal (≥)" },
  { value: "lt", label: "Less than (<)" },
  { value: "lte", label: "Less or equal (≤)" },
  { value: "exists", label: "Exists" },
  { value: "is_truthy", label: "Is truthy" },
];

const INPUT_CLASS =
  "w-full min-w-0 max-w-full bg-[#F7F9FB] border border-[#C3CED6] hover:border-[#101418] focus:border-[#C2410C] focus:ring-2 focus:ring-[#C2410C]/20 focus:outline-none rounded-none px-3 py-2.5 text-sm text-[#101418] placeholder:text-[#8FA3AE] transition-all [overflow-wrap:anywhere]";

const TOOL_NODE_TYPES = new Set<WorkflowNodeType>([
  "web_search",
  "mcp_tool",
  "custom_function",
  "http_request",
  "postgres_query",
]);

function ModelPicker({
  value,
  models,
  onChange,
}: {
  value: string;
  models: Array<{ id: string }>;
  onChange: (value: string) => void;
}) {
  if (models.length === 0) {
    return (
      <input
        type="text"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className={`${INPUT_CLASS} font-mono`}
      />
    );
  }
  const hasCurrent = models.some((model) => model.id === value);
  return (
    <select
      value={value}
      onChange={(event) => onChange(event.target.value)}
      className={`${INPUT_CLASS} font-mono`}
    >
      {!hasCurrent && <option value={value}>{value}</option>}
      {models.map((model) => (
        <option key={model.id} value={model.id}>
          {model.id}
        </option>
      ))}
    </select>
  );
}

function fillSecretTemplates(template: string, secretValues: Record<string, string>): string {
  return template.replace(/\{\{\s*(?:secrets|env)\.([A-Za-z0-9_.-]+)\s*\}\}/g, (full, key: string) => {
    const normalized = normalizeSecretKey(key);
    const value = secretValues[key] || secretValues[normalized];
    return value?.trim() ? value : full;
  });
}

function lockPreviewControls(root: HTMLElement) {
  root.querySelectorAll("input, textarea, select, button").forEach((node) => {
    if (node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement) {
      const type = node.type;
      if (type === "checkbox" || type === "range" || type === "radio" || type === "number") {
        node.disabled = true;
      } else {
        node.readOnly = true;
      }
      return;
    }
    if (node instanceof HTMLSelectElement || node instanceof HTMLButtonElement) {
      node.disabled = true;
    }
  });
}

function LockedFields({
  locked,
  className,
  children,
}: {
  locked: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (locked && ref.current) lockPreviewControls(ref.current);
  });
  return (
    <div
      ref={ref}
      className={className}
      onBeforeInputCapture={(event) => {
        if (locked) event.preventDefault();
      }}
      onChangeCapture={(event) => {
        if (!locked) return;
        event.preventDefault();
        event.stopPropagation();
      }}
      onClickCapture={(event) => {
        if (!locked) return;
        const target = event.target;
        if (!(target instanceof Element)) return;
        const control = target.closest("button, select, input");
        if (!control) return;
        if (control instanceof HTMLInputElement || control instanceof HTMLTextAreaElement) {
          const type = control instanceof HTMLInputElement ? control.type : "text";
          if (type === "text" || type === "search" || type === "url" || type === "") return;
        }
        if (control instanceof HTMLTextAreaElement) return;
        event.preventDefault();
        event.stopPropagation();
      }}
    >
      {children}
    </div>
  );
}

function formatWhen(iso: string): string {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return iso;
  const delta = Date.now() - then;
  const min = Math.round(delta / 60000);
  if (min < 1) return "Just now";
  if (min < 60) return `${min}m ago`;
  const hr = Math.round(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const day = Math.round(hr / 24);
  if (day < 7) return `${day}d ago`;
  return new Date(iso).toLocaleString();
}

export function RightInspector({
  session,
  activeTab,
  onChangeTab,
  workflow,
  workflowName,
  workflowDescription,
  onChangeWorkflowName,
  onChangeWorkflowDescription,
  definition,
  selectedNode,
  onUpdateNode,
  onDeleteNode,
  onDuplicateNode,
  onSelectNode,
  sampleInputText,
  onChangeSampleInputText,
  testing,
  creatingFlow = false,
  lastTestResult,
  onRunTest,
  deploying,
  deployError,
  deployTriggerWarning,
  liveFunction,
  lastWebhookSecret,
  onDeploy,
  onRefreshDeployStatus,
  experimentParentName = null,
  onPromote,
  promoteBusy = false,
  versions,
  loadingVersions,
  onRefreshVersions,
  onRestoreVersion,
  executions,
  loadingExecutions,
  onRefreshExecutions,
  workflowSecrets,
  secretValues,
  deployedEnvKeys,
  onOpenSecretsModal,
  onCollapse,
  editorModel,
  readOnly = false,
}: RightInspectorProps) {
  const [testMode, setTestMode] = useState<"test" | "schedule">("test");
  const [historySubTab, setHistorySubTab] = useState<"runs" | "versions">("runs");
  const [showCodePreview, setShowCodePreview] = useState(true);
  const [expandedExecId, setExpandedExecId] = useState<string | null>(null);
  const [copiedVar, setCopiedVar] = useState<string | null>(null);

  // Local draft for HTTP headers JSON so users can edit freely without getting blocked
  const [headersDraft, setHeadersDraft] = useState<string>("{}");
  const [headersInvalid, setHeadersInvalid] = useState(false);
  const [stepsDraft, setStepsDraft] = useState("[]");
  const [stepsInvalid, setStepsInvalid] = useState(false);
  const [compiling, setCompiling] = useState(false);
  const [compileError, setCompileError] = useState<string | null>(null);
  const [listingTools, setListingTools] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [listedTools, setListedTools] = useState<
    Array<{ name: string; description: string; inputSchema: Record<string, unknown> }>
  >([]);

  useEffect(() => {
    if (selectedNode?.type === "http_request") {
      setHeadersDraft(JSON.stringify(selectedNode.config.headers || {}, null, 2));
      setHeadersInvalid(false);
    }
    if (selectedNode?.type === "custom_function") {
      setStepsDraft(JSON.stringify(selectedNode.config.steps ?? [], null, 2));
      setStepsInvalid(false);
      setCompileError(null);
    }
    if (selectedNode?.type === "mcp_tool") {
      setListedTools([]);
      setListError(null);
    }
  }, [selectedNode?.id, selectedNode?.type]);

  const sampleJsonValid = useMemo(() => {
    if (!sampleInputText.trim()) return true;
    try {
      JSON.parse(sampleInputText);
      return true;
    } catch {
      return false;
    }
  }, [sampleInputText]);

  const enabledModels = session.aiGateway?.enabledModels ?? [];

  function commitNode(patch: Partial<WorkflowNode>) {
    if (readOnly || !selectedNode) return;
    onUpdateNode(selectedNode.id, patch);
  }

  function updateConfig(key: string, value: unknown) {
    if (!selectedNode) return;
    commitNode({
      config: { ...selectedNode.config, [key]: value },
    });
  }

  function replaceConfig(patch: Record<string, unknown>) {
    if (!selectedNode) return;
    commitNode({
      config: { ...selectedNode.config, ...patch },
    });
  }

  const gatewayHeaders = (): Record<string, string> | null => {
    if (!session.aiGateway?.baseUrl || !session.aiGateway.token) return null;
    return {
      "Content-Type": "application/json",
      "x-neon-ai-base-url": session.aiGateway.baseUrl,
      "x-neon-ai-token": session.aiGateway.token,
    };
  };

  async function compileFunction() {
    if (readOnly || !selectedNode) return;
    const headers = gatewayHeaders();
    if (!headers) {
      setCompileError("AI Gateway is not available on this branch.");
      return;
    }
    const source = String(selectedNode.config.source || "").trim();
    if (!source) {
      setCompileError("Describe the function, or paste pseudocode, before compiling.");
      return;
    }
    setCompiling(true);
    setCompileError(null);
    try {
      const res = await fetch("/api/ai/compile-step", {
        method: "POST",
        headers,
        body: JSON.stringify({
          source,
          model: editorModel || enabledModels[0]?.id || DEFAULT_AI_MODEL,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Compile failed");
      replaceConfig({
        description: data.description,
        inputSchema: data.inputSchema,
        steps: data.steps,
      });
      setStepsDraft(JSON.stringify(data.steps, null, 2));
      setStepsInvalid(false);
    } catch (err) {
      setCompileError(err instanceof Error ? err.message : "Compile failed");
    } finally {
      setCompiling(false);
    }
  }

  async function listMcpToolsForNode() {
    if (readOnly || !selectedNode) return;
    const serverUrl = String(selectedNode.config.serverUrl || "").trim();
    if (!serverUrl) {
      setListError("Enter the MCP server URL first.");
      return;
    }
    const authTemplate = String(selectedNode.config.authHeader || "");
    const authHeader = fillSecretTemplates(authTemplate, secretValues).trim();
    if (authHeader.includes("{{")) {
      setListError("Add the workflow key used in the auth header before listing tools.");
      return;
    }
    setListingTools(true);
    setListError(null);
    try {
      const res = await fetch("/api/mcp/tools", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ serverUrl, authHeader }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not list tools");
      const tools = Array.isArray(data.tools) ? data.tools : [];
      setListedTools(tools);
      if (tools.length === 0) setListError("This server did not publish any tools.");
    } catch (err) {
      setListedTools([]);
      setListError(err instanceof Error ? err.message : "Could not list tools");
    } finally {
      setListingTools(false);
    }
  }

  function copyVariable(expr: string) {
    navigator.clipboard.writeText(expr);
    setCopiedVar(expr);
    setTimeout(() => setCopiedVar((cur) => (cur === expr ? null : cur)), 1300);
  }

  // Build context-aware variable chips from the current workflow's other nodes
  const variableChips = useMemo(() => {
    const chips: Array<{ label: string; expr: string }> = [
      { label: "trigger.body", expr: "{{trigger.body}}" },
      { label: "prev", expr: "{{prev}}" },
    ];
    for (const n of definition.nodes) {
      if (selectedNode && n.id === selectedNode.id) continue;
      if (n.type === "postgres_query") {
        chips.push({ label: `${n.id}.rows`, expr: `{{nodes.${n.id}.rows}}` });
      } else if (n.type === "ai_generate") {
        chips.push({
          label: n.config.jsonMode ? `${n.id}.parsed` : `${n.id}.text`,
          expr: n.config.jsonMode
            ? `{{nodes.${n.id}.parsed}}`
            : `{{nodes.${n.id}.text}}`,
        });
      } else if (n.type === "http_request") {
        chips.push({ label: `${n.id}.data`, expr: `{{nodes.${n.id}.data}}` });
      } else if (n.type === "web_search") {
        chips.push({ label: `${n.id}.text`, expr: `{{nodes.${n.id}.text}}` });
        chips.push({ label: `${n.id}.sources`, expr: `{{nodes.${n.id}.sources}}` });
      } else if (n.type === "mcp_tool") {
        chips.push({ label: `${n.id}.text`, expr: `{{nodes.${n.id}.text}}` });
      } else if (n.type === "custom_function") {
        chips.push({ label: `${n.id}.result`, expr: `{{nodes.${n.id}.result}}` });
      }
    }
    for (const s of workflowSecrets) {
      chips.push({ label: `secrets.${s.key}`, expr: `{{secrets.${s.key}}}` });
    }
    return chips;
  }, [definition.nodes, selectedNode, workflowSecrets]);

  const webhookNode = definition.nodes.find((n) => n.type === "webhook_trigger");
  const webhookPath = String(webhookNode?.config?.path || "/run");
  const baseInvokeUrl = (
    liveFunction?.invocation_url ||
    workflow?.invocation_url ||
    ""
  ).replace(/\/+$/, "");

  const deployStatus =
    liveFunction?.current_deployment?.status ||
    (workflow?.status === "deployed" ? "completed" : null);

  const isLive = deployStatus === "completed" && Boolean(baseInvokeUrl);

  const previewCode = useMemo(
    () =>
      generateFunctionPreviewCode({
        workflowId: workflow?.id,
        workflowName: workflowName || workflow?.name || "Untitled",
        slug: workflow?.slug || "wf",
        version: workflow?.version ?? 1,
        definition,
      }),
    [definition, workflow?.id, workflow?.name, workflow?.slug, workflow?.version, workflowName],
  );

  const selectedNodeSecretKeys = selectedNode ? extractNodeSecretKeys(selectedNode) : [];
  const selectedNodeMissingKeys = selectedNodeSecretKeys.filter(
    (k) => !secretValues[k]?.trim(),
  );
  const missingLocalSecrets = workflowSecrets.filter(
    (s) => s.required && !secretValues[s.key]?.trim(),
  );

  const operatorNeedsRight =
    selectedNode?.type === "condition" &&
    selectedNode.config.operator !== "exists" &&
    selectedNode.config.operator !== "is_truthy";

  return (
    <aside className="w-[360px] xl:w-[400px] shrink-0 min-w-0 min-h-0 overflow-x-hidden bg-[#F7F9FB] border-l border-[#C3CED6] flex flex-col h-full">
      {/* Clean 4-Tab Bar */}
      <div className="px-2.5 py-2 border-b border-[#C3CED6] flex items-center gap-1.5 select-none">
        <div className="flex-1 grid grid-cols-4 bg-[#E7EEF2] p-0.5 rounded-none border border-[#C3CED6]">
          {[
            { id: "config" as const, label: readOnly ? "Details" : "Edit", icon: SlidersHorizontal },
            { id: "test" as const, label: "Test", icon: Play },
            { id: "deploy" as const, label: "Deploy", icon: Rocket, dot: isLive },
            { id: "history" as const, label: "History", icon: History },
          ].map((t) => {
            const Icon = t.icon;
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => onChangeTab(t.id)}
                className={`relative flex items-center justify-center gap-1.5 py-1.5 rounded-[9px] text-xs font-medium transition-all cursor-pointer ${
                  active
                    ? "bg-[#E7EEF2] text-[#101418] shadow-sm"
                    : "text-[#4A5C68] hover:text-[#243038]"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{t.label}</span>
                {t.dot && (
                  <span className="h-1.5 w-1.5 rounded-none bg-emerald-400" />
                )}
              </button>
            );
          })}
        </div>

        {onCollapse && (
          <button
            type="button"
            onClick={onCollapse}
            title="Collapse inspector"
            className="p-1.5 rounded-none text-[#4A5C68] hover:text-[#243038] hover:bg-[#DDE6EC] transition-colors cursor-pointer shrink-0"
          >
            <PanelRightClose className="h-4 w-4" />
          </button>
        )}
      </div>

      {/* PANEL BODY */}
      <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-5">
        {/* ================= EDIT / INSPECT TAB ================= */}
        {activeTab === "config" && (
          <>
            {!selectedNode ? (
              <div className="space-y-5">
                <div className="space-y-1">
                  <h3 className="text-sm font-semibold text-[#101418]">
                    Workflow Settings
                  </h3>
                  <p className="text-xs text-[#4A5C68]">
                    {readOnly
                      ? "Click any node on the canvas to read its settings."
                      : "Click any node on the canvas to configure it, or edit workflow details below."}
                  </p>
                </div>

                <LockedFields locked={readOnly} className="space-y-3">
                  <div>
                    <label className="block text-xs font-medium text-[#4A5C68] mb-1.5">
                      Workflow name
                    </label>
                    <input
                      type="text"
                      value={workflowName}
                      onChange={(e) => onChangeWorkflowName(e.target.value)}
                      className={INPUT_CLASS}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#4A5C68] mb-1.5">
                      Description
                    </label>
                    <textarea
                      rows={3}
                      value={workflowDescription}
                      onChange={(e) => onChangeWorkflowDescription(e.target.value)}
                      placeholder="What does this workflow do?"
                      className={`${INPUT_CLASS} resize-none`}
                    />
                  </div>
                </LockedFields>

                {definition.nodes.length > 0 && (
                  <div className="space-y-2">
                    <p className="text-xs font-medium text-[#4A5C68]">On the canvas</p>
                    <div className="flex flex-wrap gap-1.5">
                      {definition.nodes.map((node) => (
                        <button
                          key={node.id}
                          type="button"
                          onClick={() => onSelectNode(node.id)}
                          title={readOnly ? `Read ${node.label}` : `Edit ${node.label}`}
                          className="inline-flex items-center gap-1.5 max-w-full rounded-none border border-[#C3CED6] bg-[#E7EEF2] hover:bg-[#DDE6EC] hover:border-[#101418] px-2 py-1 text-xs text-[#243038] cursor-pointer transition-colors"
                        >
                          <NodeIcon type={node.type} className="h-3 w-3 shrink-0" />
                          <span className="truncate">{node.label}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {!readOnly && (
                <div className="p-3.5 rounded-none bg-[#E7EEF2] border border-[#C3CED6] space-y-2">
                  <p className="text-xs font-medium text-[#243038]">Quick shortcuts</p>
                  <div className="space-y-1.5 text-xs text-[#4A5C68]">
                    <div className="flex items-center justify-between">
                      <span>Undo</span>
                      <kbd className="font-mono px-1.5 py-0.5 rounded bg-[#E7EEF2] text-[#243038]">
                        ⌘ Z
                      </kbd>
                    </div>
                    <div className="flex items-center justify-between">
                      <span>Redo</span>
                      <kbd className="font-mono px-1.5 py-0.5 rounded bg-[#E7EEF2] text-[#243038]">
                        ⌘ ⇧ Z
                      </kbd>
                    </div>
                    <div className="flex items-center justify-between">
                      <span>Duplicate step</span>
                      <kbd className="font-mono px-1.5 py-0.5 rounded bg-[#E7EEF2] text-[#243038]">
                        ⌘ D
                      </kbd>
                    </div>
                    <div className="flex items-center justify-between">
                      <span>Save version</span>
                      <kbd className="font-mono px-1.5 py-0.5 rounded bg-[#E7EEF2] text-[#243038]">
                        ⌘ S
                      </kbd>
                    </div>
                    <div className="flex items-center justify-between">
                      <span>Delete selected node/edge</span>
                      <kbd className="font-mono px-1.5 py-0.5 rounded bg-[#E7EEF2] text-[#243038]">
                        ⌫
                      </kbd>
                    </div>
                  </div>
                </div>
                )}
              </div>
            ) : (
              <div className="space-y-4">
                {/* Node Header */}
                <div className="flex items-center justify-between gap-2 pb-3.5 border-b border-[#C3CED6]">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div
                      className={`h-8 w-8 rounded-none flex items-center justify-center shrink-0 ${
                        NODE_META_MAP[selectedNode.type].iconBgClass
                      }`}
                    >
                      <NodeIcon type={selectedNode.type} className="h-4 w-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-[#101418] truncate">
                        {NODE_META_MAP[selectedNode.type].title}
                      </p>
                      <button
                        type="button"
                        onClick={() => copyVariable(`{{nodes.${selectedNode.id}}}`)}
                        title="Click to copy node reference"
                        className="text-xs font-mono text-[#4A5C68] hover:text-[#C2410C] transition-colors cursor-pointer"
                      >
                        {copiedVar === `{{nodes.${selectedNode.id}}}`
                          ? "Copied reference!"
                          : selectedNode.id}
                      </button>
                    </div>
                  </div>
                  {!readOnly && (
                  <div className="flex items-center shrink-0">
                    <button
                      type="button"
                      onClick={() => onDuplicateNode(selectedNode.id)}
                      className="p-2 rounded-none text-[#4A5C68] hover:text-[#101418] hover:bg-[#DDE6EC] transition-colors cursor-pointer"
                      title="Duplicate step (⌘D)"
                    >
                      <CopyPlus className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteNode(selectedNode.id)}
                      className="p-2 rounded-none text-[#4A5C68] hover:text-[#9F1239] hover:bg-rose-500/10 transition-colors cursor-pointer"
                      title="Delete node"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                  )}
                </div>

                {readOnly && (
                  <p className="text-xs leading-relaxed text-[#4A5C68]">
                    Preview only. Connect a Neon key to change this step.
                  </p>
                )}

                <LockedFields locked={readOnly} className="space-y-4">
                {/* Common label */}
                <div>
                  <label className="block text-xs font-medium text-[#4A5C68] mb-1.5">
                    Step name
                  </label>
                  <input
                    type="text"
                    value={selectedNode.label}
                    onChange={(e) => commitNode({ label: e.target.value })}
                    className={INPUT_CLASS}
                  />
                </div>

                {/* Type-specific fields */}
                {selectedNode.type === "webhook_trigger" && (
                  <div className="space-y-3">
                    <div className="grid grid-cols-3 gap-2">
                      <div>
                        <label className="block text-xs font-medium text-[#4A5C68] mb-1.5">
                          Method
                        </label>
                        <select
                          value={String(selectedNode.config.method || "POST")}
                          onChange={(e) => updateConfig("method", e.target.value)}
                          className={`${INPUT_CLASS} font-mono`}
                        >
                          {["POST", "GET", "PUT", "ANY"].map((m) => (
                            <option key={m} value={m}>
                              {m}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="col-span-2">
                        <label className="block text-xs font-medium text-[#4A5C68] mb-1.5">
                          Route path
                        </label>
                        <input
                          type="text"
                          value={String(selectedNode.config.path || "/run")}
                          onChange={(e) => updateConfig("path", e.target.value)}
                          className={`${INPUT_CLASS} font-mono`}
                        />
                      </div>
                    </div>
                    <ToggleSwitch
                      checked={selectedNode.config.requireSecret !== false}
                      onChange={(next) => updateConfig("requireSecret", next)}
                      label="Require webhook secret"
                      hint="Protects your endpoint with an x-webhook-secret header"
                    />
                  </div>
                )}

                {selectedNode.type === "schedule_trigger" && (
                  <div className="space-y-3">
                    <div>
                      <label className="block text-xs font-medium text-[#4A5C68] mb-1.5">
                        UTC Cron schedule
                      </label>
                      <input
                        type="text"
                        value={String(selectedNode.config.cron || "0 9 * * *")}
                        onChange={(e) => updateConfig("cron", e.target.value)}
                        placeholder="0 9 * * *"
                        className={`${INPUT_CLASS} font-mono`}
                      />
                      <div className="flex flex-wrap gap-1.5 mt-2">
                        {CRON_PRESETS.map((p) => {
                          const active = selectedNode.config.cron === p.cron;
                          return (
                            <button
                              key={p.cron}
                              type="button"
                              onClick={() =>
                                commitNode({
                                  config: {
                                    ...selectedNode.config,
                                    cron: p.cron,
                                    description: p.detail,
                                  },
                                })
                              }
                              className={`text-xs px-2.5 py-1 rounded-none border transition-colors cursor-pointer ${
                                active
                                  ? "bg-[#C2410C]/10 border-[#C2410C] text-[#C2410C]"
                                  : "bg-[#E7EEF2] hover:bg-[#DDE6EC] text-[#4A5C68] hover:text-[#243038] border-[#C3CED6]"
                              }`}
                            >
                              {p.label}
                            </button>
                          );
                        })}
                      </div>
                      <p className="text-xs text-[#4A5C68] mt-2">
                        {CRON_PRESETS.find((p) => p.cron === selectedNode.config.cron)
                          ?.detail ?? "5-field cron, interpreted in UTC"}
                      </p>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#4A5C68] mb-1.5">
                        Function path
                      </label>
                      <input
                        type="text"
                        value={String(selectedNode.config.functionPath || "/cron")}
                        onChange={(e) => updateConfig("functionPath", e.target.value)}
                        className={`${INPUT_CLASS} font-mono`}
                      />
                    </div>
                  </div>
                )}

                {selectedNode.type === "postgres_query" && (
                  <div className="space-y-3">
                    <div>
                      <label className="block text-xs font-medium text-[#4A5C68] mb-1.5">
                        SQL query
                      </label>
                      <textarea
                        rows={6}
                        value={String(selectedNode.config.sql || "")}
                        onChange={(e) => updateConfig("sql", e.target.value)}
                        placeholder="SELECT * FROM users WHERE email = $1;"
                        className={`${INPUT_CLASS} font-mono leading-relaxed`}
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#4A5C68] mb-1.5">
                        Parameters ($1, $2 — one per line)
                      </label>
                      <textarea
                        rows={3}
                        value={
                          Array.isArray(selectedNode.config.params)
                            ? (selectedNode.config.params as string[]).join("\n")
                            : ""
                        }
                        onChange={(e) =>
                          updateConfig(
                            "params",
                            e.target.value
                              .split("\n")
                              .map((s) => s.trim())
                              .filter((s) => s.length > 0),
                          )
                        }
                        placeholder="{{trigger.body.email}}"
                        className={`${INPUT_CLASS} font-mono`}
                      />
                    </div>
                  </div>
                )}

                {selectedNode.type === "ai_generate" && (
                  <div className="space-y-3">
                    <div>
                      <label className="block text-xs font-medium text-[#4A5C68] mb-1.5">
                        Model
                      </label>
                      {enabledModels.length > 0 ? (
                        (() => {
                          const currentModel = String(
                            selectedNode.config.model || DEFAULT_AI_MODEL,
                          );
                          const hasCurrent = enabledModels.some(
                            (m) => m.id === currentModel,
                          );
                          return (
                            <select
                              value={currentModel}
                              onChange={(e) => updateConfig("model", e.target.value)}
                              className={`${INPUT_CLASS} font-mono`}
                            >
                              {!hasCurrent && (
                                <option value={currentModel}>{currentModel}</option>
                              )}
                              {enabledModels.map((m) => (
                                <option key={m.id} value={m.id}>
                                  {m.id}
                                </option>
                              ))}
                            </select>
                          );
                        })()
                      ) : (
                        <input
                          type="text"
                          value={String(selectedNode.config.model || DEFAULT_AI_MODEL)}
                          onChange={(e) => updateConfig("model", e.target.value)}
                          className={`${INPUT_CLASS} font-mono`}
                        />
                      )}
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#4A5C68] mb-1.5">
                        System instructions
                      </label>
                      <textarea
                        rows={2}
                        value={String(selectedNode.config.systemPrompt || "")}
                        onChange={(e) => updateConfig("systemPrompt", e.target.value)}
                        className={INPUT_CLASS}
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#4A5C68] mb-1.5">
                        Prompt
                      </label>
                      <textarea
                        rows={5}
                        value={String(selectedNode.config.prompt || "")}
                        onChange={(e) => updateConfig("prompt", e.target.value)}
                        className={`${INPUT_CLASS} font-mono leading-relaxed`}
                      />
                    </div>
                    <ToggleSwitch
                      checked={Boolean(selectedNode.config.jsonMode)}
                      onChange={(next) => updateConfig("jsonMode", next)}
                      label="Structured JSON output"
                      hint="Parses response into .parsed for downstream nodes"
                    />
                    <div className="px-3 py-2.5 rounded-none bg-[#E7EEF2] border border-[#C3CED6] space-y-1.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-[#4A5C68] font-medium">Temperature</span>
                        <span className="font-mono text-[#243038]">
                          {Number(selectedNode.config.temperature ?? 0.3).toFixed(1)}
                        </span>
                      </div>
                      <input
                        type="range"
                        step="0.1"
                        min="0"
                        max="2"
                        value={Number(selectedNode.config.temperature ?? 0.3)}
                        onChange={(e) =>
                          updateConfig("temperature", Number(e.target.value))
                        }
                        className="slider-neon"
                        style={
                          {
                            "--fill": `${(Number(selectedNode.config.temperature ?? 0.3) / 2) * 100}%`,
                          } as React.CSSProperties
                        }
                      />
                    </div>
                    <div className="space-y-2">
                      <label className="block text-xs font-medium text-[#4A5C68]">
                        Tools the model may call
                      </label>
                      <p className="text-xs text-[#4A5C68]">
                        Checked nodes run when the model asks for them. Wire a node into the graph
                        when it should run every time.
                      </p>
                      {definition.nodes.filter(
                        (node) => node.id !== selectedNode.id && TOOL_NODE_TYPES.has(node.type),
                      ).length === 0 ? (
                        <p className="text-xs text-[#4A5C68]">
                          Add a web search, MCP, function, HTTP, or Postgres node to attach it here.
                        </p>
                      ) : (
                        <div className="space-y-1.5">
                          {definition.nodes
                            .filter(
                              (node) =>
                                node.id !== selectedNode.id && TOOL_NODE_TYPES.has(node.type),
                            )
                            .map((node) => {
                              const selectedTools = Array.isArray(selectedNode.config.toolNodeIds)
                                ? (selectedNode.config.toolNodeIds as string[])
                                : [];
                              const checked = selectedTools.includes(node.id);
                              return (
                                <label
                                  key={node.id}
                                  className="flex items-start gap-2 border border-[#C3CED6] bg-[#E7EEF2] px-2.5 py-2 text-xs"
                                >
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() => {
                                      const next = checked
                                        ? selectedTools.filter((id) => id !== node.id)
                                        : [...selectedTools, node.id];
                                      updateConfig("toolNodeIds", next);
                                    }}
                                    className="mt-0.5"
                                  />
                                  <span className="min-w-0">
                                    <span className="block font-medium text-[#243038]">
                                      {node.label}
                                    </span>
                                    <span className="block text-[#4A5C68]">
                                      {NODE_META_MAP[node.type].shortTitle}
                                    </span>
                                  </span>
                                </label>
                              );
                            })}
                        </div>
                      )}
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#4A5C68] mb-1.5">
                        Tool step limit
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={8}
                        value={Number(selectedNode.config.maxToolSteps ?? 4)}
                        onChange={(event) =>
                          updateConfig(
                            "maxToolSteps",
                            Math.min(8, Math.max(1, Number(event.target.value) || 1)),
                          )
                        }
                        className={`${INPUT_CLASS} font-mono`}
                      />
                    </div>
                  </div>
                )}

                {selectedNode.type === "http_request" && (
                  <div className="space-y-3">
                    <div className="grid grid-cols-3 gap-2">
                      <div>
                        <label className="block text-xs font-medium text-[#4A5C68] mb-1.5">
                          Method
                        </label>
                        <select
                          value={String(selectedNode.config.method || "GET")}
                          onChange={(e) => updateConfig("method", e.target.value)}
                          className={`${INPUT_CLASS} font-mono`}
                        >
                          {["GET", "POST", "PUT", "PATCH", "DELETE"].map((m) => (
                            <option key={m} value={m}>
                              {m}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="col-span-2">
                        <label className="block text-xs font-medium text-[#4A5C68] mb-1.5">
                          URL
                        </label>
                        <input
                          type="text"
                          value={String(selectedNode.config.url || "")}
                          onChange={(e) => updateConfig("url", e.target.value)}
                          placeholder="https://api.example.com/..."
                          className={`${INPUT_CLASS} font-mono`}
                        />
                      </div>
                    </div>
                    <div>
                      <div className="flex items-center justify-between mb-1.5">
                        <label className="text-xs font-medium text-[#4A5C68]">
                          Headers (JSON)
                        </label>
                        {headersInvalid && (
                          <span className="text-xs text-[#9F1239]">Invalid JSON</span>
                        )}
                      </div>
                      <textarea
                        rows={3}
                        value={headersDraft}
                        onChange={(e) => {
                          if (readOnly) return;
                          const raw = e.target.value;
                          setHeadersDraft(raw);
                          try {
                            const parsed = raw.trim() ? JSON.parse(raw) : {};
                            if (
                              parsed &&
                              typeof parsed === "object" &&
                              !Array.isArray(parsed)
                            ) {
                              setHeadersInvalid(false);
                              updateConfig("headers", parsed);
                            } else {
                              setHeadersInvalid(true);
                            }
                          } catch {
                            setHeadersInvalid(true);
                          }
                        }}
                        className={`${INPUT_CLASS} font-mono ${
                          headersInvalid ? "border-rose-500/60" : ""
                        }`}
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#4A5C68] mb-1.5">
                        Body
                      </label>
                      <textarea
                        rows={4}
                        value={String(selectedNode.config.body || "")}
                        onChange={(e) => updateConfig("body", e.target.value)}
                        placeholder='{"message": "{{prev}}"}'
                        className={`${INPUT_CLASS} font-mono`}
                      />
                    </div>
                  </div>
                )}

                {selectedNode.type === "web_search" && (
                  <div className="space-y-3">
                    <p className="text-xs text-[#4A5C68]">
                      Gemini searches Google with your AI Gateway credential. Each search is sent
                      with today&apos;s date so the results stay current. The base model below
                      writes the answer from those findings.
                    </p>
                    <div>
                      <label className="block text-xs font-medium text-[#4A5C68] mb-1.5">
                        Query
                      </label>
                      <textarea
                        rows={3}
                        value={String(selectedNode.config.query || "")}
                        onChange={(event) => updateConfig("query", event.target.value)}
                        className={`${INPUT_CLASS} font-mono leading-relaxed`}
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#4A5C68] mb-1.5">
                        Search model
                      </label>
                      <ModelPicker
                        value={String(selectedNode.config.searchModel || DEFAULT_SEARCH_MODEL)}
                        models={Array.from(
                          new Set([
                            DEFAULT_SEARCH_MODEL,
                            ...enabledModels
                              .map((model) => model.id)
                              .filter((id) => id.toLowerCase().includes("gemini")),
                          ]),
                        ).map((id) => ({ id }))}
                        onChange={(value) => updateConfig("searchModel", value)}
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#4A5C68] mb-1.5">
                        Base model
                      </label>
                      <ModelPicker
                        value={String(selectedNode.config.model || DEFAULT_AI_MODEL)}
                        models={enabledModels}
                        onChange={(value) => updateConfig("model", value)}
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#4A5C68] mb-1.5">
                        How the base model should answer
                      </label>
                      <textarea
                        rows={3}
                        value={String(selectedNode.config.instruction || "")}
                        onChange={(event) => updateConfig("instruction", event.target.value)}
                        className={INPUT_CLASS}
                      />
                    </div>
                  </div>
                )}

                {selectedNode.type === "mcp_tool" && (
                  <div className="space-y-3">
                    <p className="text-xs text-[#4A5C68]">
                      Exa&apos;s free server works with no key. List its tools, then pick one.
                    </p>
                    <div>
                      <label className="block text-xs font-medium text-[#4A5C68] mb-1.5">
                        Server URL
                      </label>
                      <input
                        type="text"
                        value={String(selectedNode.config.serverUrl || "")}
                        onChange={(event) => updateConfig("serverUrl", event.target.value)}
                        placeholder="https://mcp.exa.ai/mcp"
                        className={`${INPUT_CLASS} font-mono`}
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#4A5C68] mb-1.5">
                        Auth header
                      </label>
                      <input
                        type="text"
                        value={String(selectedNode.config.authHeader || "")}
                        onChange={(event) => updateConfig("authHeader", event.target.value)}
                        placeholder="Bearer {{secrets.MCP_TOKEN}}"
                        className={`${INPUT_CLASS} font-mono`}
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => void listMcpToolsForNode()}
                      disabled={listingTools}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1.5 bg-[#101418] text-[#F7F9FB] disabled:opacity-40 cursor-pointer"
                    >
                      {listingTools && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                      List tools
                    </button>
                    {listError && <p className="text-xs text-[#C2410C]">{listError}</p>}
                    {listedTools.length > 0 && (
                      <div className="space-y-1.5">
                        {listedTools.map((tool) => (
                          <button
                            key={tool.name}
                            type="button"
                            onClick={() => {
                              const properties =
                                tool.inputSchema.properties &&
                                typeof tool.inputSchema.properties === "object"
                                  ? (tool.inputSchema.properties as Record<string, unknown>)
                                  : {};
                              const args: Record<string, unknown> = {};
                              for (const [key, schema] of Object.entries(properties)) {
                                const kind =
                                  schema && typeof schema === "object"
                                    ? (schema as { type?: string }).type
                                    : "string";
                                if (key === "query") args[key] = "{{prev}}";
                                else if (kind === "number" || kind === "integer") args[key] = key === "numResults" ? 3 : 0;
                                else if (kind === "boolean") args[key] = false;
                                else if (kind === "array") args[key] = [];
                                else args[key] = "";
                              }
                              replaceConfig({
                                toolName: tool.name,
                                description: tool.description,
                                inputSchema: tool.inputSchema,
                                ...(Object.keys(args).length > 0
                                  ? { argumentsTemplate: JSON.stringify(args, null, 2) }
                                  : {}),
                              });
                            }}
                            className={`w-full text-left border px-2.5 py-2 cursor-pointer ${
                              selectedNode.config.toolName === tool.name
                                ? "border-[#101418] bg-[#E7EEF2]"
                                : "border-[#C3CED6] bg-[#F7F9FB] hover:border-[#101418]"
                            }`}
                          >
                            <span className="block text-xs font-medium text-[#243038]">
                              {tool.name}
                            </span>
                            <span className="mt-0.5 block text-xs text-[#4A5C68] line-clamp-2">
                              {tool.description || "No description"}
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                    <div>
                      <label className="block text-xs font-medium text-[#4A5C68] mb-1.5">
                        Tool name
                      </label>
                      <input
                        type="text"
                        value={String(selectedNode.config.toolName || "")}
                        onChange={(event) => updateConfig("toolName", event.target.value)}
                        className={`${INPUT_CLASS} font-mono`}
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#4A5C68] mb-1.5">
                        Arguments (JSON)
                      </label>
                      <textarea
                        rows={5}
                        value={String(selectedNode.config.argumentsTemplate || "{}")}
                        onChange={(event) => updateConfig("argumentsTemplate", event.target.value)}
                        className={`${INPUT_CLASS} font-mono leading-relaxed`}
                      />
                    </div>
                  </div>
                )}

                {selectedNode.type === "custom_function" && (
                  <div className="space-y-3">
                    <p className="text-xs text-[#4A5C68]">
                      Describe the step or paste pseudocode. Compile turns that into template, HTTP,
                      and pick steps. Pasted JavaScript is not executed.
                    </p>
                    <div>
                      <label className="block text-xs font-medium text-[#4A5C68] mb-1.5">
                        Description or pseudocode
                      </label>
                      <textarea
                        rows={5}
                        value={String(selectedNode.config.source || "")}
                        onChange={(event) => updateConfig("source", event.target.value)}
                        className={`${INPUT_CLASS} font-mono leading-relaxed`}
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => void compileFunction()}
                      disabled={compiling || !session.aiGateway?.enabled}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1.5 bg-[#C2410C] text-white disabled:opacity-40 cursor-pointer"
                    >
                      {compiling && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                      Compile
                    </button>
                    {!session.aiGateway?.enabled && (
                      <p className="text-xs text-[#4A5C68]">
                        AI Gateway has to be enabled on this branch before a description can be compiled.
                      </p>
                    )}
                    {compileError && <p className="text-xs text-[#C2410C]">{compileError}</p>}
                    <div>
                      <label className="block text-xs font-medium text-[#4A5C68] mb-1.5">
                        What it does
                      </label>
                      <input
                        type="text"
                        value={String(selectedNode.config.description || "")}
                        onChange={(event) => updateConfig("description", event.target.value)}
                        className={INPUT_CLASS}
                      />
                    </div>
                    <div>
                      <div className="flex items-center justify-between mb-1.5">
                        <label className="text-xs font-medium text-[#4A5C68]">
                          Compiled steps
                        </label>
                        {stepsInvalid && (
                          <span className="text-xs text-[#9F1239]">Invalid JSON</span>
                        )}
                      </div>
                      <textarea
                        rows={8}
                        value={stepsDraft}
                        onChange={(event) => {
                          if (readOnly) return;
                          const raw = event.target.value;
                          setStepsDraft(raw);
                          try {
                            const parsed = raw.trim() ? JSON.parse(raw) : [];
                            if (!Array.isArray(parsed)) {
                              setStepsInvalid(true);
                              return;
                            }
                            setStepsInvalid(false);
                            updateConfig("steps", parsed);
                          } catch {
                            setStepsInvalid(true);
                          }
                        }}
                        className={`${INPUT_CLASS} font-mono leading-relaxed ${
                          stepsInvalid ? "border-rose-500/60" : ""
                        }`}
                      />
                    </div>
                  </div>
                )}

                {selectedNode.type === "condition" && (
                  <div className="space-y-3">
                    <div>
                      <label className="block text-xs font-medium text-[#4A5C68] mb-1.5">
                        Value to check
                      </label>
                      <input
                        type="text"
                        value={String(selectedNode.config.left || "")}
                        onChange={(e) => updateConfig("left", e.target.value)}
                        placeholder="{{nodes.ai_1.parsed.score}}"
                        className={`${INPUT_CLASS} font-mono`}
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#4A5C68] mb-1.5">
                        Condition
                      </label>
                      <select
                        value={String(selectedNode.config.operator || "equals")}
                        onChange={(e) => updateConfig("operator", e.target.value)}
                        className={INPUT_CLASS}
                      >
                        {CONDITION_OPERATORS.map((op) => (
                          <option key={op.value} value={op.value}>
                            {op.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    {operatorNeedsRight && (
                      <div>
                        <label className="block text-xs font-medium text-[#4A5C68] mb-1.5">
                          Compare against
                        </label>
                        <input
                          type="text"
                          value={String(selectedNode.config.right || "")}
                          onChange={(e) => updateConfig("right", e.target.value)}
                          placeholder="70"
                          className={`${INPUT_CLASS} font-mono`}
                        />
                      </div>
                    )}
                    <p className="text-xs text-[#4A5C68]">
                      Connect the <span className="text-[#14532D]">True</span> or{" "}
                      <span className="text-[#9F1239]">False</span> ports on the right
                      side of the node.
                    </p>
                  </div>
                )}

                {selectedNode.type === "transform" && (
                  <div>
                    <label className="block text-xs font-medium text-[#4A5C68] mb-1.5">
                      JSON response template
                    </label>
                    <textarea
                      rows={9}
                      value={String(selectedNode.config.outputTemplate || "{}")}
                      onChange={(e) => updateConfig("outputTemplate", e.target.value)}
                      className={`${INPUT_CLASS} font-mono leading-relaxed`}
                    />
                  </div>
                )}
                </LockedFields>

                {/* Missing Keys Banner */}
                {selectedNodeMissingKeys.length > 0 && (
                  <div className="p-3 rounded-none bg-amber-500/10 border border-amber-500/25 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-[#7A3412] flex items-center gap-1.5">
                        <KeyRound className="h-3.5 w-3.5 shrink-0 text-[#7A3412]" />
                        Missing API key
                      </p>
                      <p className="text-xs font-mono text-[#7A3412]/75 truncate mt-0.5">
                        {selectedNodeMissingKeys.join(", ")}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onOpenSecretsModal("manage")}
                      className="shrink-0 text-xs font-semibold px-2.5 py-1.5 rounded-none bg-amber-400 hover:bg-amber-300 text-[#101418] cursor-pointer"
                    >
                      Add key
                    </button>
                  </div>
                )}

                {/* Click-to-Copy Variable Chips */}
                <div className="p-3 rounded-none bg-[#E7EEF2] border border-[#C3CED6] space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-[#4A5C68]">
                      Click to copy variable
                    </span>
                    <button
                      type="button"
                      onClick={() => onOpenSecretsModal("manage")}
                      className="text-xs text-[#C2410C] hover:underline cursor-pointer"
                    >
                      Manage keys
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {variableChips.map((chip) => {
                      const isCopied = copiedVar === chip.expr;
                      return (
                        <button
                          key={chip.expr}
                          type="button"
                          onClick={() => copyVariable(chip.expr)}
                          title={`Copy ${chip.expr}`}
                          className={`inline-flex items-center gap-1 text-xs font-mono px-2 py-1 rounded-none border transition-colors cursor-pointer ${
                            isCopied
                              ? "bg-[#C2410C]/15 border-[#C2410C] text-[#C2410C]"
                              : "bg-[#F7F9FB]/70 hover:bg-[#DDE6EC] border-[#C3CED6] text-[#243038]"
                          }`}
                        >
                          {isCopied && <Check className="h-2.5 w-2.5" />}
                          {chip.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
          </>
        )}

        {/* ================= TEST RUNNER TAB ================= */}
        {activeTab === "test" && (
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-[#101418]">Test run</h3>
              <div className="flex rounded-none bg-[#E7EEF2] border border-[#C3CED6] p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setTestMode("test")}
                  className={`px-2.5 py-1 rounded-none font-medium transition-colors cursor-pointer ${
                    testMode === "test"
                      ? "bg-[#E7EEF2] text-[#101418]"
                      : "text-[#4A5C68] hover:text-[#243038]"
                  }`}
                >
                  Webhook
                </button>
                <button
                  type="button"
                  onClick={() => setTestMode("schedule")}
                  className={`px-2.5 py-1 rounded-none font-medium transition-colors cursor-pointer ${
                    testMode === "schedule"
                      ? "bg-[#E7EEF2] text-[#7A3412]"
                      : "text-[#4A5C68] hover:text-[#243038]"
                  }`}
                >
                  Cron
                </button>
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-xs font-medium text-[#4A5C68]">
                  Sample input (JSON)
                </label>
                <div className="flex items-center gap-2">
                  {!sampleJsonValid && (
                    <span className="text-xs text-[#9F1239]">Invalid JSON</span>
                  )}
                  {sampleJsonValid && sampleInputText.trim() && !readOnly && (
                    <button
                      type="button"
                      onClick={() => {
                        try {
                          onChangeSampleInputText(
                            JSON.stringify(JSON.parse(sampleInputText), null, 2),
                          );
                        } catch {
                          // ignore
                        }
                      }}
                      className="text-xs text-[#4A5C68] hover:text-[#243038] cursor-pointer"
                    >
                      Format
                    </button>
                  )}
                </div>
              </div>
              <LockedFields locked={readOnly}>
              <textarea
                rows={6}
                value={sampleInputText}
                onChange={(e) => onChangeSampleInputText(e.target.value)}
                className={`${INPUT_CLASS} font-mono leading-relaxed ${
                  !sampleJsonValid ? "border-rose-500/60" : ""
                }`}
              />
              </LockedFields>
            </div>

            {missingLocalSecrets.length > 0 && (
              <div className="p-3 rounded-none bg-amber-500/10 border border-amber-500/25 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-xs font-medium text-[#7A3412] flex items-center gap-1.5">
                    <KeyRound className="h-3.5 w-3.5 shrink-0 text-[#7A3412]" />
                    {missingLocalSecrets.length} API{" "}
                    {missingLocalSecrets.length === 1 ? "key" : "keys"} needed
                  </p>
                  <p className="text-xs font-mono text-[#7A3412]/75 truncate mt-0.5">
                    {missingLocalSecrets.map((s) => s.key).join(", ")}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onOpenSecretsModal("test")}
                  className="shrink-0 text-xs font-semibold px-2.5 py-1.5 rounded-none bg-amber-400 hover:bg-amber-300 text-[#101418] cursor-pointer"
                >
                  Enter keys
                </button>
              </div>
            )}

            <button
              type="button"
              disabled={testing || creatingFlow || !sampleJsonValid}
              onClick={() => onRunTest(testMode)}
              className="w-full inline-flex items-center justify-center gap-2 bg-[#C2410C] hover:bg-[#A8380B] disabled:opacity-45 text-white font-semibold text-xs py-2.5 rounded-none transition-colors cursor-pointer"
            >
              {testing ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Running workflow...
                </>
              ) : (
                <>
                  <Play className="h-3.5 w-3.5 fill-current" />
                  Run test
                </>
              )}
            </button>

            {lastTestResult && (
              <div className="space-y-3 pt-3 border-t border-[#C3CED6]">
                <div className="flex items-center justify-between">
                  <span
                    className={`inline-flex items-center gap-1.5 text-xs font-semibold ${
                      lastTestResult.status === "success"
                        ? "text-[#14532D]"
                        : "text-[#9F1239]"
                    }`}
                  >
                    {lastTestResult.status === "success" ? (
                      <CheckCircle2 className="h-4 w-4" />
                    ) : (
                      <XCircle className="h-4 w-4" />
                    )}
                    {lastTestResult.status === "success" ? "Passed" : "Failed"}
                  </span>
                  <span className="text-xs font-mono text-[#4A5C68]">
                    {lastTestResult.durationMs}ms
                  </span>
                </div>

                {lastTestResult.error && (
                  <div className="p-3 rounded-none bg-rose-500/10 border border-rose-500/25 text-xs text-[#9F1239] font-mono">
                    {lastTestResult.error}
                  </div>
                )}

                {lastTestResult.finalOutput !== null && (
                  <StructuredOutput label="Output" value={lastTestResult.finalOutput} />
                )}

                <div className="space-y-1.5">
                  <p className="text-xs font-medium text-[#4A5C68]">Steps</p>
                  {lastTestResult.nodeResults.map((nr) => (
                    <details
                      key={`${nr.nodeId}:${nr.status}:${nr.durationMs}`}
                      ref={
                        nr.status === "error"
                          ? (el) => {
                              if (!el || el.dataset.primed) return;
                              el.dataset.primed = "true";
                              el.open = true;
                            }
                          : undefined
                      }
                      className="group rounded-none bg-[#E7EEF2] border border-[#C3CED6] px-3 py-2 text-xs"
                    >
                      <summary
                        title="Show this step on the canvas"
                        onClick={() => onSelectNode(nr.nodeId)}
                        className="flex items-center justify-between gap-2 cursor-pointer list-none"
                      >
                        <span className="font-medium text-[#243038] truncate">
                          {nr.nodeLabel}
                        </span>
                        <span className="flex items-center gap-1.5 shrink-0">
                          <span
                            className={`text-xs font-mono ${
                              nr.status === "success"
                                ? "text-[#14532D]"
                                : nr.status === "error"
                                  ? "text-[#9F1239]"
                                  : "text-[#4A5C68]"
                            }`}
                          >
                            {nr.status === "skipped" ? "skipped" : `${nr.durationMs}ms`}
                          </span>
                          <ChevronDown className="h-3.5 w-3.5 text-[#3A4C58] transition-transform group-open:rotate-180" />
                        </span>
                      </summary>
                      {nr.error ? (
                        <pre className="mt-2 pt-2 border-t border-[#C3CED6] text-xs font-mono text-[#9F1239] overflow-x-auto whitespace-pre-wrap">
                          {nr.error}
                        </pre>
                      ) : (
                        <div className="mt-2 border-t border-[#C3CED6] pt-2">
                          <StructuredOutput value={nr.output ?? null} scroll />
                        </div>
                      )}
                    </details>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* ================= DEPLOY TAB ================= */}
        {activeTab === "deploy" && (
          <div className="space-y-4">
            {/* Target & Status Summary Card */}
            <div className="p-3.5 rounded-none bg-[#E7EEF2] border border-[#C3CED6] space-y-2.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span
                    className={`h-2 w-2 rounded-none ${
                      isLive
                        ? "bg-emerald-400 dot-pulse"
                        : deployStatus === "building" || deployStatus === "pending"
                          ? "bg-amber-400 animate-pulse"
                          : "bg-zinc-600"
                    }`}
                  />
                  <span className="text-xs font-semibold text-[#101418]">
                    {isLive
                      ? "Live on Neon"
                      : deployStatus === "building" || deployStatus === "pending"
                        ? "Deploying..."
                        : "Ready to deploy"}
                  </span>
                </div>
                <span className="text-xs font-mono text-[#4A5C68] bg-[#E7EEF2] px-2 py-0.5 rounded-none">
                  nodejs24
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2 text-xs pt-0.5">
                <div>
                  <span className="text-[#4A5C68] block">Branch</span>
                  <span className="font-mono text-[#243038] truncate block">
                    {session.branch.name}
                  </span>
                </div>
                <div>
                  <span className="text-[#4A5C68] block">Function slug</span>
                  <span className="font-mono text-[#C2410C] truncate block">
                    {workflow?.slug || "—"}
                  </span>
                </div>
              </div>
              {experimentParentName && (
                <p className="text-xs leading-relaxed text-[#4A5C68]">
                  Deploy stays on this branch. Promote copies the bundle to{" "}
                  <span className="font-mono text-[#243038]">{experimentParentName}</span>.
                </p>
              )}
            </div>

            {/* Workflow API Keys Summary */}
            <div className="p-3.5 rounded-none bg-[#E7EEF2] border border-[#C3CED6] space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-[#243038] flex items-center gap-1.5">
                  <KeyRound className="h-3.5 w-3.5 text-[#7A3412]" />
                  Environment keys
                </span>
                <button
                  type="button"
                  onClick={() => onOpenSecretsModal("manage")}
                  className="text-xs text-[#C2410C] hover:underline cursor-pointer"
                >
                  {workflowSecrets.length > 0 ? "Edit" : "Add key"}
                </button>
              </div>

              {workflowSecrets.length === 0 ? (
                <p className="text-xs text-[#4A5C68]">
                  Neon automatically injects{" "}
                  <code className="text-[#243038]">DATABASE_URL</code> and AI Gateway
                  credentials.
                </p>
              ) : (
                <div className="space-y-1.5">
                  {workflowSecrets.map((spec) => {
                    const hasLocal = Boolean(secretValues[spec.key]?.trim());
                    const onNeon = deployedEnvKeys.includes(spec.key);
                    return (
                      <div
                        key={spec.key}
                        className="flex items-center justify-between gap-2 text-xs bg-[#F7F9FB] border border-[#C3CED6] rounded-none px-2.5 py-1.5"
                      >
                        <span className="font-mono text-[#243038] truncate">
                          {spec.key}
                        </span>
                        <span
                          className={`text-xs font-medium shrink-0 ${
                            hasLocal
                              ? "text-[#14532D]"
                              : onNeon
                                ? "text-[#1E3A4C]"
                                : "text-[#7A3412]"
                          }`}
                        >
                          {hasLocal ? "Ready" : onNeon ? "On Neon" : "Missing"}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {!readOnly && !session.project.supportedRegion && (
              <div className="p-3 rounded-none bg-amber-500/10 border border-amber-500/25 text-xs text-[#7A3412] flex gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-[#7A3412]" />
                <span>
                  Region <code>{session.project.region_id}</code> doesn&apos;t support
                  Neon Functions yet. Switch to a supported region to deploy.
                </span>
              </div>
            )}

            <button
              type="button"
              disabled={
                deploying ||
                creatingFlow ||
                !workflow ||
                (!readOnly && !session.project.supportedRegion)
              }
              onClick={onDeploy}
              className="w-full inline-flex items-center justify-center gap-2 bg-[#C2410C] hover:bg-[#A8380B] disabled:opacity-45 text-white font-semibold text-xs py-2.5 rounded-none transition-colors cursor-pointer"
            >
              {deploying ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Deploying to Neon...
                </>
              ) : (
                <>
                  <Rocket className="h-3.5 w-3.5" />
                  {experimentParentName
                    ? "Deploy on this branch"
                    : workflow?.status === "deployed"
                      ? `Redeploy v${workflow.version}`
                      : "Deploy to Neon"}
                </>
              )}
            </button>

            {experimentParentName && onPromote && (
              <button
                type="button"
                disabled={promoteBusy || deploying || creatingFlow || !workflow}
                onClick={onPromote}
                className="w-full inline-flex items-center justify-center gap-2 bg-[#101418] hover:bg-[#243038] disabled:opacity-45 text-white font-semibold text-xs py-2.5 rounded-none transition-colors cursor-pointer"
              >
                {promoteBusy ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Promoting…
                  </>
                ) : (
                  <>
                    <Rocket className="h-3.5 w-3.5" />
                    Promote to {experimentParentName}
                  </>
                )}
              </button>
            )}

            {deployError && (
              <div className="p-3 rounded-none bg-rose-500/10 border border-rose-500/25 text-xs text-[#9F1239]">
                {deployError}
              </div>
            )}

            {deployTriggerWarning && (
              <div className="p-3 rounded-none bg-amber-500/10 border border-amber-500/25 text-xs text-[#7A3412]">
                {deployTriggerWarning}
              </div>
            )}

            {/* Live Endpoint Details */}
            {baseInvokeUrl && (
              <div className="space-y-3.5 pt-3 border-t border-[#C3CED6]">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-[#243038]">
                    Endpoint
                  </span>
                  <button
                    type="button"
                    onClick={onRefreshDeployStatus}
                    className="text-xs text-[#4A5C68] hover:text-[#101418] inline-flex items-center gap-1 cursor-pointer"
                  >
                    <RefreshCw className="h-3 w-3" />
                    Refresh
                  </button>
                </div>

                {liveFunction?.current_deployment?.error && (
                  <div className="p-2.5 rounded-none bg-rose-500/10 border border-rose-500/25 text-xs text-[#9F1239] font-mono">
                    {liveFunction.current_deployment.error}
                  </div>
                )}

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs text-[#4A5C68]">URL</span>
                    <CopyButton text={`${baseInvokeUrl}${webhookPath}`} compact />
                  </div>
                  <div className="p-2.5 rounded-none bg-[#F7F9FB] border border-[#C3CED6] text-xs font-mono text-[#C2410C] break-all">
                    {baseInvokeUrl}
                    {webhookPath}
                  </div>
                </div>

                {lastWebhookSecret && (
                  <div className="p-3 rounded-none bg-emerald-500/10 border border-emerald-500/25 space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-[#14532D]">
                        Webhook secret (shown once)
                      </span>
                      <CopyButton text={lastWebhookSecret} compact />
                    </div>
                    <p className="text-xs font-mono text-[#14532D] break-all">
                      {lastWebhookSecret}
                    </p>
                  </div>
                )}

                {workflow?.trigger_cron && (
                  <div className="p-2.5 rounded-none bg-amber-500/10 border border-amber-500/25 text-xs text-[#7A3412] flex items-center gap-2">
                    <Clock className="h-4 w-4 shrink-0 text-[#7A3412]" />
                    <div>
                      <p className="font-medium">Cron trigger active</p>
                      <p className="font-mono text-xs text-[#7A3412]/80">
                        {workflow.trigger_cron} UTC
                      </p>
                    </div>
                  </div>
                )}

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs text-[#4A5C68]">cURL</span>
                    <CopyButton
                      compact
                      text={`curl -X POST "${baseInvokeUrl}${webhookPath}" \\\n  -H "Content-Type: application/json" \\\n  ${
                        lastWebhookSecret
                          ? `-H "x-webhook-secret: ${lastWebhookSecret}" \\\n  `
                          : workflow?.webhook_secret_hint
                            ? `-H "x-webhook-secret: <YOUR_SECRET>" \\\n  `
                            : ""
                      }-d '${sampleInputText.replace(/\n/g, " ")}'`}
                    />
                  </div>
                  <pre className="p-2.5 rounded-none bg-[#F7F9FB] border border-[#C3CED6] text-xs font-mono text-[#243038] overflow-x-auto">
                    {`curl -X POST "${baseInvokeUrl}${webhookPath}" \\
  -H "Content-Type: application/json" \\${
    lastWebhookSecret
      ? `\n  -H "x-webhook-secret: ${lastWebhookSecret}" \\`
      : workflow?.webhook_secret_hint
        ? `\n  -H "x-webhook-secret: <YOUR_SECRET>" \\`
        : ""
  }
  -d '${sampleInputText.replace(/\s+/g, " ").slice(0, 120)}'`}
                  </pre>
                </div>
              </div>
            )}

          </div>
        )}

        {/* ================= HISTORY TAB (RUNS & VERSIONS) ================= */}
        {activeTab === "history" && (
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex rounded-none bg-[#E7EEF2] border border-[#C3CED6] p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setHistorySubTab("runs")}
                  className={`px-3 py-1 rounded-none font-medium transition-colors cursor-pointer ${
                    historySubTab === "runs"
                      ? "bg-[#E7EEF2] text-[#101418]"
                      : "text-[#4A5C68] hover:text-[#243038]"
                  }`}
                >
                  Runs ({executions.length})
                </button>
                <button
                  type="button"
                  onClick={() => setHistorySubTab("versions")}
                  className={`px-3 py-1 rounded-none font-medium transition-colors cursor-pointer ${
                    historySubTab === "versions"
                      ? "bg-[#E7EEF2] text-[#101418]"
                      : "text-[#4A5C68] hover:text-[#243038]"
                  }`}
                >
                  Versions ({versions.length})
                </button>
              </div>
              <button
                type="button"
                onClick={
                  historySubTab === "runs" ? onRefreshExecutions : onRefreshVersions
                }
                title="Refresh"
                className="p-1.5 rounded-none text-[#4A5C68] hover:text-[#101418] hover:bg-[#DDE6EC] transition-colors cursor-pointer"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${
                    (historySubTab === "runs" && loadingExecutions) ||
                    (historySubTab === "versions" && loadingVersions)
                      ? "animate-spin"
                      : ""
                  }`}
                />
              </button>
            </div>

            {historySubTab === "runs" ? (
              executions.length === 0 ? (
                <div className="text-center py-10 px-4 space-y-1">
                  <p className="text-xs font-medium text-[#243038]">No runs yet</p>
                  <p className="text-xs text-[#4A5C68]">
                    Run a test or invoke your deployed function to see live traces here.
                  </p>
                </div>
              ) : (
                <div className="space-y-2">
                  {executions.map((ex) => {
                    const expanded = expandedExecId === ex.id;
                    return (
                      <div
                        key={ex.id}
                        className="rounded-none bg-[#E7EEF2] border border-[#C3CED6] overflow-hidden"
                      >
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedExecId(expanded ? null : ex.id)
                          }
                          className="w-full p-3 text-left flex items-center justify-between gap-2 cursor-pointer hover:bg-[#DDE6EC] transition-colors"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              {ex.status === "success" ? (
                                <CheckCircle2 className="h-3.5 w-3.5 text-[#14532D] shrink-0" />
                              ) : (
                                <XCircle className="h-3.5 w-3.5 text-[#9F1239] shrink-0" />
                              )}
                              <span className="text-xs font-medium text-[#243038] capitalize">
                                {ex.mode}
                              </span>
                              <span className="text-xs font-mono text-[#4A5C68]">
                                v{ex.workflow_version}
                              </span>
                            </div>
                            <p
                              className="text-xs text-[#4A5C68] mt-1 pl-5"
                              title={new Date(ex.started_at).toLocaleString()}
                            >
                              {formatWhen(ex.started_at)}
                            </p>
                          </div>
                          <span className="text-xs font-mono text-[#4A5C68] shrink-0">
                            {ex.duration_ms ?? 0}ms
                          </span>
                        </button>

                        {expanded && (
                          <div className="px-3 pb-3 pt-2 border-t border-[#C3CED6] space-y-2.5">
                            {ex.error && (
                              <p className="text-xs font-mono text-[#9F1239] bg-rose-500/10 p-2 rounded-none">
                                {ex.error}
                              </p>
                            )}
                            <div>
                              <p className="text-xs text-[#4A5C68] uppercase tracking-wider mb-1">
                                Output
                              </p>
                              <pre className="p-2.5 rounded-none bg-[#F7F9FB] text-xs font-mono text-[#243038] overflow-x-auto max-h-36">
                                {JSON.stringify(ex.final_output, null, 2)}
                              </pre>
                            </div>
                            <div className="space-y-1">
                              <p className="text-xs text-[#4A5C68] uppercase tracking-wider mb-1">
                                Steps ({ex.node_results?.length ?? 0})
                              </p>
                              {(ex.node_results || []).map((nr) => (
                                <div
                                  key={nr.nodeId}
                                  role="button"
                                  tabIndex={0}
                                  title="Show this step on the canvas"
                                  onClick={() => onSelectNode(nr.nodeId)}
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter" || e.key === " ") {
                                      e.preventDefault();
                                      onSelectNode(nr.nodeId);
                                    }
                                  }}
                                  className="flex items-center justify-between text-xs bg-[#F7F9FB]/70 hover:bg-[#DDE6EC] px-2.5 py-1.5 rounded-none cursor-pointer"
                                >
                                  <span className="text-[#243038] truncate">
                                    {nr.nodeLabel}
                                  </span>
                                  <span
                                    className={`font-mono text-xs shrink-0 ${
                                      nr.status === "success"
                                        ? "text-[#14532D]"
                                        : nr.status === "error"
                                          ? "text-[#9F1239]"
                                          : "text-[#4A5C68]"
                                    }`}
                                  >
                                    {nr.status === "skipped"
                                      ? "skipped"
                                      : `${nr.durationMs}ms`}
                                  </span>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )
            ) : versions.length === 0 ? (
              <div className="text-center py-10 px-4 space-y-1">
                <p className="text-xs font-medium text-[#243038]">No versions yet</p>
                <p className="text-xs text-[#4A5C68]">
                  Save your workflow to create snapshots in Postgres.
                </p>
              </div>
            ) : (
              <div className="space-y-2">
                {versions.map((v) => {
                  const isCurrent = workflow?.version === v.version;
                  const isVersionDeployed = workflow?.deployed_version === v.version;
                  return (
                    <div
                      key={v.id}
                      className="p-3 rounded-none bg-[#E7EEF2] border border-[#C3CED6] space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs font-mono font-semibold text-[#101418]">
                            v{v.version}
                          </span>
                          {isCurrent && (
                            <span className="text-xs px-1.5 py-0.5 rounded-none bg-[#C2410C]/15 text-[#C2410C]">
                              Current
                            </span>
                          )}
                          {isVersionDeployed && (
                            <span className="text-xs px-1.5 py-0.5 rounded-none bg-sky-500/15 text-[#1E3A4C]">
                              Live
                            </span>
                          )}
                        </div>
                        {!isCurrent && (
                          <button
                            type="button"
                            onClick={() => onRestoreVersion(v.version)}
                            className="inline-flex items-center gap-1 text-xs text-[#4A5C68] hover:text-[#C2410C] transition-colors cursor-pointer"
                          >
                            <RotateCcw className="h-3 w-3" />
                            Restore
                          </button>
                        )}
                      </div>
                      <p className="text-xs text-[#243038]">{v.summary}</p>
                      <p
                        className="text-xs text-[#4A5C68]"
                        title={new Date(v.created_at).toLocaleString()}
                      >
                        {v.definition.nodes.length} nodes · {formatWhen(v.created_at)}
                      </p>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {activeTab === "deploy" && (
        <div className="shrink-0 overflow-hidden border-t border-[#C3CED6] bg-[#F7F9FB] px-4 pt-2.5 pb-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowCodePreview((s) => !s)}
              aria-expanded={showCodePreview}
              className="flex-1 min-w-0 flex items-center justify-between text-xs font-medium text-[#101418] hover:text-[#101418] py-1 cursor-pointer"
            >
              <span className="inline-flex items-center gap-1.5">
                <Code2 className="h-3.5 w-3.5 text-[#C2410C]" />
                Generated function bundle
              </span>
              {showCodePreview ? (
                <ChevronDown className="h-3.5 w-3.5 text-[#4A5C68]" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5 text-[#4A5C68]" />
              )}
            </button>
            <CopyButton text={previewCode} compact />
          </div>
          {showCodePreview && (
            <pre className="mt-2 p-3 rounded-none bg-[#F7F9FB] border border-[#C3CED6] text-xs font-mono text-[#243038] whitespace-pre-wrap [overflow-wrap:anywhere] overflow-y-auto max-h-80 [@media(min-height:900px)]:max-h-[32rem]">
              {previewCode}
            </pre>
          )}
        </div>
      )}
    </aside>
  );
}
