"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowUp,
  Boxes,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Database,
  ExternalLink,
  FolderKanban,
  KeyRound,
  PanelLeftClose,
  Plus,
  Search,
  Sparkles,
  Trash2,
  User,
} from "lucide-react";
import type {
  WorkflowNodeType,
  WorkflowRecord,
} from "@/lib/workflow-types";
import { NodeIcon } from "./WorkflowNodeCard";
import {
  NODE_CATALOG,
  PROMPT_TEMPLATES,
  type ChatMessage,
  type NeonSession,
} from "./types";

interface LeftSidebarProps {
  session: NeonSession;
  workflows: WorkflowRecord[];
  activeWorkflowId: string | null;
  selectedModel: string;
  onSelectModel: (model: string) => void;
  chatMessages: ChatMessage[];
  aiGenerating: boolean;
  aiBusy?: boolean;
  onSendAiPrompt: (prompt: string) => Promise<void>;
  secretValues: Record<string, string>;
  onOpenSecretsModal: () => void;
  onAddNode: (type: WorkflowNodeType) => void;
  onSelectWorkflow: (wf: WorkflowRecord) => void;
  onCreateWorkflow: () => void;
  onDeleteWorkflow: (wf: WorkflowRecord) => void;
  onCollapse?: () => void;
  focusTab?: "ai" | "nodes" | "workflows";
  focusToken?: number;
  interactionLocked?: boolean;
  onLocked?: () => void;
}

const NODE_GROUPS: Array<{ title: string; category: "Trigger" | "Action" | "Logic" }> = [
  { title: "Triggers", category: "Trigger" },
  { title: "Actions", category: "Action" },
  { title: "Logic & Output", category: "Logic" },
];

export function LeftSidebar({
  session,
  workflows,
  activeWorkflowId,
  selectedModel,
  onSelectModel,
  chatMessages,
  aiGenerating,
  aiBusy = false,
  onSendAiPrompt,
  secretValues,
  onOpenSecretsModal,
  onAddNode,
  onSelectWorkflow,
  onCreateWorkflow,
  onDeleteWorkflow,
  onCollapse,
  focusTab,
  focusToken = 0,
  interactionLocked = false,
  onLocked,
}: LeftSidebarProps) {
  const [tab, setTab] = useState<"ai" | "nodes" | "workflows">(focusTab ?? "ai");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [prompt, setPrompt] = useState("");
  const [flowSearch, setFlowSearch] = useState("");
  const [tablesOpen, setTablesOpen] = useState(session.tables.length > 0);
  const [copiedTable, setCopiedTable] = useState<string | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const composerLocked = aiGenerating || aiBusy;

  const enabledModels = session.aiGateway?.enabledModels ?? [];
  const aiReady = Boolean(session.aiGateway?.enabled && enabledModels.length > 0);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [chatMessages.length, aiGenerating]);

  useEffect(() => {
    if (focusTab) setTab(focusTab);
  }, [focusTab, focusToken]);

  async function submitPrompt(text: string) {
    if (interactionLocked) {
      onLocked?.();
      return;
    }
    const trimmed = text.trim();
    if (!trimmed || composerLocked) return;
    setPrompt("");
    await onSendAiPrompt(trimmed);
  }

  const filteredWorkflows = flowSearch.trim()
    ? workflows.filter((w) =>
        w.name.toLowerCase().includes(flowSearch.trim().toLowerCase()),
      )
    : workflows;

  return (
    <aside className="w-[340px] xl:w-[380px] shrink-0 min-w-0 overflow-hidden bg-[#F7F9FB] border-r border-[#C3CED6] flex flex-col h-full select-none">
      {/* Header Tabs */}
      <div className="px-2.5 py-2 border-b border-[#C3CED6] flex items-center gap-1.5">
        <div className="flex-1 grid grid-cols-3 bg-[#E7EEF2] p-0.5 rounded-none border border-[#C3CED6]">
          {[
            { id: "ai" as const, label: "AI", icon: Sparkles },
            { id: "nodes" as const, label: "Nodes", icon: Boxes },
            {
              id: "workflows" as const,
              label: "Flows",
              icon: FolderKanban,
              count: workflows.length,
            },
          ].map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`flex items-center justify-center gap-1 py-2 rounded-[10px] text-xs font-medium transition-all cursor-pointer whitespace-nowrap ${
                  active
                    ? "bg-[#E7EEF2] text-[#101418] shadow-sm"
                    : "text-[#4A5C68] hover:text-[#243038]"
                }`}
              >
                <Icon
                  className={`h-3.5 w-3.5 ${
                    active && item.id === "ai" ? "text-[#C2410C]" : ""
                  }`}
                />
                <span>{item.label}</span>
                {item.count !== undefined && item.count > 0 && (
                  <span className="text-xs text-[#4A5C68] font-mono">
                    {item.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {onCollapse && (
          <button
            type="button"
            onClick={onCollapse}
            title="Collapse sidebar"
            className="p-1.5 rounded-none text-[#4A5C68] hover:text-[#243038] hover:bg-[#DDE6EC] transition-colors cursor-pointer shrink-0"
          >
            <PanelLeftClose className="h-4 w-4" />
          </button>
        )}
      </div>

      {/* ================= TAB 1: AI BUILDER CHAT ================= */}
      {tab === "ai" && (
        <div className="flex-1 flex flex-col min-h-0 min-w-0">
          {/* Unavailable Gateway Banner */}
          {!aiReady && (
            <div className="m-3 mb-0 rounded-none bg-amber-500/10 border border-amber-500/25 p-3 text-xs text-[#7A3412] space-y-1.5">
              <div className="flex items-start gap-2">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5 text-[#7A3412]" />
                <span className="leading-relaxed">
                  {session.aiGateway?.unavailableReason === "paid_plan_required"
                    ? "Add AI Gateway credits in your Neon org to generate workflows with AI."
                    : session.aiGatewayError ||
                      "Neon AI Gateway is unavailable on this branch."}
                </span>
              </div>
              {session.aiGateway?.recoveryUrl && (
                <a
                  href={session.aiGateway.recoveryUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-[#C2410C] hover:underline font-medium pl-5"
                >
                  Add AI Gateway credits
                  <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </div>
          )}

          {/* Messages / Empty State */}
          <div className="flex-1 min-w-0 overflow-y-auto overflow-x-hidden px-3.5 py-4 space-y-3.5 select-text">
            {chatMessages.length === 0 ? (
              <div className="space-y-4">
                <div className="px-1 pt-2 space-y-1.5">
                  <div className="h-8 w-8 rounded-none bg-[#C2410C]/10 ring-1 ring-[#C2410C]/30 flex items-center justify-center mb-2.5">
                    <Sparkles className="h-4 w-4 text-[#C2410C]" />
                  </div>
                  <h3 className="text-sm font-semibold text-[#101418]">
                    Build with AI
                  </h3>
                  <p className="text-xs text-[#4A5C68] leading-relaxed">
                    Describe what you want to automate or ask to modify the canvas.
                    {session.tables.length > 0 && (
                      <span className="text-[#243038]">
                        {" "}
                        Aware of your {session.tables.length} Postgres{" "}
                        {session.tables.length === 1 ? "table" : "tables"}.
                      </span>
                    )}
                  </p>
                </div>

                <div className="space-y-1.5">
                  <p className="text-xs font-medium text-[#4A5C68] px-1">
                    Starter templates
                  </p>
                  {PROMPT_TEMPLATES.map((tpl) => (
                    <button
                      key={tpl.title}
                      type="button"
                      disabled={!interactionLocked && (!aiReady || composerLocked)}
                      onClick={() => submitPrompt(tpl.prompt)}
                      className="w-full text-left px-3 py-2.5 rounded-none bg-[#E7EEF2] hover:bg-[#DDE6EC] border border-[#C3CED6] hover:border-[#101418] disabled:opacity-45 transition-all cursor-pointer group"
                    >
                      <p className="text-xs font-medium text-[#243038] group-hover:text-[#101418] transition-colors">
                        {tpl.title}
                      </p>
                      <p className="text-xs text-[#4A5C68] mt-0.5 truncate">
                        {tpl.summary}
                      </p>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <>
                {chatMessages.map((m) => (
                  <div
                    key={m.id}
                    className={`flex w-full min-w-0 gap-2.5 ${
                      m.role === "user" ? "flex-row-reverse" : ""
                    }`}
                  >
                    <div
                      className={`h-7 w-7 rounded-none flex items-center justify-center shrink-0 mt-0.5 ${
                        m.role === "user"
                          ? "bg-[#E7EEF2] text-[#243038] ring-1 ring-[#C3CED6]"
                          : "bg-[#C2410C]/10 text-[#C2410C] ring-1 ring-[#C2410C]/30"
                      }`}
                    >
                      {m.role === "user" ? (
                        <User className="h-3.5 w-3.5" />
                      ) : (
                        <Sparkles className="h-3.5 w-3.5" />
                      )}
                    </div>
                    <div
                      className={`min-w-0 max-w-[85%] overflow-hidden rounded-none px-3.5 py-2.5 text-base leading-relaxed [overflow-wrap:anywhere] ${
                        m.role === "user"
                          ? "bg-[#C2410C]/10 text-[#101418] border border-[#C2410C]/40 rounded-br-md"
                          : "bg-[#E7EEF2] text-[#243038] border border-[#C3CED6] rounded-bl-md"
                      }`}
                    >
                      <p className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{m.content}</p>
                      {m.role === "assistant" &&
                        m.requiredSecrets &&
                        m.requiredSecrets.length > 0 &&
                        (() => {
                          const missing = m.requiredSecrets.filter(
                            (s) => s.required && !secretValues[s.key]?.trim(),
                          );
                          const allSet = missing.length === 0;
                          return (
                            <div
                              className={`mt-2.5 p-2.5 rounded-none border space-y-2 ${
                                allSet
                                  ? "bg-emerald-500/[0.07] border-emerald-500/20"
                                  : "bg-amber-500/[0.08] border-amber-500/25"
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span
                                  className={`inline-flex items-center gap-1.5 text-xs font-medium ${
                                    allSet ? "text-[#14532D]" : "text-[#7A3412]"
                                  }`}
                                >
                                  {allSet ? (
                                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                                  ) : (
                                    <KeyRound className="h-3.5 w-3.5 shrink-0" />
                                  )}
                                  {allSet
                                    ? "Keys configured"
                                    : `${missing.length} API ${missing.length === 1 ? "key" : "keys"} needed`}
                                </span>
                              </div>
                              <div className="flex flex-wrap gap-1">
                                {m.requiredSecrets.map((s) => {
                                  const set = Boolean(secretValues[s.key]?.trim());
                                  return (
                                    <span
                                      key={s.key}
                                      className={`text-xs font-mono px-1.5 py-0.5 rounded-none ${
                                        set
                                          ? "bg-emerald-500/15 text-[#14532D]"
                                          : "bg-amber-500/15 text-[#7A3412] border border-amber-500/30"
                                      }`}
                                    >
                                      {s.label}
                                    </span>
                                  );
                                })}
                              </div>
                              <button
                                type="button"
                                onClick={onOpenSecretsModal}
                                className={`w-full py-1.5 px-2.5 rounded-none text-xs font-semibold transition-colors cursor-pointer ${
                                  allSet
                                    ? "bg-[#E7EEF2] hover:bg-[#DDE6EC] text-[#243038]"
                                    : "bg-amber-400 hover:bg-amber-300 text-[#101418]"
                                }`}
                              >
                                {allSet ? "Manage keys" : "Add API keys"}
                              </button>
                            </div>
                          );
                        })()}
                    </div>
                  </div>
                ))}

                {aiGenerating && (
                  <div className="inline-flex items-center gap-2.5 px-3 py-2 rounded-none bg-[#E7EEF2] border border-[#C3CED6] text-xs text-[#243038]">
                    <span className="flex items-center gap-1">
                      {[0, 1, 2].map((i) => (
                        <span
                          key={i}
                          className="h-1.5 w-1.5 rounded-none bg-[#C2410C] animate-bounce"
                          style={{ animationDelay: `${i * 140}ms` }}
                        />
                      ))}
                    </span>
                    Building workflow...
                  </div>
                )}
                <div ref={messagesEndRef} />
              </>
            )}
          </div>

          {/* Integrated Modern Composer */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              submitPrompt(prompt);
            }}
            className="p-3 border-t border-[#C3CED6] min-w-0"
          >
            <div className="min-w-0 rounded-none bg-[#F7F9FB] border border-[#C3CED6] focus-within:border-[#C2410C] focus-within:ring-2 focus-within:ring-[#C2410C]/20 transition-all">
              <textarea
                rows={3}
                value={prompt}
                readOnly={interactionLocked}
                onMouseDown={(e) => {
                  if (!interactionLocked) return;
                  e.preventDefault();
                  onLocked?.();
                }}
                onChange={(e) => setPrompt(e.target.value)}
                onKeyDown={(e) => {
                  if (interactionLocked) {
                    e.preventDefault();
                    onLocked?.();
                    return;
                  }
                  if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                    e.preventDefault();
                    submitPrompt(prompt);
                  }
                }}
                disabled={!interactionLocked && (!aiReady || composerLocked)}
                placeholder={
                  interactionLocked
                    ? "Connect a Neon key to describe a workflow."
                    : aiReady
                      ? "Describe a workflow or edit..."
                      : "AI Gateway unavailable..."
                }
                className="block w-full max-h-40 resize-none overflow-x-hidden overflow-y-auto break-words bg-transparent px-3.5 pt-3 pb-1.5 text-base leading-relaxed text-[#101418] placeholder:text-[#8FA3AE] focus:outline-none disabled:opacity-50 [field-sizing:content] [overflow-wrap:anywhere]"
              />
              <div className="px-2.5 pb-2.5 pt-1 flex items-center gap-2 min-w-0">
                {aiReady ? (
                  <select
                    value={selectedModel}
                    onChange={(e) => onSelectModel(e.target.value)}
                    title={selectedModel || "Neon AI Gateway model"}
                    className="min-w-0 w-0 flex-1 truncate bg-[#E7EEF2] hover:bg-[#DDE6EC] border border-[#C3CED6] rounded-none px-2.5 py-1.5 text-sm font-mono text-[#243038] focus:outline-none focus:border-[#C2410C] cursor-pointer transition-colors"
                  >
                    {enabledModels.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.id}
                      </option>
                    ))}
                  </select>
                ) : (
                  <span className="text-xs text-[#3A4C58] px-1">
                    No models active
                  </span>
                )}
                <button
                  type="submit"
                  disabled={!interactionLocked && (!aiReady || composerLocked || !prompt.trim())}
                  onClick={(e) => {
                    if (!interactionLocked) return;
                    e.preventDefault();
                    onLocked?.();
                  }}
                  className="h-9 w-9 rounded-none bg-[#C2410C] hover:bg-[#A8380B] disabled:opacity-35 disabled:cursor-not-allowed text-white flex items-center justify-center transition-colors cursor-pointer shrink-0"
                  title="Send (⌘+Enter)"
                >
                  <ArrowUp className="h-4 w-4 stroke-[2.5]" />
                </button>
              </div>
            </div>
            <p className="text-xs text-[#3A4C58] text-center mt-1.5">
              ⌘ / Ctrl + Enter to send
            </p>
          </form>
        </div>
      )}

      {/* ================= TAB 2: NODE PALETTE & TABLES ================= */}
      {tab === "nodes" && (
        <div className="flex-1 min-w-0 overflow-y-auto overflow-x-hidden p-3.5 space-y-5">
          <p className="text-xs text-[#4A5C68] px-1">
            {interactionLocked
              ? "These nodes stay locked in the demo. Drag the ones already on the canvas."
              : "Click or drag any node onto the canvas."}
          </p>

          {NODE_GROUPS.map((group) => {
            const items = NODE_CATALOG.filter((n) => n.category === group.category);
            return (
              <div key={group.category} className="space-y-1.5">
                <p className="text-xs font-medium text-[#4A5C68] px-1">
                  {group.title}
                </p>
                {items.map((meta) => (
                  <button
                    key={meta.type}
                    type="button"
                    draggable={!interactionLocked}
                    onDragStart={(e) => {
                      if (interactionLocked) {
                        e.preventDefault();
                        onLocked?.();
                        return;
                      }
                      e.dataTransfer.setData("application/noderunner-node-type", meta.type);
                      e.dataTransfer.effectAllowed = "move";
                    }}
                    onClick={() => {
                      if (interactionLocked) {
                        onLocked?.();
                        return;
                      }
                      onAddNode(meta.type);
                    }}
                    className="w-full text-left p-2.5 rounded-none bg-[#E7EEF2] hover:bg-[#DDE6EC] border border-[#C3CED6] hover:border-[#101418] transition-all cursor-grab active:cursor-grabbing flex items-center gap-2.5 group"
                  >
                    <div
                      className={`h-8 w-8 rounded-none flex items-center justify-center shrink-0 ${meta.iconBgClass}`}
                    >
                      <NodeIcon type={meta.type} className="h-4 w-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-medium text-[#243038] group-hover:text-[#101418] truncate">
                        {meta.title}
                      </p>
                      <p className="text-xs text-[#4A5C68] truncate mt-0.5">
                        {meta.description}
                      </p>
                    </div>
                    <Plus className="h-3.5 w-3.5 text-[#3A4C58] group-hover:text-[#C2410C] shrink-0 transition-colors" />
                  </button>
                ))}
              </div>
            );
          })}

          {/* Introspected User Postgres Tables */}
          <div className="pt-3 border-t border-[#C3CED6]">
            <button
              type="button"
              onClick={() => setTablesOpen((o) => !o)}
              className="w-full flex items-center justify-between px-1 py-1 text-xs font-medium text-[#4A5C68] hover:text-[#243038] cursor-pointer"
            >
              <span className="inline-flex items-center gap-1.5">
                <Database className="h-3.5 w-3.5 text-[#1E3A4C]" />
                Postgres Tables ({session.tables.length})
              </span>
              {tablesOpen ? (
                <ChevronDown className="h-3.5 w-3.5" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5" />
              )}
            </button>

            {tablesOpen && (
              <div className="mt-2 space-y-1.5">
                {session.tables.length === 0 ? (
                  <p className="text-xs text-[#4A5C68] px-1 leading-relaxed">
                    No tables in <code className="text-[#243038]">{session.databaseName}</code>{" "}
                    yet. Postgres nodes can create tables automatically.
                  </p>
                ) : (
                  session.tables.map((t) => {
                    const tableName = `${t.schema}.${t.table}`;
                    const copied = copiedTable === tableName;
                    return (
                      <button
                        key={tableName}
                        type="button"
                        title={`Copy ${tableName}`}
                        onClick={() => {
                          void navigator.clipboard?.writeText(tableName).then(() => {
                            setCopiedTable(tableName);
                            window.setTimeout(
                              () =>
                                setCopiedTable((cur) =>
                                  cur === tableName ? null : cur,
                                ),
                              1200,
                            );
                          });
                        }}
                        className="w-full text-left p-2.5 rounded-none bg-[#E7EEF2] hover:bg-[#DDE6EC] border border-[#C3CED6] hover:border-[#101418] text-xs cursor-pointer transition-colors"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-[#1E3A4C] font-medium truncate">
                            {tableName}
                          </span>
                          <span className="text-xs text-[#4A5C68] shrink-0 inline-flex items-center gap-1">
                            {copied ? (
                              <>
                                <Check className="h-3 w-3 text-[#C2410C]" />
                                Copied
                              </>
                            ) : (
                              `${t.columns.length} cols`
                            )}
                          </span>
                        </div>
                        <p className="text-xs text-[#4A5C68] font-mono mt-1 truncate">
                          {t.columns.map((c) => c.name).join(", ")}
                        </p>
                      </button>
                    );
                  })
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ================= TAB 3: SAVED WORKFLOWS ================= */}
      {tab === "workflows" && (
        <div className="flex-1 flex flex-col min-h-0 min-w-0 p-3.5 space-y-2.5">
          <button
            type="button"
            onClick={() => (interactionLocked ? onLocked?.() : onCreateWorkflow())}
            className="w-full inline-flex items-center justify-center gap-1.5 py-2 rounded-none bg-[#C2410C]/10 hover:bg-[#C2410C]/15 text-[#C2410C] border border-[#C2410C]/40 text-xs font-semibold transition-colors cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            New workflow
          </button>

          {workflows.length > 3 && (
            <div className="relative">
              <Search className="h-3.5 w-3.5 text-[#4A5C68] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={flowSearch}
                onChange={(e) => setFlowSearch(e.target.value)}
                placeholder="Filter workflows..."
                className="w-full bg-[#F7F9FB] border border-[#C3CED6] focus:border-[#101418] focus:outline-none rounded-none pl-8 pr-3 py-1.5 text-xs text-[#243038] placeholder:text-[#8FA3AE]"
              />
            </div>
          )}

          <div className="flex-1 min-w-0 overflow-y-auto overflow-x-hidden space-y-1.5">
            {filteredWorkflows.length === 0 ? (
              <p className="text-xs text-[#4A5C68] text-center py-8">
                {workflows.length === 0
                  ? "No saved workflows yet."
                  : "No workflows match your filter."}
              </p>
            ) : (
              filteredWorkflows.map((wf) => {
                const active = wf.id === activeWorkflowId;
                const isLive = wf.status === "deployed";
                return (
                  <div
                    key={wf.id}
                    className={`group p-3 rounded-none border transition-all ${
                      active
                        ? "bg-[#C2410C]/10 border-[#C2410C]"
                        : "bg-[#E7EEF2] border-[#C3CED6] hover:bg-[#DDE6EC] hover:border-[#101418]"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => onSelectWorkflow(wf)}
                        className="text-left min-w-0 flex-1 cursor-pointer"
                      >
                        <div className="flex items-center gap-2">
                          <span
                            className={`h-1.5 w-1.5 rounded-none shrink-0 ${
                              isLive ? "bg-emerald-400" : "bg-zinc-600"
                            }`}
                          />
                          <p className="text-xs font-medium text-[#101418] truncate">
                            {wf.name}
                          </p>
                        </div>
                        {wf.description && (
                          <p className="mt-1 pl-3.5 text-xs text-[#4A5C68] truncate">
                            {wf.description}
                          </p>
                        )}
                        <div className="flex items-center gap-2 mt-1.5 pl-3.5 text-xs text-[#4A5C68]">
                          <span className="font-mono">v{wf.version}</span>
                          <span>·</span>
                          <span className={isLive ? "text-[#14532D]" : "text-[#4A5C68]"}>
                            {isLive
                              ? `Live v${wf.deployed_version ?? wf.version}`
                              : "Draft"}
                          </span>
                          {wf.trigger_cron && (
                            <span className="inline-flex items-center gap-1 text-xs font-mono text-[#7A3412] bg-amber-500/10 px-1.5 py-0.2 rounded">
                              <Clock className="h-2.5 w-2.5" />
                              {wf.trigger_cron}
                            </span>
                          )}
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (interactionLocked) {
                            onLocked?.();
                            return;
                          }
                          setConfirmDeleteId((cur) => (cur === wf.id ? null : wf.id));
                        }}
                        className="opacity-0 group-hover:opacity-100 focus:opacity-100 text-[#4A5C68] hover:text-[#9F1239] p-1 rounded-none hover:bg-rose-500/10 transition-all cursor-pointer"
                        title="Delete workflow"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    {confirmDeleteId === wf.id && (
                      <div className="mt-2.5 flex items-center justify-between gap-2 rounded-none bg-rose-500/10 border border-rose-500/20 px-2 py-1.5">
                        <p className="text-xs text-[#7F1D1D] leading-snug">
                          Delete this flow
                          {isLive ? " and its function" : ""}?
                        </p>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="text-xs text-[#243038] hover:text-[#101418] px-1.5 py-0.5 cursor-pointer"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setConfirmDeleteId(null);
                              onDeleteWorkflow(wf);
                            }}
                            className="text-xs font-semibold text-[#7F1D1D] bg-rose-500/30 hover:bg-rose-500/45 px-2 py-0.5 rounded-none cursor-pointer"
                          >
                            Delete
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </aside>
  );
}
