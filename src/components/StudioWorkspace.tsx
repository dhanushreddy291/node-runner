"use client";

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  addEdge,
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  useEdgesState,
  useNodesState,
  useReactFlow,
  type Connection,
  type Edge,
  type Node,
} from "@xyflow/react";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  Database,
  GitBranch,
  KeyRound,
  LayoutGrid,
  Loader2,
  LogOut,
  Maximize2,
  PanelLeftOpen,
  PanelRightOpen,
  Play,
  Plus,
  Redo2,
  Rocket,
  Save,
  Undo2,
  Workflow,
} from "lucide-react";
import { autoLayoutWorkflow } from "@/lib/ai-generator";
import { DEMO_DISPLAY_SESSION, DEMO_WORKFLOW_RECORD, HN_DEMO_WORKFLOW } from "@/lib/demo-workflow";
import {
  DEFAULT_AI_MODEL,
  defaultConfigForType,
  extractNodeSecretKeys,
  extractWorkflowSecrets,
  makeFunctionSlug,
  STARTER_WORKFLOW,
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
import { LeftSidebar } from "./LeftSidebar";
import { NewFlowDialog } from "./NewFlowDialog";
import { RightInspector, type InspectorTab } from "./RightInspector";
import {
  SecretsPromptModal,
  type SecretsModalReason,
} from "./SecretsPromptModal";
import { ConfirmDialog } from "./ConfirmDialog";
import { NodeIcon, WorkflowNodeCard, type CanvasNodeData } from "./WorkflowNodeCard";
import {
  NODE_CATALOG,
  NODE_META_MAP,
  type AiGatewaySession,
  type ChatMessage,
  type ConnectedBranch,
  type NeonSession,
} from "./types";
import type { TableSchemaSummary } from "@/lib/user-db";

interface StudioWorkspaceProps {
  session?: NeonSession | null;
  initialWorkflows: WorkflowRecord[];
  onDisconnect: () => void;
  onSwitchProject: () => void;
  demoMode?: boolean;
  onRequestConnect?: () => void;
}

const nodeTypes = {
  workflowNode: WorkflowNodeCard,
};

function toFlowNodes(
  def: WorkflowDefinition,
  runMap: Map<string, NodeExecutionResult>,
  secretValues: Record<string, string> = {},
): Node<CanvasNodeData>[] {
  return def.nodes.map((n) => {
    const missingSecretKeys = extractNodeSecretKeys(n).filter(
      (k) => !secretValues[k]?.trim(),
    );
    return {
      id: n.id,
      type: "workflowNode",
      position: n.position,
      data: {
        nodeType: n.type,
        label: n.label,
        config: n.config,
        lastRun: runMap.get(n.id),
        missingSecretKeys,
      },
    };
  });
}

function edgeVisuals(sourceHandle?: string | null) {
  return {
    style: {
      stroke:
        sourceHandle === "true"
          ? "#101418"
          : sourceHandle === "false"
            ? "#C2410C"
            : "#3A4C58",
    },
    labelStyle: { fill: "#243038", fontSize: 13, fontWeight: 500 },
    labelBgStyle: { fill: "#F7F9FB", fillOpacity: 1 },
    labelBgPadding: [6, 3] as [number, number],
    labelBgBorderRadius: 0,
  };
}

function toFlowEdges(def: WorkflowDefinition): Edge[] {
  return def.edges.map((e) => ({
    id: e.id,
    source: e.source,
    target: e.target,
    sourceHandle: e.sourceHandle ?? undefined,
    targetHandle: e.targetHandle ?? undefined,
    label: e.label ?? undefined,
    animated: true,
    ...edgeVisuals(e.sourceHandle),
  }));
}

/**
 * Client-side placeholder id used for optimistic workflow creation.
 * Replaced with the real Neon row id once the create request resolves.
 */
function isTempWorkflowId(id: string | null | undefined): boolean {
  return typeof id === "string" && id.startsWith("temp_");
}

interface ExperimentLink {
  experiment: ConnectedBranch;
  parent: ConnectedBranch;
  expiresAt: string | null;
}

interface BranchInitPayload {
  databaseName: string;
  roleName: string;
  workflows: WorkflowRecord[];
  tables: TableSchemaSummary[];
  aiGateway: AiGatewaySession | null;
  aiGatewayError: string | null;
}

type BranchDialog = "create" | "promote" | "discard";

function experimentStorageKey(projectId: string): string {
  return `noderunner_experiment_${projectId}`;
}

function isExperimentLink(value: unknown): value is ExperimentLink {
  if (!value || typeof value !== "object") return false;
  const link = value as ExperimentLink;
  return Boolean(link.experiment?.id && link.parent?.id);
}

function readExperimentLinks(projectId: string): ExperimentLink[] {
  try {
    const raw = window.sessionStorage.getItem(experimentStorageKey(projectId));
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed.filter(isExperimentLink);
    return isExperimentLink(parsed) ? [parsed] : [];
  } catch {
    return [];
  }
}

function writeExperimentLinks(projectId: string, links: ExperimentLink[]) {
  try {
    const key = experimentStorageKey(projectId);
    if (links.length === 0) window.sessionStorage.removeItem(key);
    else window.sessionStorage.setItem(key, JSON.stringify(links));
  } catch {
    // sessionStorage unavailable
  }
}

function sortBranches(branches: ConnectedBranch[]): ConnectedBranch[] {
  return [...branches].sort((a, b) => {
    if (a.default !== b.default) return a.default ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
}

/** Drop links whose branches are gone, and pick up exp-* branches from the project. */
function reconcileExperiments(
  current: ExperimentLink[],
  storedIds: Set<string>,
  branches: ConnectedBranch[],
): ExperimentLink[] {
  const byId = new Map(branches.map((branch) => [branch.id, branch]));
  const kept: ExperimentLink[] = [];
  const seen = new Set<string>();

  for (const link of current) {
    const experiment = byId.get(link.experiment.id);
    const parent = byId.get(link.parent.id);
    if (experiment && parent) {
      kept.push({
        experiment: { ...link.experiment, ...experiment },
        parent: { ...link.parent, ...parent },
        expiresAt: experiment.expires_at ?? link.expiresAt,
      });
      seen.add(experiment.id);
      continue;
    }
    // Created while this list was in flight. A stored link missing from Neon is gone.
    if (!storedIds.has(link.experiment.id)) {
      kept.push(link);
      seen.add(link.experiment.id);
    }
  }

  for (const branch of branches) {
    if (seen.has(branch.id) || !branch.name.startsWith("exp-") || !branch.parent_id) continue;
    const parent = byId.get(branch.parent_id);
    if (!parent) continue;
    kept.push({
      experiment: branch,
      parent,
      expiresAt: branch.expires_at ?? null,
    });
  }

  return kept;
}

function readBranchSecrets(projectId: string, branchId: string): Record<string, string> {
  try {
    const raw = window.sessionStorage.getItem(`noderunner_secrets_${projectId}_${branchId}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object") return parsed as Record<string, string>;
  } catch {
    // sessionStorage unavailable
  }
  return {};
}

function expiryPhrase(iso: string | null): string | null {
  if (!iso) return null;
  const when = new Date(iso).getTime();
  if (Number.isNaN(when)) return null;
  const days = Math.max(1, Math.round((when - Date.now()) / 86_400_000));
  return days === 1 ? "1 day" : `${days} days`;
}

const HISTORY_LIMIT = 60;

interface CanvasSnapshot {
  nodes: Node<CanvasNodeData>[];
  edges: Edge[];
}

function cloneSnapshot(
  nodes: Node<CanvasNodeData>[],
  edges: Edge[],
): CanvasSnapshot {
  return JSON.parse(JSON.stringify({ nodes, edges })) as CanvasSnapshot;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.tagName === "INPUT" ||
    target.tagName === "TEXTAREA" ||
    target.tagName === "SELECT" ||
    target.isContentEditable
  );
}

function makeNodeId(type: string, existing: Set<string>): string {
  const prefix = type.split("_")[0] || "node";
  let id = "";
  do {
    id = `${prefix}_${Math.random().toString(36).slice(2, 6)}`;
  } while (existing.has(id));
  return id;
}

function makeOptimisticWorkflowRecord(
  name: string,
  description: string,
  definition: WorkflowDefinition,
): WorkflowRecord {
  const tempId = `temp_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
  const nowIso = new Date().toISOString();
  return {
    id: tempId,
    name,
    description,
    slug: makeFunctionSlug(name, tempId),
    definition,
    version: 1,
    deployed_version: null,
    invocation_url: null,
    webhook_secret_hint: null,
    trigger_id: null,
    trigger_cron: null,
    status: "draft",
    created_at: nowIso,
    updated_at: nowIso,
  };
}

function fromFlowState(
  nodes: Node<CanvasNodeData>[],
  edges: Edge[],
  sampleInputText: string,
  declaredSecrets: WorkflowSecretSpec[] = [],
): WorkflowDefinition {
  let sampleInput: Record<string, unknown> | undefined;
  try {
    const parsed = JSON.parse(sampleInputText);
    if (parsed && typeof parsed === "object") sampleInput = parsed;
  } catch {
    sampleInput = undefined;
  }

  const baseDef: WorkflowDefinition = {
    nodes: nodes.map((n) => ({
      id: n.id,
      type: n.data.nodeType,
      label: n.data.label,
      position: { x: Math.round(n.position.x), y: Math.round(n.position.y) },
      config: n.data.config || {},
    })),
    edges: edges.map((e) => ({
      id: e.id,
      source: e.source,
      target: e.target,
      sourceHandle: e.sourceHandle ?? null,
      targetHandle: e.targetHandle ?? null,
      label: typeof e.label === "string" ? e.label : null,
    })),
    sampleInput,
    requiredSecrets: declaredSecrets,
  };

  const mergedSecrets = extractWorkflowSecrets(baseDef);
  return {
    ...baseDef,
    ...(mergedSecrets.length > 0
      ? { requiredSecrets: mergedSecrets }
      : { requiredSecrets: undefined }),
  };
}

function StudioWorkspaceInner({
  session,
  initialWorkflows,
  onDisconnect,
  onSwitchProject,
  demoMode = false,
  onRequestConnect,
}: StudioWorkspaceProps & { session: NeonSession }) {
  const gateRef = useRef({ demo: demoMode, request: onRequestConnect });
  gateRef.current = { demo: demoMode, request: onRequestConnect };
  const deny = () => {
    if (!gateRef.current.demo) return false;
    gateRef.current.request?.();
    return true;
  };

  useLayoutEffect(() => {
    if (window.matchMedia("(max-width: 767px)").matches) {
      setLeftOpen(false);
      setRightOpen(false);
    }
  }, []);

  useEffect(() => {
    const theme = document.querySelector('meta[name="theme-color"]');
    const previous = theme?.getAttribute("content");
    const previousBackground = document.body.style.background;
    theme?.setAttribute("content", "#D5DDE3");
    document.body.style.background = "#D5DDE3";
    return () => {
      if (previous) theme?.setAttribute("content", previous);
      document.body.style.background = previousBackground;
    };
  }, []);

  const reactFlow = useReactFlow();
  const nodesRef = useRef<Node<CanvasNodeData>[]>([]);
  const edgesRef = useRef<Edge[]>([]);
  const pastRef = useRef<CanvasSnapshot[]>([]);
  const futureRef = useRef<CanvasSnapshot[]>([]);
  const applyingHistoryRef = useRef(false);
  const editGestureRef = useRef(false);
  const editGestureTimer = useRef<number | null>(null);
  const dragHistoryPushed = useRef(false);
  const selectedNodeIdRef = useRef<string | null>(null);
  const [historyVersion, setHistoryVersion] = useState(0);
  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(!demoMode);
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const quickAddRef = useRef<HTMLDivElement | null>(null);
  const branchMenuRef = useRef<HTMLDivElement | null>(null);
  const branchMenuPanelRef = useRef<HTMLDivElement | null>(null);

  const [workflows, setWorkflows] = useState<WorkflowRecord[]>(
    demoMode ? [DEMO_WORKFLOW_RECORD] : initialWorkflows,
  );
  const [activeWorkflow, setActiveWorkflow] = useState<WorkflowRecord | null>(
    demoMode ? DEMO_WORKFLOW_RECORD : (initialWorkflows[0] ?? null),
  );
  const [workflowName, setWorkflowName] = useState(
    demoMode
      ? DEMO_WORKFLOW_RECORD.name
      : initialWorkflows[0]?.name || "Welcome Automation",
  );
  const [workflowDescription, setWorkflowDescription] = useState(
    demoMode
      ? DEMO_WORKFLOW_RECORD.description
      : initialWorkflows[0]?.description ||
          "Webhook-triggered Postgres + Neon AI Gateway automation",
  );

  // Mirrors activeWorkflow for async callbacks (post-await) without stale closures
  const activeWorkflowRef = useRef<WorkflowRecord | null>(
    demoMode ? DEMO_WORKFLOW_RECORD : (initialWorkflows[0] ?? null),
  );
  useEffect(() => {
    activeWorkflowRef.current = activeWorkflow;
  }, [activeWorkflow]);

  // New flow dialog + optimistic creation
  const [newFlowOpen, setNewFlowOpen] = useState(false);
  const [creatingFlow, setCreatingFlow] = useState(false);

  const initialDef = demoMode
    ? HN_DEMO_WORKFLOW
    : (initialWorkflows[0]?.definition ?? STARTER_WORKFLOW);
  const [liveSession, setLiveSession] = useState(session);
  const secretsStorageKey = demoMode
    ? "noderunner_secrets_demo_ephemeral"
    : `noderunner_secrets_${liveSession.project.id}_${liveSession.branch.id}`;

  const [secretValues, setSecretValues] = useState<Record<string, string>>(() => {
    if (demoMode) return {};
    try {
      const raw = window.sessionStorage.getItem(secretsStorageKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object")
          return parsed as Record<string, string>;
      }
    } catch {
      // sessionStorage unavailable
    }
    return {};
  });
  const [requiredSecrets, setRequiredSecrets] = useState<WorkflowSecretSpec[]>(
    initialDef.requiredSecrets ?? [],
  );
  const [secretsModal, setSecretsModal] = useState<{
    open: boolean;
    reason: SecretsModalReason;
    pendingTestMode?: "test" | "schedule";
  }>({ open: false, reason: "manage" });

  const [nodes, setNodes, onNodesChange] = useNodesState<Node<CanvasNodeData>>(
    toFlowNodes(initialDef, new Map(), secretValues),
  );
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>(
    toFlowEdges(initialDef),
  );
  nodesRef.current = nodes;
  edgesRef.current = edges;

  // fitView on first paint often runs before node widths exist, so a chain
  // clips at the canvas edge. Refit once the active flow is on screen.
  useEffect(() => {
    const handle = window.setTimeout(() => {
      reactFlow.fitView({ padding: 0.18, duration: 0, maxZoom: 1, minZoom: 0.15 });
    }, 80);
    return () => window.clearTimeout(handle);
  }, [activeWorkflow?.id, reactFlow]);

  const bumpHistory = useCallback(() => {
    setHistoryVersion((v) => v + 1);
  }, []);

  const resetHistory = useCallback(() => {
    pastRef.current = [];
    futureRef.current = [];
    editGestureRef.current = false;
    dragHistoryPushed.current = false;
    bumpHistory();
  }, [bumpHistory]);

  const rememberCanvas = useCallback(() => {
    if (applyingHistoryRef.current) return;
    pastRef.current.push(cloneSnapshot(nodesRef.current, edgesRef.current));
    if (pastRef.current.length > HISTORY_LIMIT) pastRef.current.shift();
    futureRef.current = [];
    bumpHistory();
  }, [bumpHistory]);

  const rememberEditGesture = useCallback(() => {
    if (applyingHistoryRef.current || editGestureRef.current) return;
    rememberCanvas();
    editGestureRef.current = true;
    if (editGestureTimer.current) window.clearTimeout(editGestureTimer.current);
    editGestureTimer.current = window.setTimeout(() => {
      editGestureRef.current = false;
      editGestureTimer.current = null;
    }, 700);
  }, [rememberCanvas]);

  const restoreSnapshot = useCallback(
    (snap: CanvasSnapshot) => {
      applyingHistoryRef.current = true;
      setNodes(snap.nodes);
      setEdges(snap.edges);
      setSelectedNodeId((cur) =>
        cur && snap.nodes.some((n) => n.id === cur)
          ? cur
          : (snap.nodes[0]?.id ?? null),
      );
      if (!gateRef.current.demo) setDirty(true);
      bumpHistory();
      queueMicrotask(() => {
        applyingHistoryRef.current = false;
      });
    },
    [bumpHistory, setEdges, setNodes],
  );

  const undoCanvas = useCallback(() => {
    const prev = pastRef.current.pop();
    if (!prev) return;
    futureRef.current.push(cloneSnapshot(nodesRef.current, edgesRef.current));
    restoreSnapshot(prev);
  }, [restoreSnapshot]);

  const redoCanvas = useCallback(() => {
    const next = futureRef.current.pop();
    if (!next) return;
    pastRef.current.push(cloneSnapshot(nodesRef.current, edgesRef.current));
    restoreSnapshot(next);
  }, [restoreSnapshot]);

  const focusNode = useCallback(
    (position: { x: number; y: number }) => {
      window.setTimeout(() => {
        reactFlow.setCenter(position.x + 150, position.y + 80, {
          zoom: reactFlow.getZoom(),
          duration: 220,
        });
      }, 30);
    },
    [reactFlow],
  );

  const selectCanvasNode = useCallback(
    (id: string) => {
      setSelectedNodeId(id);
      setRightOpen(true);
      setNodes((prev) => prev.map((n) => ({ ...n, selected: n.id === id })));
      const node = nodesRef.current.find((n) => n.id === id);
      if (node) focusNode(node.position);
    },
    [focusNode, setNodes],
  );

  const duplicateNode = useCallback(
    (nodeId?: string) => {
      if (deny()) return;
      const id = nodeId ?? selectedNodeIdRef.current;
      const source = nodesRef.current.find((n) => n.id === id);
      if (!source) return;
      rememberCanvas();
      const newId = makeNodeId(
        source.data.nodeType,
        new Set(nodesRef.current.map((n) => n.id)),
      );
      const copy: Node<CanvasNodeData> = {
        ...source,
        id: newId,
        selected: true,
        position: { x: source.position.x + 40, y: source.position.y + 40 },
        data: {
          ...source.data,
          label: source.data.label.endsWith(" copy")
            ? source.data.label
            : `${source.data.label} copy`,
          lastRun: undefined,
          config: JSON.parse(JSON.stringify(source.data.config || {})),
        },
      };
      setNodes((prev) => [
        ...prev.map((n) => ({ ...n, selected: false })),
        copy,
      ]);
      setSelectedNodeId(newId);
      setInspectorTab("config");
      setRightOpen(true);
      setDirty(true);
      focusNode(copy.position);
    },
    [focusNode, rememberCanvas, setNodes],
  );

  useEffect(() => {
    return () => {
      if (editGestureTimer.current) window.clearTimeout(editGestureTimer.current);
    };
  }, []);
  const [sampleInputText, setSampleInputText] = useState(
    JSON.stringify(initialDef.sampleInput ?? STARTER_WORKFLOW.sampleInput, null, 2),
  );
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(
    initialDef.nodes[0]?.id ?? null,
  );
  selectedNodeIdRef.current = selectedNodeId;
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("config");
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<{
    message: string;
    tone: "ok" | "error";
  } | null>(null);
  const [pendingSwitch, setPendingSwitch] = useState<WorkflowRecord | null>(
    null,
  );
  const [pendingLeave, setPendingLeave] = useState<
    null | "disconnect" | "switch"
  >(null);
  const [experiments, setExperiments] = useState<ExperimentLink[]>([]);
  const [branchMenuOpen, setBranchMenuOpen] = useState(false);
  const [branchMenuLeft, setBranchMenuLeft] = useState(0);
  const [projectBranches, setProjectBranches] = useState<ConnectedBranch[] | null>(null);
  const [branchesLoading, setBranchesLoading] = useState(false);
  const [branchesError, setBranchesError] = useState<string | null>(null);
  const [branchDialog, setBranchDialog] = useState<BranchDialog | null>(null);
  const [branchBusy, setBranchBusy] = useState<
    null | "create" | "promote" | "switch" | "discard"
  >(null);
  const [sidebarFocus, setSidebarFocus] = useState<{
    tab: "ai" | "nodes" | "workflows";
    token: number;
  }>({ tab: demoMode ? "nodes" : "ai", token: 0 });

  // AI Builder state
  const defaultModel =
    liveSession.aiGateway?.enabledModels.find((m) => m.id === DEFAULT_AI_MODEL)?.id ||
    liveSession.aiGateway?.enabledModels.find((m) => m.id.includes(DEFAULT_AI_MODEL))
      ?.id ||
    liveSession.aiGateway?.enabledModels.find((m) => m.id.includes("sonnet"))?.id ||
    liveSession.aiGateway?.enabledModels.find((m) => m.id.includes("gpt-5"))?.id ||
    liveSession.aiGateway?.enabledModels[0]?.id ||
    DEFAULT_AI_MODEL;
  const [selectedModel, setSelectedModel] = useState(defaultModel);
  const [chatByWorkflow, setChatByWorkflow] = useState<
    Record<string, ChatMessage[]>
  >({});
  const chatByWorkflowRef = useRef(chatByWorkflow);
  chatByWorkflowRef.current = chatByWorkflow;
  const activeChatKey = activeWorkflow?.id ?? "__draft__";
  const chatMessages = chatByWorkflow[activeChatKey] ?? [];
  const [aiGenerating, setAiGenerating] = useState(false);
  const [aiTargetId, setAiTargetId] = useState<string | null>(null);

  // Test Runner state
  const [testing, setTesting] = useState(false);
  const [lastTestResult, setLastTestResult] = useState<{
    status: "success" | "error";
    nodeResults: NodeExecutionResult[];
    finalOutput: unknown;
    error: string | null;
    durationMs: number;
  } | null>(null);

  // Deploy state
  const [deploying, setDeploying] = useState(false);
  const [deployError, setDeployError] = useState<string | null>(null);
  const [deployTriggerWarning, setDeployTriggerWarning] = useState<string | null>(
    null,
  );
  const [liveFunction, setLiveFunction] = useState<NeonFunction | null>(null);
  const [lastWebhookSecret, setLastWebhookSecret] = useState<string | null>(null);

  // Versions & History
  const [versions, setVersions] = useState<WorkflowVersionRecord[]>([]);
  const [loadingVersions, setLoadingVersions] = useState(false);
  const [executions, setExecutions] = useState<ExecutionRecord[]>([]);
  const [loadingExecutions, setLoadingExecutions] = useState(false);

  const showToast = useCallback((msg: string, tone: "ok" | "error" = "ok") => {
    setToast({ message: msg, tone });
    setTimeout(
      () => setToast((cur) => (cur?.message === msg ? null : cur)),
      3200,
    );
  }, []);

  const focusSidebar = useCallback((tab: "ai" | "nodes" | "workflows") => {
    setLeftOpen(true);
    setSidebarFocus((prev) => ({ tab, token: prev.token + 1 }));
  }, []);

  // Close quick-add popover on outside click or Escape
  useEffect(() => {
    if (!quickAddOpen) return;
    function handleOutside(e: MouseEvent) {
      if (quickAddRef.current && !quickAddRef.current.contains(e.target as HTMLElement)) {
        setQuickAddOpen(false);
      }
    }
    function handleEsc(e: KeyboardEvent) {
      if (e.key === "Escape") setQuickAddOpen(false);
    }
    window.addEventListener("mousedown", handleOutside);
    window.addEventListener("keydown", handleEsc);
    return () => {
      window.removeEventListener("mousedown", handleOutside);
      window.removeEventListener("keydown", handleEsc);
    };
  }, [quickAddOpen]);

  useEffect(() => {
    if (!branchMenuOpen) return;
    function handleOutside(e: MouseEvent) {
      if (branchMenuRef.current && !branchMenuRef.current.contains(e.target as HTMLElement)) {
        setBranchMenuOpen(false);
      }
    }
    function handleEsc(e: KeyboardEvent) {
      if (e.key === "Escape") setBranchMenuOpen(false);
    }
    window.addEventListener("mousedown", handleOutside);
    window.addEventListener("keydown", handleEsc);
    return () => {
      window.removeEventListener("mousedown", handleOutside);
      window.removeEventListener("keydown", handleEsc);
    };
  }, [branchMenuOpen]);

  useLayoutEffect(() => {
    if (!branchMenuOpen) return;
    function place() {
      const root = branchMenuRef.current;
      const panel = branchMenuPanelRef.current;
      if (!root || !panel) return;
      const parent = root.getBoundingClientRect();
      const pad = 8;
      const width = panel.offsetWidth;
      let left = 0;
      if (parent.left + width > window.innerWidth - pad) {
        left = window.innerWidth - pad - width - parent.left;
      }
      if (parent.left + left < pad) left = pad - parent.left;
      setBranchMenuLeft(Math.round(left));
    }
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [branchMenuOpen]);

  const currentDefinition = useMemo(
    () => fromFlowState(nodes, edges, sampleInputText, requiredSecrets),
    [nodes, edges, sampleInputText, requiredSecrets],
  );

  const workflowSecrets = useMemo(
    () => extractWorkflowSecrets(currentDefinition),
    [currentDefinition],
  );

  const deployedEnvKeys = useMemo(
    () => liveFunction?.current_deployment?.environment ?? [],
    [liveFunction],
  );

  const missingLocalSecrets = useMemo(
    () => workflowSecrets.filter((s) => s.required && !secretValues[s.key]?.trim()),
    [workflowSecrets, secretValues],
  );

  // True while the flow currently on the canvas is still being created on Neon
  const activeCreating =
    creatingFlow && isTempWorkflowId(activeWorkflow?.id);

  const aiGatewayReady = Boolean(
    liveSession.aiGateway?.enabled && liveSession.aiGateway.enabledModels.length > 0,
  );

  const updateSecretValues = useCallback(
    (next: Record<string, string>) => {
      if (gateRef.current.demo) return;
      setSecretValues(next);
      try {
        window.sessionStorage.setItem(secretsStorageKey, JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      setNodes((prev) =>
        prev.map((n) => {
          const missing = extractNodeSecretKeys({
            id: n.id,
            type: n.data.nodeType,
            label: n.data.label,
            position: n.position,
            config: n.data.config || {},
          }).filter((k) => !next[k]?.trim());
          return {
            ...n,
            data: { ...n.data, missingSecretKeys: missing },
          };
        }),
      );
    },
    [secretsStorageKey, setNodes],
  );

  const selectedNode: WorkflowNode | null = useMemo(() => {
    if (!selectedNodeId) return null;
    return currentDefinition.nodes.find((n) => n.id === selectedNodeId) ?? null;
  }, [currentDefinition.nodes, selectedNodeId]);

  const apiHeaders = useMemo(() => {
    const h: Record<string, string> = {
      "Content-Type": "application/json",
      "x-neon-api-key": liveSession.apiKey,
    };
    if (liveSession.aiGateway?.baseUrl && liveSession.aiGateway?.token) {
      h["x-neon-ai-base-url"] = liveSession.aiGateway.baseUrl;
      h["x-neon-ai-token"] = liveSession.aiGateway.token;
    }
    return h;
  }, [liveSession.apiKey, liveSession.aiGateway]);

  // Auto-create starter workflow on first launch if branch has zero workflows.
  // Optimistic: claim the canvas immediately, then swap in the real Neon row.
  // The timer survives React Strict Mode's extra setup/cleanup, which was
  // cancelling the only create and leaving the canvas on a temp_ id forever.
  // Runs once for the branch the studio opened on, so a later experiment switch
  // does not insert another welcome workflow.
  const starterCreated = useRef(false);
  const pendingCreatesRef = useRef(new Map<string, Promise<WorkflowRecord | null>>());
  useEffect(() => {
    if (demoMode || initialWorkflows.length > 0) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (cancelled || starterCreated.current) return;
      starterCreated.current = true;
      const optimistic = makeOptimisticWorkflowRecord(
        "Welcome Automation",
        "Webhook-triggered Postgres + Neon AI Gateway automation",
        STARTER_WORKFLOW,
      );
      setWorkflows([optimistic]);
      setActiveWorkflow(optimistic);
      const task = (async (): Promise<WorkflowRecord | null> => {
        try {
          const res = await fetch("/api/workflows", {
            method: "POST",
            headers: apiHeaders,
            body: JSON.stringify({
              action: "create",
              projectId: liveSession.project.id,
              branchId: liveSession.branch.id,
              name: "Welcome Automation",
              description: "Webhook-triggered Postgres + Neon AI Gateway automation",
              definition: STARTER_WORKFLOW,
              summary: "Starter workflow",
            }),
          });
          const data = await res.json();
          if (!res.ok || !data.workflow) throw new Error(data.error || "Create failed");
          const wf: WorkflowRecord = data.workflow;
          setWorkflows((prev) => [wf, ...prev.filter((w) => w.id !== optimistic.id)]);
          setActiveWorkflow((prev) => (prev?.id === optimistic.id ? wf : prev));
          return wf;
        } catch {
          setWorkflows((prev) => prev.filter((w) => w.id !== optimistic.id));
          setActiveWorkflow((prev) => (prev?.id === optimistic.id ? null : prev));
          return null;
        }
      })();
      pendingCreatesRef.current.set(optimistic.id, task);
      void task.finally(() => {
        if (pendingCreatesRef.current.get(optimistic.id) === task) {
          pendingCreatesRef.current.delete(optimistic.id);
        }
      });
    }, 0);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [demoMode, initialWorkflows.length, apiHeaders, liveSession.project.id, liveSession.branch.id]);

  const loadProjectBranches = useCallback(async () => {
    setBranchesLoading(true);
    setBranchesError(null);
    try {
      const res = await fetch("/api/neon/branches", {
        method: "POST",
        headers: apiHeaders,
        body: JSON.stringify({ projectId: liveSession.project.id }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not list branches");
      const branches = (data.branches || []) as ConnectedBranch[];
      setProjectBranches(branches);
      const storedIds = new Set(
        readExperimentLinks(liveSession.project.id).map((link) => link.experiment.id),
      );
      setExperiments((current) => {
        const next = reconcileExperiments(current, storedIds, branches);
        writeExperimentLinks(liveSession.project.id, next);
        return next;
      });
    } catch (err) {
      setBranchesError(err instanceof Error ? err.message : "Could not list branches");
    } finally {
      setBranchesLoading(false);
    }
  }, [apiHeaders, liveSession.project.id]);

  useEffect(() => {
    if (demoMode) return;
    const stored = readExperimentLinks(session.project.id);
    const storedIds = new Set(stored.map((link) => link.experiment.id));
    setExperiments((current) => (current.length > 0 ? current : stored));
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/neon/branches", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-neon-api-key": session.apiKey,
          },
          body: JSON.stringify({ projectId: session.project.id }),
        });
        const data = await res.json();
        if (!res.ok || cancelled) return;
        const branches = (data.branches || []) as ConnectedBranch[];
        if (cancelled) return;
        setProjectBranches((prev) => {
          if (!prev) return branches;
          const incoming = new Map(branches.map((branch) => [branch.id, branch]));
          for (const branch of prev) {
            if (!incoming.has(branch.id)) incoming.set(branch.id, branch);
          }
          return sortBranches([...incoming.values()]);
        });
        setExperiments((current) => {
          const next = reconcileExperiments(current.length > 0 ? current : stored, storedIds, branches);
          writeExperimentLinks(session.project.id, next);
          return next;
        });
      } catch {
        // The open branch still works. The menu retries when it is opened.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [demoMode, session.apiKey, session.branch.id, session.project.id]);

  useEffect(() => {
    if (!branchMenuOpen || demoMode) return;
    void loadProjectBranches();
  }, [branchMenuOpen, demoMode, loadProjectBranches]);

  const fetchVersions = useCallback(
    async (wfId?: string) => {
      if (gateRef.current.demo) return;
      const id = wfId || activeWorkflow?.id;
      if (!id) return;
      setLoadingVersions(true);
      try {
        const res = await fetch("/api/workflows", {
          method: "POST",
          headers: apiHeaders,
          body: JSON.stringify({
            action: "versions",
            projectId: liveSession.project.id,
            branchId: liveSession.branch.id,
            workflowId: id,
          }),
        });
        const data = await res.json();
        if (res.ok) setVersions(data.versions || []);
      } finally {
        setLoadingVersions(false);
      }
    },
    [activeWorkflow?.id, apiHeaders, liveSession.project.id, liveSession.branch.id],
  );

  const fetchExecutions = useCallback(
    async (wfId?: string) => {
      if (gateRef.current.demo) return;
      const id = wfId || activeWorkflow?.id;
      if (!id) return;
      setLoadingExecutions(true);
      try {
        const res = await fetch("/api/workflows", {
          method: "POST",
          headers: apiHeaders,
          body: JSON.stringify({
            action: "executions",
            projectId: liveSession.project.id,
            branchId: liveSession.branch.id,
            workflowId: id,
          }),
        });
        const data = await res.json();
        if (res.ok) setExecutions(data.executions || []);
      } finally {
        setLoadingExecutions(false);
      }
    },
    [activeWorkflow?.id, apiHeaders, liveSession.project.id, liveSession.branch.id],
  );

  const fetchDeployStatus = useCallback(
    async (slugOverride?: string) => {
      if (gateRef.current.demo) return;
      const slug = slugOverride || activeWorkflow?.slug;
      if (!slug) return;
      try {
        const res = await fetch("/api/workflows/deploy-status", {
          method: "POST",
          headers: apiHeaders,
          body: JSON.stringify({
            projectId: liveSession.project.id,
            branchId: liveSession.branch.id,
            slug,
          }),
        });
        const data = await res.json();
        if (res.ok && data.functionInfo) {
          setLiveFunction(data.functionInfo);
        }
      } catch {
        // ignore transient polling failures
      }
    },
    [activeWorkflow?.slug, apiHeaders, liveSession.project.id, liveSession.branch.id],
  );

  useEffect(() => {
    if (demoMode || !activeWorkflow?.id) return;
    fetchVersions(activeWorkflow.id);
    fetchExecutions(activeWorkflow.id);
    if (activeWorkflow.invocation_url) {
      fetchDeployStatus(activeWorkflow.slug);
    } else {
      setLiveFunction(null);
    }
  }, [
    activeWorkflow?.id,
    activeWorkflow?.slug,
    activeWorkflow?.invocation_url,
    demoMode,
    fetchVersions,
    fetchExecutions,
    fetchDeployStatus,
  ]);

  useEffect(() => {
    const status = liveFunction?.current_deployment?.status;
    if (status !== "pending" && status !== "building") return;
    const timer = setInterval(() => {
      fetchDeployStatus();
    }, 3000);
    return () => clearInterval(timer);
  }, [liveFunction?.current_deployment?.status, fetchDeployStatus]);

  function loadWorkflowIntoCanvas(
    def: WorkflowDefinition,
    runResults?: NodeExecutionResult[],
    overrideSecrets?: Record<string, string>,
    recordHistory = false,
  ) {
    if (recordHistory) rememberCanvas();
    else resetHistory();
    const map = new Map<string, NodeExecutionResult>();
    for (const r of runResults || []) map.set(r.nodeId, r);
    setRequiredSecrets(extractWorkflowSecrets(def));
    setNodes(toFlowNodes(def, map, overrideSecrets ?? secretValues));
    setEdges(toFlowEdges(def));
    if (def.sampleInput) {
      setSampleInputText(JSON.stringify(def.sampleInput, null, 2));
    }
    setTimeout(() => {
      reactFlow.fitView({ padding: 0.24, duration: 280 });
    }, 40);
  }

  function selectWorkflowNow(wf: WorkflowRecord) {
    setActiveWorkflow(wf);
    setWorkflowName(wf.name);
    setWorkflowDescription(wf.description);
    setLastTestResult(null);
    setLastWebhookSecret(null);
    setDeployError(null);
    setDeployTriggerWarning(null);
    loadWorkflowIntoCanvas(wf.definition);
    setSelectedNodeId(wf.definition.nodes[0]?.id ?? null);
    setDirty(false);
  }

  function handleSelectWorkflow(wf: WorkflowRecord) {
    if (dirty) {
      setPendingSwitch(wf);
      return;
    }
    selectWorkflowNow(wf);
  }

  const handleSave = useCallback(
    async (
      summary?: string,
      overrideDef?: WorkflowDefinition,
      overrideName?: string,
      overrideDescription?: string,
      targetWorkflow?: WorkflowRecord,
    ) => {
      if (deny()) return null;
      const incoming = targetWorkflow ?? activeWorkflow;
      const tempId = incoming && isTempWorkflowId(incoming.id) ? incoming.id : null;
      let base = incoming ?? null;
      if (tempId) {
        const pending = pendingCreatesRef.current.get(tempId);
        const created = pending ? await pending : null;
        if (created) base = created;
      }
      if (deny()) return null;
      setSaving(true);
      try {
        const defToSave = overrideDef ?? currentDefinition;
        const nameToSave = overrideName ?? workflowName;
        const descriptionToSave = overrideDescription ?? workflowDescription;

        const persistExisting = Boolean(base && !isTempWorkflowId(base.id));
        const payload = persistExisting
          ? {
              action: "save",
              projectId: liveSession.project.id,
              branchId: liveSession.branch.id,
              workflowId: base!.id,
              name: nameToSave,
              description: descriptionToSave,
              definition: defToSave,
              summary: summary || "Updated in visual editor",
            }
          : {
              action: "create",
              projectId: liveSession.project.id,
              branchId: liveSession.branch.id,
              name: nameToSave,
              description: descriptionToSave,
              definition: defToSave,
              summary: summary || "Initial version",
            };

        const res = await fetch("/api/workflows", {
          method: "POST",
          headers: apiHeaders,
          body: JSON.stringify(payload),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Save failed");

        const saved: WorkflowRecord = data.workflow;
        // Only move the active flow / clear dirty if the saved flow is the one
        // on the canvas (an AI build for another flow must not yank the user).
        const activeId = activeWorkflowRef.current?.id;
        const savedIsActive = !activeId || activeId === saved.id || activeId === tempId;
        setActiveWorkflow((prev) =>
          !prev || prev.id === saved.id || prev.id === tempId ? saved : prev,
        );
        setWorkflows((prev) => {
          const withoutTemp = tempId ? prev.filter((w) => w.id !== tempId) : prev;
          const exists = withoutTemp.some((w) => w.id === saved.id);
          return exists
            ? withoutTemp.map((w) => (w.id === saved.id ? saved : w))
            : [saved, ...withoutTemp];
        });
        if (savedIsActive) setDirty(false);
        showToast(`Saved v${saved.version}`);
        fetchVersions(saved.id);
        return saved;
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Failed to save", "error");
        return null;
      } finally {
        setSaving(false);
      }
    },
    [
      activeWorkflow,
      apiHeaders,
      currentDefinition,
      fetchVersions,
      liveSession.branch.id,
      liveSession.project.id,
      showToast,
      workflowDescription,
      workflowName,
    ],
  );

  function rememberExperiment(link: ExperimentLink) {
    setExperiments((prev) => {
      const next = [...prev.filter((item) => item.experiment.id !== link.experiment.id), link];
      writeExperimentLinks(liveSession.project.id, next);
      return next;
    });
    setProjectBranches((prev) => {
      if (!prev) return [link.experiment];
      if (prev.some((branch) => branch.id === link.experiment.id)) {
        return prev.map((branch) => (branch.id === link.experiment.id ? link.experiment : branch));
      }
      return sortBranches([...prev, link.experiment]);
    });
  }

  function forgetExperiment(experimentId: string) {
    setExperiments((prev) => {
      const next = prev.filter((item) => item.experiment.id !== experimentId);
      writeExperimentLinks(liveSession.project.id, next);
      return next;
    });
    setProjectBranches((prev) => prev?.filter((branch) => branch.id !== experimentId) ?? prev);
  }

  function adoptBranch(
    branch: ConnectedBranch,
    init: BranchInitPayload,
    preferWorkflowId: string | null,
  ) {
    const secrets = readBranchSecrets(liveSession.project.id, branch.id);
    setSecretValues(secrets);
    setLiveSession((prev) => ({
      ...prev,
      branch,
      databaseName: init.databaseName,
      roleName: init.roleName,
      tables: init.tables || [],
      aiGateway: init.aiGateway,
      aiGatewayError: init.aiGatewayError,
    }));
    const models = init.aiGateway?.enabledModels ?? [];
    if (models.length > 0 && !models.some((model) => model.id === selectedModel)) {
      setSelectedModel(models[0].id);
    }
    const list = init.workflows || [];
    setWorkflows(list);
    setVersions([]);
    setExecutions([]);
    setLiveFunction(null);
    const next =
      (preferWorkflowId && list.find((w) => w.id === preferWorkflowId)) || list[0] || null;
    if (!next) {
      setActiveWorkflow(null);
      setDirty(false);
      return;
    }
    setActiveWorkflow(next);
    setWorkflowName(next.name);
    setWorkflowDescription(next.description);
    setLastTestResult(null);
    setLastWebhookSecret(null);
    setDeployError(null);
    setDeployTriggerWarning(null);
    loadWorkflowIntoCanvas(next.definition, undefined, secrets);
    setSelectedNodeId(next.definition.nodes[0]?.id ?? null);
    setDirty(false);
  }

  async function initBranch(branchId: string): Promise<BranchInitPayload> {
    const res = await fetch("/api/neon/init-branch", {
      method: "POST",
      headers: apiHeaders,
      body: JSON.stringify({
        projectId: liveSession.project.id,
        branchId,
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Failed to open branch");
    return data as BranchInitPayload;
  }

  async function persistCanvas(): Promise<WorkflowRecord | null> {
    if (!dirty) return activeWorkflowRef.current;
    return handleSave("Saved before switching branch");
  }

  async function openBranch(target: ConnectedBranch) {
    if (branchBusy) return;
    setBranchBusy("switch");
    try {
      const persisted = await persistCanvas();
      if (dirty && !persisted) return;
      const init = await initBranch(target.id);
      adoptBranch(target, init, persisted?.id ?? activeWorkflowRef.current?.id ?? null);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Could not open that branch";
      if (/not found|does not exist/i.test(message)) forgetExperiment(target.id);
      showToast(message, "error");
    } finally {
      setBranchBusy(null);
    }
  }

  async function handleCreateExperiment() {
    if (deny() || branchBusy) return;
    setBranchDialog(null);
    setBranchBusy("create");
    try {
      const persisted = await persistCanvas();
      if (dirty && !persisted) return;
      const parent = liveSession.branch;
      const res = await fetch("/api/neon/experiments", {
        method: "POST",
        headers: apiHeaders,
        body: JSON.stringify({
          action: "create",
          projectId: liveSession.project.id,
          parentBranchId: parent.id,
          workflowName,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not create the experiment branch");
      const created = data.branch as ConnectedBranch;
      const init = await initBranch(created.id);
      const link: ExperimentLink = {
        experiment: created,
        parent,
        expiresAt: (data.expiresAt as string | null) ?? created.expires_at ?? null,
      };
      rememberExperiment(link);
      adoptBranch(created, init, persisted?.id ?? activeWorkflowRef.current?.id ?? null);
      showToast(
        link.expiresAt
          ? `Experiment ${created.name} is ready`
          : `Experiment ${created.name} is ready. It stays until you delete it`,
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not create the experiment", "error");
    } finally {
      setBranchBusy(null);
    }
  }

  async function handlePromote() {
    const link = experiments.find((item) => item.experiment.id === liveSession.branch.id);
    if (deny() || branchBusy || !link) return;
    setBranchDialog(null);
    setBranchBusy("promote");
    try {
      const saved = await persistCanvas();
      if (!saved || isTempWorkflowId(saved.id)) {
        if (!dirty) showToast("Save a workflow before promoting it", "error");
        return;
      }
      const extraEnv: Record<string, string> = {};
      for (const [key, value] of Object.entries(secretValues)) {
        if (value.trim()) extraEnv[key] = value.trim();
      }
      const res = await fetch("/api/workflows/promote", {
        method: "POST",
        headers: apiHeaders,
        body: JSON.stringify({
          projectId: liveSession.project.id,
          sourceBranchId: liveSession.branch.id,
          targetBranchId: link.parent.id,
          workflowId: saved.id,
          name: workflowName,
          description: workflowDescription,
          definition: currentDefinition,
          ...(Object.keys(extraEnv).length > 0 ? { extraEnv } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Promote failed");
      if (data.webhookSecret) setLastWebhookSecret(data.webhookSecret);
      if (data.triggerWarning) setDeployTriggerWarning(data.triggerWarning);
      const keptKeys = data.preservedEnvironment ? " Existing keys on that branch stayed." : "";
      showToast(`Promoted "${workflowName}" to ${link.parent.name}.${keptKeys}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Promote failed", "error");
    } finally {
      setBranchBusy(null);
    }
  }

  async function handleDiscardExperiment() {
    const link = experiments.find((item) => item.experiment.id === liveSession.branch.id);
    if (deny() || branchBusy || !link) return;
    setBranchDialog(null);
    setBranchBusy("discard");
    try {
      const init = await initBranch(link.parent.id);
      adoptBranch(link.parent, init, activeWorkflowRef.current?.id ?? null);
      const res = await fetch("/api/neon/experiments", {
        method: "POST",
        headers: apiHeaders,
        body: JSON.stringify({
          action: "delete",
          projectId: liveSession.project.id,
          branchId: link.experiment.id,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not delete the experiment branch");
      forgetExperiment(link.experiment.id);
      showToast(`Deleted ${link.experiment.name}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not delete the experiment", "error");
    } finally {
      setBranchBusy(null);
    }
  }

  // Save, undo, redo, and duplicate. Text fields keep their own undo.
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      const key = e.key.toLowerCase();
      const meta = e.metaKey || e.ctrlKey;
      if (!meta) return;
      if (key === "s") {
        e.preventDefault();
        if (deny()) return;
        if (!saving && !creatingFlow) void handleSave();
        return;
      }
      if (isEditableTarget(e.target)) return;
      if (newFlowOpen || secretsModal.open || pendingSwitch || pendingLeave || branchDialog) return;
      if (key === "z") {
        e.preventDefault();
        if (e.shiftKey) redoCanvas();
        else undoCanvas();
      } else if (key === "y") {
        e.preventDefault();
        redoCanvas();
      } else if (key === "d") {
        e.preventDefault();
        if (deny()) return;
        duplicateNode();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    branchDialog,
    creatingFlow,
    duplicateNode,
    handleSave,
    newFlowOpen,
    pendingLeave,
    pendingSwitch,
    redoCanvas,
    saving,
    secretsModal.open,
    undoCanvas,
  ]);

  // Warn before leaving the page with unsaved canvas edits
  useEffect(() => {
    if (!dirty) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [dirty]);

  async function handleCreateNewWorkflow(
    opts: { name?: string; prompt?: string } = {},
  ) {
    if (deny()) return;
    if (creatingFlow) {
      showToast("Still creating the previous flow — one moment", "error");
      return;
    }
    const prompt = opts.prompt?.trim() || undefined;
    if (prompt && aiGenerating) {
      showToast("The AI builder is still working — try again in a moment", "error");
      return;
    }

    const name = opts.name?.trim() || `Automation ${workflows.length + 1}`;
    const description = prompt
      ? `AI build: ${prompt.slice(0, 160)}`
      : "New Neon workflow";

    const optimistic = makeOptimisticWorkflowRecord(name, description, STARTER_WORKFLOW);
    const previousActive = activeWorkflowRef.current;
    const promptMessage: ChatMessage | null = prompt
      ? {
          id: `m_${Date.now()}`,
          role: "user",
          content: prompt,
          timestamp: new Date().toISOString(),
        }
      : null;

    // Optimistic: the flow appears instantly while Neon inserts the row
    setCreatingFlow(true);
    setWorkflows((prev) => [optimistic, ...prev]);
    selectWorkflowNow(optimistic);

    if (prompt && promptMessage) {
      setChatByWorkflow((prev) => ({
        ...prev,
        [optimistic.id]: [promptMessage],
      }));
      setAiGenerating(true);
      setAiTargetId(optimistic.id);
      focusSidebar("ai");
    }

    try {
      const res = await fetch("/api/workflows", {
        method: "POST",
        headers: apiHeaders,
        body: JSON.stringify({
          action: "create",
          projectId: liveSession.project.id,
          branchId: liveSession.branch.id,
          name,
          description,
          definition: STARTER_WORKFLOW,
          summary: "Created new workflow",
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Create failed");
      const wf: WorkflowRecord = data.workflow;

      // Reconcile: swap the optimistic record for the real one
      setWorkflows((prev) => prev.map((w) => (w.id === optimistic.id ? wf : w)));
      setActiveWorkflow((prev) => (prev?.id === optimistic.id ? wf : prev));
      showToast(`Created "${wf.name}"`);

      // Now that the flow really exists, let the AI builder wire it up
      if (prompt && promptMessage) {
        setChatByWorkflow((prev) => {
          if (!prev[optimistic.id]) return prev;
          const next = { ...prev, [wf.id]: prev[optimistic.id] };
          delete next[optimistic.id];
          return next;
        });
        setAiTargetId(wf.id);
        await runAiGeneration(prompt, [promptMessage], {
          currentName: name,
          currentDescription: description,
          targetWorkflow: wf,
        });
      }
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Failed to create workflow";
      // Roll the optimistic flow back out of the list
      setWorkflows((prev) => prev.filter((w) => w.id !== optimistic.id));
      if (activeWorkflowRef.current?.id === optimistic.id) {
        if (previousActive) {
          selectWorkflowNow(previousActive);
        } else {
          setActiveWorkflow(null);
          setWorkflowName("Untitled Flow");
          setWorkflowDescription("");
          loadWorkflowIntoCanvas({ nodes: [], edges: [] });
        }
      }
      if (prompt) {
        setAiGenerating(false);
        setAiTargetId(null);
        setChatByWorkflow((prev) => {
          const next = { ...prev };
          delete next[optimistic.id];
          if (previousActive) {
            next[previousActive.id] = [
              ...(next[previousActive.id] ?? []),
              {
                id: `m_${Date.now()}_err`,
                role: "assistant",
                content: `Error: ${message}`,
                timestamp: new Date().toISOString(),
              },
            ];
          }
          return next;
        });
      }
      showToast(message, "error");
    } finally {
      setCreatingFlow(false);
    }
  }

  async function handleDeleteWorkflow(wf: WorkflowRecord) {
    if (deny()) return;
    if (isTempWorkflowId(wf.id)) {
      showToast("Still creating this flow — try again in a moment", "error");
      return;
    }
    try {
      const res = await fetch("/api/workflows", {
        method: "POST",
        headers: apiHeaders,
        body: JSON.stringify({
          action: "delete",
          projectId: liveSession.project.id,
          branchId: liveSession.branch.id,
          workflowId: wf.id,
          deleteRemoteFunction: true,
        }),
      });
      if (!res.ok) {
        const d = await res.json();
        throw new Error(d.error || "Delete failed");
      }
      const next = workflows.filter((w) => w.id !== wf.id);
      setWorkflows(next);
      setChatByWorkflow((prev) => {
        if (!prev[wf.id]) return prev;
        const copy = { ...prev };
        delete copy[wf.id];
        return copy;
      });
      if (activeWorkflow?.id === wf.id) {
        if (next[0]) {
          selectWorkflowNow(next[0]);
        } else {
          setActiveWorkflow(null);
          loadWorkflowIntoCanvas(STARTER_WORKFLOW);
        }
      }
      showToast(`Deleted "${wf.name}"`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Delete failed", "error");
    }
  }

  const onConnect = useCallback(
    (connection: Connection) => {
      if (deny()) return;
      rememberCanvas();
      setEdges((eds) =>
        addEdge(
          {
            ...connection,
            animated: true,
            label:
              connection.sourceHandle === "true"
                ? "True"
                : connection.sourceHandle === "false"
                  ? "False"
                  : undefined,
            ...edgeVisuals(connection.sourceHandle),
          },
          eds,
        ),
      );
      setDirty(true);
    },
    [rememberCanvas, setEdges],
  );

  function handleAddNode(
    type: WorkflowNodeType,
    positionOverride?: { x: number; y: number },
  ) {
    if (deny()) return;
    rememberCanvas();
    const id = makeNodeId(type, new Set(nodes.map((n) => n.id)));
    const maxX = nodes.reduce((acc, n) => Math.max(acc, n.position.x), 60);
    const meta = NODE_META_MAP[type];
    const baseConfig = defaultConfigForType(type);
    const config =
      type === "ai_generate" || type === "web_search"
        ? { ...baseConfig, model: selectedModel || DEFAULT_AI_MODEL }
        : baseConfig;
    const position = positionOverride ?? {
      x: maxX + 140,
      y: 180 + (nodes.length % 3) * 55,
    };
    const newNode: Node<CanvasNodeData> = {
      id,
      type: "workflowNode",
      selected: true,
      position,
      data: {
        nodeType: type,
        label: meta.title,
        config,
        missingSecretKeys: [],
      },
    };
    setNodes((prev) => [
      ...prev.map((n) => ({ ...n, selected: false })),
      newNode,
    ]);
    setSelectedNodeId(id);
    setInspectorTab("config");
    setRightOpen(true);
    setQuickAddOpen(false);
    setDirty(true);
    focusNode(position);
  }

  function handleUpdateNode(nodeId: string, patch: Partial<WorkflowNode>) {
    if (deny()) return;
    rememberEditGesture();
    setNodes((prev) =>
      prev.map((n) => {
        if (n.id !== nodeId) return n;
        const nextConfig =
          patch.config !== undefined ? patch.config : n.data.config;
        const missingSecretKeys = extractNodeSecretKeys({
          id: n.id,
          type: n.data.nodeType,
          label: patch.label ?? n.data.label,
          position: n.position,
          config: nextConfig || {},
        }).filter((k) => !secretValues[k]?.trim());
        return {
          ...n,
          data: {
            ...n.data,
            ...(patch.label !== undefined ? { label: patch.label } : {}),
            ...(patch.config !== undefined ? { config: patch.config } : {}),
            missingSecretKeys,
          },
        };
      }),
    );
    setDirty(true);
  }

  function handleDeleteNode(nodeId: string) {
    if (deny()) return;
    rememberCanvas();
    setNodes((prev) => prev.filter((n) => n.id !== nodeId));
    setEdges((prev) =>
      prev.filter((e) => e.source !== nodeId && e.target !== nodeId),
    );
    if (selectedNodeId === nodeId) setSelectedNodeId(null);
    setDirty(true);
  }

  function handleAutoLayout() {
    if (deny()) return;
    rememberCanvas();
    const laidOut = autoLayoutWorkflow(currentDefinition);
    const map = new Map<string, NodeExecutionResult>();
    for (const r of lastTestResult?.nodeResults || []) map.set(r.nodeId, r);
    setNodes(toFlowNodes(laidOut, map, secretValues));
    setDirty(true);
    setTimeout(() => {
      reactFlow.fitView({ padding: 0.24, duration: 280 });
    }, 30);
  }

  /**
   * Core AI builder loop shared by the chat composer and the new-flow dialog.
   * `context` lets callers aim the generation at a freshly created flow and
   * override the workflow sent as "current" (a brand-new flow starts blank).
   */
  async function runAiGeneration(
    prompt: string,
    history: ChatMessage[],
    context: {
      currentWorkflow?: WorkflowDefinition;
      currentName?: string;
      currentDescription?: string;
      targetWorkflow?: WorkflowRecord;
    } = {},
  ) {
    if (deny()) return;
    setAiGenerating(true);
    try {
      const res = await fetch("/api/ai/generate", {
        method: "POST",
        headers: apiHeaders,
        body: JSON.stringify({
          prompt,
          model: selectedModel,
          history: history.map((m) => ({ role: m.role, content: m.content })),
          tables: liveSession.tables,
          currentWorkflow: context.currentWorkflow,
          currentName: context.currentName,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "AI generation failed");

      const detectedSecrets = extractWorkflowSecrets(data.workflow);

      const assistantMsg: ChatMessage = {
        id: `m_${Date.now()}_a`,
        role: "assistant",
        content: data.assistantMessage || "Updated workflow on canvas.",
        timestamp: new Date().toISOString(),
        requiredSecrets: detectedSecrets.length > 0 ? detectedSecrets : undefined,
      };
      const ownerId =
        context.targetWorkflow?.id ?? activeWorkflowRef.current?.id ?? "__draft__";
      setChatByWorkflow((prev) => ({
        ...prev,
        [ownerId]: [...(prev[ownerId] ?? []), assistantMsg],
      }));

      const nextName = data.name || context.currentName || workflowName;
      if (data.name) setWorkflowName(data.name);
      if (data.description) setWorkflowDescription(data.description);
      loadWorkflowIntoCanvas(data.workflow, undefined, undefined, true);
      setSelectedNodeId(data.workflow.nodes[0]?.id ?? null);
      setLastTestResult(null);

      await handleSave(
        `AI: ${prompt.slice(0, 80)}`,
        data.workflow,
        nextName,
        data.description ?? context.currentDescription,
        context.targetWorkflow,
      );

      const missingAfterAi = detectedSecrets.filter(
        (s) => s.required && !secretValues[s.key]?.trim(),
      );
      if (missingAfterAi.length > 0) {
        setSecretsModal({ open: true, reason: "ai" });
      }
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : "AI generation failed";
      const ownerId =
        context.targetWorkflow?.id ?? activeWorkflowRef.current?.id ?? "__draft__";
      setChatByWorkflow((prev) => ({
        ...prev,
        [ownerId]: [
          ...(prev[ownerId] ?? []),
          {
            id: `m_${Date.now()}_err`,
            role: "assistant",
            content: `Error: ${errMsg}`,
            timestamp: new Date().toISOString(),
          },
        ],
      }));
    } finally {
      setAiGenerating(false);
      setAiTargetId(null);
    }
  }

  async function handleSendAiPrompt(prompt: string) {
    if (deny()) return;
    if (aiGenerating) return;
    const owner = activeWorkflowRef.current;
    const ownerId = owner?.id ?? "__draft__";
    const userMsg: ChatMessage = {
      id: `m_${Date.now()}`,
      role: "user",
      content: prompt,
      timestamp: new Date().toISOString(),
    };
    const prior = chatByWorkflowRef.current[ownerId] ?? [];
    const nextHistory = [...prior, userMsg];
    setChatByWorkflow((prev) => ({ ...prev, [ownerId]: nextHistory }));
    setAiTargetId(ownerId);
    await runAiGeneration(prompt, nextHistory, {
      currentWorkflow: currentDefinition,
      currentName: workflowName,
      targetWorkflow: owner ?? undefined,
    });
  }

  async function handleRunTest(
    mode: "test" | "schedule",
    overrideSecrets?: Record<string, string>,
  ) {
    if (deny()) return;
    let workflowForTest = activeWorkflow;
    if (!workflowForTest || isTempWorkflowId(workflowForTest.id)) {
      const saved = await handleSave();
      if (!saved) return;
      workflowForTest = saved;
    }

    const effectiveSecrets = overrideSecrets ?? secretValues;
    const missing = workflowSecrets.filter(
      (s) => s.required && !effectiveSecrets[s.key]?.trim(),
    );
    if (missing.length > 0 && !overrideSecrets) {
      setSecretsModal({ open: true, reason: "test", pendingTestMode: mode });
      return;
    }

    let parsedInput: unknown = {};
    try {
      parsedInput = sampleInputText.trim() ? JSON.parse(sampleInputText) : {};
    } catch {
      showToast("Sample input must be valid JSON", "error");
      return;
    }

    setTesting(true);
    setInspectorTab("test");
    setRightOpen(true);
    try {
      const res = await fetch("/api/workflows/test", {
        method: "POST",
        headers: apiHeaders,
        body: JSON.stringify({
          projectId: liveSession.project.id,
          branchId: liveSession.branch.id,
          workflowId: workflowForTest.id,
          workflowName,
          workflowVersion: workflowForTest.version ?? 1,
          definition: currentDefinition,
          sampleInput: parsedInput,
          mode,
          secrets: effectiveSecrets,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Test run failed");

      setLastTestResult(data.result);
      const map = new Map<string, NodeExecutionResult>();
      for (const r of data.result.nodeResults || []) map.set(r.nodeId, r);
      const failed = (data.result.nodeResults || []).find(
        (r: NodeExecutionResult) => r.status === "error",
      );
      setNodes((prev) =>
        prev.map((n) => ({
          ...n,
          selected: failed ? n.id === failed.nodeId : n.selected,
          data: { ...n.data, lastRun: map.get(n.id) },
        })),
      );
      if (failed) {
        setSelectedNodeId(failed.nodeId);
        const failedNode = nodesRef.current.find((n) => n.id === failed.nodeId);
        if (failedNode) focusNode(failedNode.position);
      }
      if (workflowForTest.id) fetchExecutions(workflowForTest.id);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : "Test execution failed",
        "error",
      );
    } finally {
      setTesting(false);
    }
  }

  async function handleDeploy(overrideSecrets?: Record<string, string>) {
    if (deny()) return;

    const effectiveSecrets = overrideSecrets ?? secretValues;
    const missingForDeploy = workflowSecrets.filter(
      (s) =>
        s.required &&
        !effectiveSecrets[s.key]?.trim() &&
        !deployedEnvKeys.includes(s.key),
    );
    if (missingForDeploy.length > 0 && !overrideSecrets) {
      setSecretsModal({ open: true, reason: "deploy" });
      return;
    }

    setDeploying(true);
    setDeployError(null);
    setDeployTriggerWarning(null);
    setInspectorTab("deploy");
    setRightOpen(true);

    try {
      let wf = activeWorkflow;
      if (!wf || isTempWorkflowId(wf.id)) {
        wf = await handleSave("Initial deploy");
      }
      if (!wf) throw new Error("Could not save workflow before deploy");

      const extraEnv: Record<string, string> = {};
      for (const [k, v] of Object.entries(effectiveSecrets)) {
        if (v && v.trim()) {
          extraEnv[k] = v.trim();
        }
      }

      const res = await fetch("/api/workflows/deploy", {
        method: "POST",
        headers: apiHeaders,
        body: JSON.stringify({
          projectId: liveSession.project.id,
          branchId: liveSession.branch.id,
          workflowId: wf.id,
          name: workflowName,
          description: workflowDescription,
          definition: currentDefinition,
          ...(Object.keys(extraEnv).length > 0 ? { extraEnv } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Deployment failed");

      const updated: WorkflowRecord = data.workflow;
      setActiveWorkflow(updated);
      setWorkflows((prev) => prev.map((w) => (w.id === updated.id ? updated : w)));
      setLiveFunction(data.functionInfo || null);
      if (data.webhookSecret) setLastWebhookSecret(data.webhookSecret);
      if (data.triggerWarning) setDeployTriggerWarning(data.triggerWarning);
      setDirty(false);
      showToast(`Deployed "${updated.slug}" to Neon`);
      fetchVersions(updated.id);
    } catch (err) {
      setDeployError(err instanceof Error ? err.message : "Deployment failed");
    } finally {
      setDeploying(false);
    }
  }

  function handleSaveSecretsModal(
    nextValues: Record<string, string>,
    addedSpecs?: WorkflowSecretSpec[],
  ) {
    const reason = secretsModal.reason;
    const pendingTestMode = secretsModal.pendingTestMode;

    updateSecretValues(nextValues);
    if (addedSpecs && addedSpecs.length > 0) {
      setRequiredSecrets((prev) => {
        const existing = new Set(prev.map((s) => s.key));
        const merged = [...prev];
        for (const s of addedSpecs) {
          if (!existing.has(s.key)) merged.push(s);
        }
        return merged;
      });
    }
    setSecretsModal({ open: false, reason: "manage" });

    if (reason === "test") {
      void handleRunTest(pendingTestMode ?? "test", nextValues);
    } else if (reason === "deploy") {
      void handleDeploy(nextValues);
    } else {
      showToast("Saved API keys to browser session");
    }
  }

  async function handleRestoreVersion(version: number) {
    if (deny()) return;
    if (!activeWorkflow) return;
    try {
      const res = await fetch("/api/workflows", {
        method: "POST",
        headers: apiHeaders,
        body: JSON.stringify({
          action: "restore",
          projectId: liveSession.project.id,
          branchId: liveSession.branch.id,
          workflowId: activeWorkflow.id,
          version,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Restore failed");
      const restored: WorkflowRecord = data.workflow;
      setActiveWorkflow(restored);
      setWorkflows((prev) => prev.map((w) => (w.id === restored.id ? restored : w)));
      loadWorkflowIntoCanvas(restored.definition, undefined, undefined, true);
      setDirty(false);
      showToast(`Restored v${version} as v${restored.version}`);
      fetchVersions(restored.id);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Restore failed", "error");
    }
  }

  function commitDragHistory(dragged: Node<CanvasNodeData>[]) {
    if (!dragHistoryPushed.current) return;
    dragHistoryPushed.current = false;
    const prev = pastRef.current[pastRef.current.length - 1];
    if (!prev) return;
    const before = new Map(prev.nodes.map((n) => [n.id, n.position]));
    const moved = dragged.some((n) => {
      const p = before.get(n.id);
      return !p || p.x !== n.position.x || p.y !== n.position.y;
    });
    if (!moved) {
      pastRef.current.pop();
      setHistoryVersion((v) => v + 1);
    }
  }

  function handleCanvasDrop(e: React.DragEvent) {
    e.preventDefault();
    if (deny()) return;
    const rawType = e.dataTransfer.getData("application/noderunner-node-type");
    if (!rawType || !(rawType in NODE_META_MAP)) return;
    const pos = reactFlow.screenToFlowPosition({
      x: e.clientX,
      y: e.clientY,
    });
    handleAddNode(rawType as WorkflowNodeType, {
      x: Math.round(pos.x - 150),
      y: Math.round(pos.y - 60),
    });
  }

  const currentExperiment =
    experiments.find((item) => item.experiment.id === liveSession.branch.id) ?? null;
  const onExperiment = Boolean(currentExperiment);
  const expiry = currentExperiment ? expiryPhrase(currentExperiment.expiresAt) : null;
  const listedBranches = sortBranches(
    projectBranches?.some((branch) => branch.id === liveSession.branch.id)
      ? (projectBranches ?? [])
      : [liveSession.branch, ...(projectBranches ?? [])],
  );
  const branchDialogCopy =
    branchDialog === "promote" && currentExperiment
      ? {
          title: `Promote to ${currentExperiment.parent.name}`,
          message: `The graph for "${workflowName}" is saved on ${currentExperiment.parent.name} and its function bundle is deployed there. Keys already on ${currentExperiment.parent.name} stay. Rows and table changes that exist only on this branch stay here.${
            liveSession.project.supportedRegion
              ? ""
              : " This region can't run Functions, so the deploy step can fail after the graph is saved."
          }`,
          confirmLabel: "Promote",
          destructive: false,
        }
      : branchDialog === "discard" && currentExperiment
        ? {
            title: "Delete this experiment?",
            message: `This deletes ${currentExperiment.experiment.name} and the edits, deploys, and rows that exist only there. ${currentExperiment.parent.name} is left as it is.`,
            confirmLabel: "Delete branch",
            destructive: true,
          }
        : {
            title: "Try this on a branch",
            message: `Neon copies this backend, including workflows and the rows they use, onto a new branch. Edits, tests, and deploys stay there. ${liveSession.branch.name} stays as it is until you promote a workflow back. The branch expires in 7 days when your project allows it.`,
            confirmLabel: "Create branch",
            destructive: false,
          };

  return (
    <div className="studio h-screen w-screen flex flex-col bg-[#D5DDE3] text-[#101418] overflow-hidden">
      {demoMode && (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-[#2A3842] bg-[#101418] px-4 py-2.5 text-[#E8EEF2]">
          <p className="max-w-[72ch] text-sm leading-snug text-[#C5D2DA]">
            Drag the nodes and click one to read its settings. Connecting, editing, testing, and deploy wait for your Neon key.
          </p>
          <button
            type="button"
            onClick={() => onRequestConnect?.()}
            className="inline-flex min-h-[44px] items-center bg-[#C2410C] px-3 text-sm font-semibold text-white"
          >
            Connect a key
          </button>
        </div>
      )}
      {/* CLEAN TOP BAR */}
      <header className="relative z-20 shrink-0 bg-[#F7F9FB] border-b border-[#C3CED6] px-3 py-1.5 sm:px-4 sm:py-1.5 sm:min-h-14 flex flex-wrap items-center justify-between gap-2">
        {/* Left: Brand & Editable Workflow Name */}
        <div className="flex items-center gap-2 min-w-0 shrink">
          {!leftOpen && (
            <button
              type="button"
              onClick={() => setLeftOpen(true)}
              title="Show sidebar"
              className="p-1.5 rounded-none text-[#4A5C68] hover:text-[#101418] hover:bg-[#DDE6EC] transition-colors cursor-pointer"
            >
              <PanelLeftOpen className="h-4 w-4" />
            </button>
          )}

          <div className="flex items-center gap-2 shrink-0">
            <div className="h-7 w-7 rounded-none bg-[#C2410C]/10 ring-1 ring-[#C2410C]/30 flex items-center justify-center">
              <Workflow className="h-3.5 w-3.5 text-[#C2410C]" />
            </div>
            <span className="font-semibold text-base tracking-tight text-[#101418] hidden 2xl:inline">
              Node Runner
            </span>
          </div>

          <span className="text-[#8FA3AE] hidden 2xl:inline">/</span>

          <input
            type="text"
            value={workflowName}
            readOnly={demoMode}
            onChange={(e) => {
              if (deny()) return;
              setWorkflowName(e.target.value);
              setDirty(true);
            }}
            aria-label="Workflow name"
            className="bg-transparent hover:bg-[#DDE6EC] focus:bg-[#E7EEF2] border border-transparent focus:border-[#101418] focus:outline-none rounded-none px-2 py-1 text-base font-medium text-[#101418] w-24 sm:w-48 min-w-0 max-w-[42vw] transition-colors"
          />

          {demoMode ? (
            <span className="hidden sm:inline-flex items-center px-2 py-0.5 border border-[#C3CED6] text-xs font-medium text-[#4A5C68] shrink-0">
              Demo
            </span>
          ) : activeWorkflow && (
            <span
              className={`hidden sm:inline-flex items-center gap-1.5 text-xs font-medium px-2 py-0.5 rounded-none border shrink-0 ${
                activeCreating
                  ? "bg-sky-500/10 border-sky-500/25 text-[#1E3A4C]"
                  : dirty
                    ? "bg-amber-500/10 border-amber-500/25 text-[#7A3412]"
                    : activeWorkflow.status === "deployed"
                      ? "bg-emerald-500/10 border-emerald-500/25 text-[#14532D]"
                      : "bg-[#E7EEF2] border-[#C3CED6] text-[#4A5C68]"
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-none ${
                  activeCreating
                    ? "bg-sky-400 animate-pulse"
                    : dirty
                      ? "bg-amber-400"
                      : activeWorkflow.status === "deployed"
                        ? "bg-emerald-400"
                        : "bg-zinc-500"
                }`}
              />
              {activeCreating
                ? "Creating…"
                : dirty
                  ? "Unsaved"
                  : activeWorkflow.status === "deployed"
                    ? "Live"
                    : "Draft"}
              <span className="font-mono text-[#4A5C68]">v{activeWorkflow.version}</span>
            </span>
          )}
        </div>

        {/* Center: project and branch menu */}
        <div ref={branchMenuRef} className="relative min-w-0 max-w-[46vw] shrink md:max-w-[34%]">
          <button
            type="button"
            aria-haspopup={demoMode ? undefined : "menu"}
            aria-expanded={demoMode ? undefined : branchMenuOpen}
            onClick={() => {
              if (deny()) return;
              setBranchMenuOpen((open) => !open);
            }}
            title={
              demoMode
                ? "Connect a Neon key to choose a branch"
                : liveSession.isProjectScoped
                  ? "Project-scoped API key · Branches in this project"
                  : "Branches in this project"
            }
            className="inline-flex w-full items-center gap-2 min-w-0 px-2.5 py-1.5 rounded-none bg-[#E7EEF2] hover:bg-[#DDE6EC] border border-[#C3CED6] text-sm text-[#243038] transition-colors cursor-pointer"
          >
            <Database className="h-3.5 w-3.5 text-[#C2410C] shrink-0" />
            <span className="font-medium text-[#101418] truncate min-w-0">
              {demoMode ? "Not connected" : liveSession.project.name}
            </span>
            {!demoMode && (
              <>
                <span className="text-[#3A4C58] shrink-0">/</span>
                <GitBranch className="h-3 w-3 text-[#4A5C68] shrink-0" />
                <span className="font-mono text-xs text-[#243038] truncate min-w-0">
                  {liveSession.branch.name}
                </span>
                <ChevronDown
                  className={`h-3.5 w-3.5 shrink-0 text-[#4A5C68] transition-transform ${
                    branchMenuOpen ? "rotate-180" : ""
                  }`}
                />
              </>
            )}
            {liveSession.isProjectScoped && (
              <span className="ml-0.5 hidden shrink-0 text-xs font-medium px-1.5 py-0.5 rounded-none bg-[#C2410C]/10 text-[#C2410C] border border-[#C2410C]/40 sm:inline">
                Scoped
              </span>
            )}
          </button>
          {branchMenuOpen && !demoMode && (
            <div
              ref={branchMenuPanelRef}
              role="menu"
              aria-label="Branches"
              style={{ left: branchMenuLeft }}
              className="absolute top-full z-30 mt-1 w-[min(22rem,calc(100vw-1rem))] border border-[#C3CED6] bg-[#F7F9FB] shadow-[0_8px_24px_rgba(16,20,24,0.08)]"
            >
              <div className="max-h-80 overflow-y-auto py-1">
                {branchesLoading && projectBranches === null && (
                  <div className="flex items-center gap-2 px-2.5 py-3 text-sm text-[#4A5C68]">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Loading branches
                  </div>
                )}
                {branchesError && (
                  <div className="px-2.5 py-2">
                    <p className="text-sm text-[#7A3412]">{branchesError}</p>
                    <button
                      type="button"
                      onClick={() => void loadProjectBranches()}
                      className="mt-1 text-sm font-medium text-[#101418] underline decoration-[#C3CED6] underline-offset-2 cursor-pointer"
                    >
                      Try again
                    </button>
                  </div>
                )}
                {listedBranches.map((branch) => {
                  const link = experiments.find((item) => item.experiment.id === branch.id);
                  const current = branch.id === liveSession.branch.id;
                  return (
                    <button
                      key={branch.id}
                      type="button"
                      role="menuitem"
                      disabled={branchBusy !== null}
                      onClick={() => {
                        setBranchMenuOpen(false);
                        if (current) return;
                        void openBranch(branch);
                      }}
                      className={`flex w-full items-center gap-2 px-2.5 py-2 text-left hover:bg-[#E7EEF2] disabled:opacity-45 cursor-pointer ${
                        current ? "bg-[#E7EEF2]" : ""
                      }`}
                    >
                      <GitBranch className="h-3.5 w-3.5 shrink-0 text-[#4A5C68]" />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-1.5">
                          <span className="truncate font-mono text-xs text-[#101418]">{branch.name}</span>
                          {branch.default && (
                            <span className="shrink-0 border border-[#C3CED6] px-1 py-px text-[10px] font-medium uppercase tracking-wide text-[#4A5C68]">
                              Default
                            </span>
                          )}
                          {link && (
                            <span className="shrink-0 border border-[#E2C8B4] bg-[#F8EFE6] px-1 py-px text-[10px] font-medium text-[#3A2418]">
                              Experiment
                            </span>
                          )}
                        </span>
                        {link && (
                          <span className="block truncate text-[11px] text-[#4A5C68]">
                            from {link.parent.name}
                          </span>
                        )}
                      </span>
                      {current && <Check className="h-3.5 w-3.5 shrink-0 text-[#101418]" />}
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                role="menuitem"
                disabled={branchBusy !== null || activeCreating}
                onClick={() => {
                  setBranchMenuOpen(false);
                  setBranchDialog("create");
                }}
                className="flex w-full items-center gap-2 border-t border-[#C3CED6] px-2.5 py-2 text-left text-sm font-medium text-[#3A2418] hover:bg-[#F8EFE6] disabled:opacity-45 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                <span className="truncate">New experiment from {liveSession.branch.name}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setBranchMenuOpen(false);
                  if (dirty) setPendingLeave("switch");
                  else onSwitchProject();
                }}
                className="flex w-full items-center gap-2 border-t border-[#C3CED6] px-2.5 py-2 text-left text-sm text-[#243038] hover:bg-[#E7EEF2] cursor-pointer"
              >
                Switch project or key
              </button>
            </div>
          )}
        </div>

        {/* Right: Focused Action Controls */}
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              if (deny()) return;
              setSecretsModal({ open: true, reason: "manage" });
            }}
            title="Manage workflow API keys & secrets"
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-none border text-sm font-medium cursor-pointer transition-colors ${
              missingLocalSecrets.length > 0
                ? "bg-amber-500/15 hover:bg-amber-500/20 border-amber-500/35 text-[#7A3412]"
                : "bg-transparent hover:bg-[#DDE6EC] border-transparent hover:border-[#101418] text-[#243038]"
            }`}
          >
            <KeyRound
              className={`h-3.5 w-3.5 ${
                missingLocalSecrets.length > 0 ? "text-[#7A3412]" : "text-[#4A5C68]"
              }`}
            />
            <span className="hidden sm:inline">Keys</span>
            {missingLocalSecrets.length > 0 && (
              <span className="text-xs font-mono px-1.5 rounded-none bg-amber-400 text-[#101418] font-semibold">
                {missingLocalSecrets.length}
              </span>
            )}
          </button>

          <button
            type="button"
            disabled={saving || activeCreating}
            onClick={() => handleSave()}
            title="Save workflow (⌘S)"
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-none border text-sm font-medium transition-colors cursor-pointer ${
              dirty
                ? "bg-[#E7EEF2] hover:bg-[#DDE6EC] border-[#C3CED6] text-[#101418]"
                : "bg-transparent hover:bg-[#DDE6EC] border-transparent hover:border-[#101418] text-[#243038]"
            }`}
          >
            {saving || activeCreating ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-[#243038]" />
            ) : (
              <Save className="h-3.5 w-3.5 text-[#4A5C68]" />
            )}
            <span className="hidden md:inline">Save</span>
          </button>

          {!demoMode && (
            <button
              type="button"
              disabled={branchBusy !== null || activeCreating}
              onClick={() => setBranchDialog("create")}
              title="Copy this backend to a branch and try changes there"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-none border border-[#E2C8B4] bg-[#F8EFE6] hover:bg-[#F3E4D4] disabled:opacity-45 text-sm font-medium text-[#3A2418] transition-colors cursor-pointer"
            >
              {branchBusy === "create" ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <GitBranch className="h-3.5 w-3.5" />
              )}
              <span className="hidden sm:inline">Experiment</span>
            </button>
          )}

          <button
            type="button"
            disabled={testing || activeCreating}
            onClick={() => handleRunTest("test")}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-none bg-[#E7EEF2] hover:bg-[#DDE6EC] border border-[#C3CED6] text-sm font-medium text-[#101418] transition-colors cursor-pointer"
          >
            {testing ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Play className="h-3.5 w-3.5 text-[#C2410C]" />
            )}
            <span className="hidden sm:inline">Test</span>
          </button>

          <button
            type="button"
            disabled={!demoMode && (deploying || activeCreating || !liveSession.project.supportedRegion)}
            onClick={() => handleDeploy()}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-none bg-[#C2410C] hover:bg-[#A8380B] disabled:opacity-45 text-white text-sm font-semibold transition-colors cursor-pointer"
          >
            {deploying ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Rocket className="h-3.5 w-3.5" />
            )}
            <span className="hidden sm:inline">{onExperiment ? "Deploy here" : "Deploy"}</span>
          </button>

          <div className="h-4 w-px bg-[#E7EEF2] mx-1" />

          {!rightOpen && (
            <button
              type="button"
              onClick={() => setRightOpen(true)}
              title="Show inspector"
              className="p-1.5 rounded-none text-[#4A5C68] hover:text-[#101418] hover:bg-[#DDE6EC] transition-colors cursor-pointer"
            >
              <PanelRightOpen className="h-4 w-4" />
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              if (demoMode) {
                onDisconnect();
                return;
              }
              if (dirty) setPendingLeave("disconnect");
              else onDisconnect();
            }}
            title={demoMode ? "Back to the page" : "Disconnect & clear session"}
            className="p-1.5 rounded-none text-[#4A5C68] hover:text-[#9F1239] hover:bg-rose-500/10 transition-colors cursor-pointer"
          >
            {demoMode ? <span className="px-1 text-sm font-medium">Back</span> : <LogOut className="h-4 w-4" />}
          </button>
        </div>
      </header>

      {onExperiment && currentExperiment && (
        <div className="shrink-0 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-[#E2C8B4] bg-[#F8EFE6] px-3 py-2 sm:px-4">
          <p className="min-w-0 text-sm leading-snug text-[#3A2418]">
            <span className="font-semibold">Experiment</span>{" "}
            <span className="font-mono">{liveSession.branch.name}</span>
            {" from "}
            <span className="font-medium">{currentExperiment.parent.name}</span>
            . Deploys and database writes stay here
            {expiry ? `, and the branch expires in ${expiry}` : ""}.
          </p>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={branchBusy !== null}
              onClick={() => void openBranch(currentExperiment.parent)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-none border border-[#C3CED6] bg-[#F7F9FB] hover:bg-[#E7EEF2] disabled:opacity-45 text-xs font-medium text-[#243038] cursor-pointer"
            >
              {branchBusy === "switch" ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : null}
              Back to {currentExperiment.parent.name}
            </button>
            <button
              type="button"
              disabled={branchBusy !== null}
              onClick={() => setBranchDialog("discard")}
              className="inline-flex items-center px-3 py-1.5 rounded-none border border-transparent hover:border-[#C3CED6] hover:bg-[#F7F9FB] disabled:opacity-45 text-xs font-medium text-[#7A3412] cursor-pointer"
            >
              {branchBusy === "discard" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : "Delete"}
            </button>
            <button
              type="button"
              disabled={branchBusy !== null || !activeWorkflow}
              onClick={() => setBranchDialog("promote")}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-none bg-[#101418] hover:bg-[#243038] disabled:opacity-45 text-xs font-semibold text-white cursor-pointer"
            >
              {branchBusy === "promote" ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Rocket className="h-3.5 w-3.5" />
              )}
              Promote to {currentExperiment.parent.name}
            </button>
          </div>
        </div>
      )}

      {/* 3-PANE WORKSPACE */}
      <div className="flex-1 flex min-h-0 relative">
        {leftOpen && (
          <LeftSidebar
            session={liveSession}
            workflows={workflows}
            activeWorkflowId={activeWorkflow?.id ?? null}
            selectedModel={selectedModel}
            onSelectModel={(model) => {
              if (deny()) return;
              setSelectedModel(model);
            }}
            interactionLocked={demoMode}
            onLocked={() => {
              deny();
            }}
            chatMessages={chatMessages}
            aiGenerating={
              aiGenerating && aiTargetId === (activeWorkflow?.id ?? "__draft__")
            }
            aiBusy={aiGenerating}
            onSendAiPrompt={handleSendAiPrompt}
            secretValues={secretValues}
            onOpenSecretsModal={() => {
              if (deny()) return;
              setSecretsModal({ open: true, reason: "manage" });
            }}
            onAddNode={(type) => handleAddNode(type)}
            onSelectWorkflow={handleSelectWorkflow}
            onCreateWorkflow={() => {
              if (deny()) return;
              setNewFlowOpen(true);
            }}
            onDeleteWorkflow={handleDeleteWorkflow}
            onCollapse={() => setLeftOpen(false)}
            focusTab={sidebarFocus.tab}
            focusToken={sidebarFocus.token}
          />
        )}

        {/* CENTER REACT FLOW CANVAS */}
        <main
          className="flex-1 relative min-w-0 h-full"
          onDragOver={(e) => {
            e.preventDefault();
            e.dataTransfer.dropEffect = "move";
          }}
          onDrop={handleCanvasDrop}
        >
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            onNodesChange={(changes) => {
              if (demoMode) {
                const structural = changes.some(
                  (change) => change.type === "remove" || change.type === "add",
                );
                if (structural) deny();
                onNodesChange(
                  changes.filter(
                    (change) =>
                      change.type === "position" ||
                      change.type === "select" ||
                      change.type === "dimensions",
                  ),
                );
                return;
              }
              const nudge = changes.some(
                (c) => c.type === "position" && c.dragging === false,
              );
              if (nudge && !dragHistoryPushed.current) rememberEditGesture();
              onNodesChange(changes);
              if (
                changes.some((c) => c.type === "position" || c.type === "remove")
              ) {
                setDirty(true);
              }
              if (
                selectedNodeId &&
                changes.some((c) => c.type === "remove" && c.id === selectedNodeId)
              ) {
                setSelectedNodeId(null);
              }
            }}
            onEdgesChange={(changes) => {
              if (demoMode) {
                if (changes.some((change) => change.type === "remove" || change.type === "add")) {
                  deny();
                }
                onEdgesChange(changes.filter((change) => change.type === "select"));
                return;
              }
              onEdgesChange(changes);
              if (changes.some((c) => c.type === "remove")) {
                setDirty(true);
              }
            }}
            onConnect={onConnect}
            isValidConnection={(connection) => {
              if (!connection.source || !connection.target) return false;
              if (connection.source === connection.target) return false;
              return !edgesRef.current.some(
                (edge) =>
                  edge.source === connection.source &&
                  edge.target === connection.target &&
                  (edge.sourceHandle ?? null) === (connection.sourceHandle ?? null),
              );
            }}
            onBeforeDelete={async ({ nodes: doomedNodes, edges: doomedEdges }) => {
              if (demoMode) {
                if (doomedNodes.length > 0 || doomedEdges.length > 0) deny();
                return false;
              }
              if (doomedNodes.length === 0 && doomedEdges.length === 0) return true;
              rememberCanvas();
              return true;
            }}
            onNodeDragStart={() => {
              if (dragHistoryPushed.current) return;
              rememberCanvas();
              dragHistoryPushed.current = true;
            }}
            onSelectionDragStart={() => {
              if (dragHistoryPushed.current) return;
              rememberCanvas();
              dragHistoryPushed.current = true;
            }}
            onNodeDragStop={(_event, _node, dragged) => commitDragHistory(dragged)}
            onSelectionDragStop={(_event, dragged) => commitDragHistory(dragged)}
            onNodeClick={(_evt, node) => {
              setSelectedNodeId(node.id);
              setInspectorTab("config");
              setRightOpen(true);
            }}
            onPaneClick={() => setSelectedNodeId(null)}
            minZoom={0.15}
            fitView
            fitViewOptions={{ padding: 0.18, maxZoom: 1 }}
            deleteKeyCode={["Backspace", "Delete"]}
            edgesReconnectable={!demoMode}
            nodesDraggable
          >
            <Background
              variant={BackgroundVariant.Dots}
              gap={24}
              size={1.2}
              color="rgba(16, 20, 24, 0.28)"
            />
            <Controls position="bottom-left" showInteractive={false} />
            <MiniMap
              position="bottom-right"
              pannable
              zoomable
              nodeColor={() => "#101418"}
              maskColor="rgba(213, 221, 227, 0.72)"
            />
          </ReactFlow>

          <div className="absolute top-3 left-3 z-10 inline-flex items-center gap-2 rounded-none border border-[#C3CED6] bg-[#F7F9FB]  px-2.5 py-1 text-xs text-[#4A5C68] shadow-[0_8px_24px_rgba(0,0,0,0.35)]">
            <span className="text-[#243038] font-medium">{nodes.length} steps</span>
            <span className="text-[#3A4C58]">·</span>
            <span>{edges.length} links</span>
            <span className="text-[#3A4C58]">·</span>
            <span className="font-mono text-[#4A5C68]">{demoMode ? "Not connected" : liveSession.project.region_id}</span>
          </div>

          {nodes.length === 0 && (
            <div className="absolute inset-0 z-10 flex items-center justify-center p-6 pointer-events-none">
              <div
                className="pointer-events-auto w-full max-w-sm rounded-none border border-[#C3CED6] bg-[#F7F9FB]  px-5 py-5 text-center shadow-[0_24px_70px_rgba(0,0,0,0.55)]"
                onDragOver={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  e.dataTransfer.dropEffect = "move";
                }}
                onDrop={(e) => {
                  e.stopPropagation();
                  handleCanvasDrop(e);
                }}
              >
                <div className="mx-auto mb-3 h-10 w-10 rounded-none bg-[#C2410C]/10 ring-1 ring-[#C2410C]/30 flex items-center justify-center">
                  <Workflow className="h-4 w-4 text-[#C2410C]" />
                </div>
                <h2 className="text-sm font-semibold text-[#101418]">
                  This canvas is empty
                </h2>
                <p className="mt-1.5 text-xs text-[#4A5C68] leading-relaxed">
                  Describe an automation in the AI panel, or drop a node and wire it up by hand.
                </p>
                <div className="mt-4 flex items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => focusSidebar("ai")}
                    className="inline-flex items-center gap-1.5 rounded-none bg-[#C2410C] hover:bg-[#A8380B] text-white text-xs font-semibold px-3 py-2 cursor-pointer"
                  >
                    Build with AI
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setQuickAddOpen(true);
                      focusSidebar("nodes");
                    }}
                    className="inline-flex items-center gap-1.5 rounded-none bg-[#E7EEF2] hover:bg-[#DDE6EC] border border-[#C3CED6] text-[#101418] text-xs font-medium px-3 py-2 cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add a node
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Floating Bottom-Center Canvas Dock */}
          <div
            ref={quickAddRef}
            className="absolute bottom-4 left-1/2 -translate-x-1/2 z-20 flex flex-col items-center gap-2"
          >
            {/* Quick Add Node Popover */}
            {quickAddOpen && (
              <div className="w-[320px] max-h-[min(480px,58vh)] overflow-y-auto overflow-x-hidden rounded-none bg-[#F7F9FB]  border border-[#C3CED6] shadow-[0_20px_60px_rgba(0,0,0,0.7)] p-2 space-y-1 animate-fade-up">
                <p className="text-xs font-medium uppercase tracking-wider text-[#4A5C68] px-2 py-1">
                  Add a node
                </p>
                {NODE_CATALOG.map((meta) => (
                  <button
                    key={meta.type}
                    type="button"
                    onClick={() => handleAddNode(meta.type)}
                    className="w-full text-left px-2.5 py-2 rounded-none hover:bg-[#DDE6EC] flex items-center gap-2.5 transition-colors cursor-pointer"
                  >
                    <div
                      className={`h-7 w-7 rounded-none flex items-center justify-center shrink-0 ${meta.iconBgClass}`}
                    >
                      <NodeIcon type={meta.type} className="h-3.5 w-3.5" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-[#101418] truncate">
                        {meta.title}
                      </p>
                      <p className="text-xs text-[#4A5C68] truncate">
                        {meta.description}
                      </p>
                    </div>
                  </button>
                ))}
              </div>
            )}

            {/* Pill Bar */}
            <div className="flex items-center gap-1 p-1 rounded-none bg-[#F7F9FB]  border border-[#C3CED6] shadow-[0_12px_36px_rgba(0,0,0,0.55)]">
              <button
                type="button"
                disabled={historyVersion >= 0 && pastRef.current.length === 0}
                onClick={undoCanvas}
                title="Undo (⌘Z)"
                className="p-1.5 rounded-none text-[#4A5C68] hover:text-[#101418] hover:bg-[#DDE6EC] disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-[#4A5C68] disabled:cursor-not-allowed transition-colors cursor-pointer"
              >
                <Undo2 className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                disabled={historyVersion >= 0 && futureRef.current.length === 0}
                onClick={redoCanvas}
                title="Redo (⌘⇧Z)"
                className="p-1.5 rounded-none text-[#4A5C68] hover:text-[#101418] hover:bg-[#DDE6EC] disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-[#4A5C68] disabled:cursor-not-allowed transition-colors cursor-pointer"
              >
                <Redo2 className="h-3.5 w-3.5" />
              </button>
              <span className="w-px h-4 bg-[#E7EEF2] mx-0.5" />
              <button
                type="button"
                onClick={() => {
                  if (deny()) return;
                  setQuickAddOpen((o) => !o);
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-none text-xs font-medium transition-colors cursor-pointer ${
                  quickAddOpen
                    ? "bg-[#C2410C] text-white"
                    : "bg-[#E7EEF2] hover:bg-[#DDE6EC] text-[#101418]"
                }`}
              >
                <Plus className="h-3.5 w-3.5" />
                Add node
              </button>

              <button
                type="button"
                onClick={handleAutoLayout}
                title="Auto-arrange nodes"
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-none text-xs text-[#243038] hover:text-[#101418] hover:bg-[#DDE6EC] transition-colors cursor-pointer"
              >
                <LayoutGrid className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Tidy</span>
              </button>

              <button
                type="button"
                onClick={() =>
                  reactFlow.fitView({ padding: 0.18, duration: 200, maxZoom: 1, minZoom: 0.15 })
                }
                title="Fit canvas to view"
                className="p-1.5 rounded-none text-[#4A5C68] hover:text-[#101418] hover:bg-[#DDE6EC] transition-colors cursor-pointer"
              >
                <Maximize2 className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Toast Notification */}
          {toast && (
            <button
              type="button"
              onClick={() => setToast(null)}
              className={`absolute top-4 left-1/2 -translate-x-1/2 z-30 inline-flex items-center gap-2 max-w-[min(420px,90%)] px-3.5 py-2 rounded-none text-xs font-medium shadow-[0_12px_40px_rgba(16,20,24,0.16)] animate-toast-in cursor-pointer ${
                toast.tone === "error"
                  ? "bg-[#2A1612] border border-[#C2410C] text-[#F6D2C8]"
                  : "bg-[#F7F9FB] border border-[#C3CED6] text-[#101418]"
              }`}
            >
              {toast.tone === "error" ? (
                <AlertTriangle className="h-3.5 w-3.5 text-[#F6D2C8] shrink-0" />
              ) : (
                <CheckCircle2 className="h-3.5 w-3.5 text-[#C2410C] shrink-0" />
              )}
              <span className="truncate">{toast.message}</span>
            </button>
          )}
        </main>

        {rightOpen && (
          <RightInspector
            session={liveSession}
            activeTab={inspectorTab}
            onChangeTab={setInspectorTab}
            workflow={activeWorkflow}
            workflowName={workflowName}
            workflowDescription={workflowDescription}
            onChangeWorkflowName={(v) => {
              if (demoMode) return;
              setWorkflowName(v);
              setDirty(true);
            }}
            onChangeWorkflowDescription={(v) => {
              if (demoMode) return;
              setWorkflowDescription(v);
              setDirty(true);
            }}
            definition={currentDefinition}
            selectedNode={selectedNode}
            onUpdateNode={handleUpdateNode}
            onDeleteNode={handleDeleteNode}
            onDuplicateNode={(id) => duplicateNode(id)}
            onSelectNode={selectCanvasNode}
            sampleInputText={sampleInputText}
            onChangeSampleInputText={(text) => {
              if (demoMode) return;
              setSampleInputText(text);
              setDirty(true);
            }}
            testing={testing}
            creatingFlow={activeCreating}
            lastTestResult={lastTestResult}
            onRunTest={handleRunTest}
            deploying={deploying}
            deployError={deployError}
            deployTriggerWarning={deployTriggerWarning}
            liveFunction={liveFunction}
            lastWebhookSecret={lastWebhookSecret}
            onDeploy={() => handleDeploy()}
            onRefreshDeployStatus={() => fetchDeployStatus()}
            experimentParentName={currentExperiment?.parent.name ?? null}
            onPromote={() => setBranchDialog("promote")}
            promoteBusy={branchBusy === "promote"}
            versions={versions}
            loadingVersions={loadingVersions}
            onRefreshVersions={() => fetchVersions()}
            onRestoreVersion={handleRestoreVersion}
            executions={executions}
            loadingExecutions={loadingExecutions}
            onRefreshExecutions={() => fetchExecutions()}
            workflowSecrets={workflowSecrets}
            secretValues={secretValues}
            deployedEnvKeys={deployedEnvKeys}
            onOpenSecretsModal={(reason) => {
              if (deny()) return;
              setSecretsModal({ open: true, reason: reason ?? "manage" });
            }}
            onCollapse={() => setRightOpen(false)}
            editorModel={selectedModel}
            readOnly={demoMode}
          />
        )}
      </div>

      <ConfirmDialog
        open={branchDialog !== null}
        title={branchDialogCopy.title}
        message={branchDialogCopy.message}
        confirmLabel={branchDialogCopy.confirmLabel}
        cancelLabel="Cancel"
        destructive={branchDialogCopy.destructive}
        busy={branchBusy !== null}
        onConfirm={() => {
          if (branchDialog === "promote") void handlePromote();
          else if (branchDialog === "discard") void handleDiscardExperiment();
          else void handleCreateExperiment();
        }}
        onCancel={() => {
          if (branchBusy) return;
          setBranchDialog(null);
        }}
      />

      {/* Discard unsaved changes when switching workflows */}
      <ConfirmDialog
        open={pendingLeave !== null}
        title={
          pendingLeave === "disconnect"
            ? "Disconnect with unsaved changes?"
            : "Switch project with unsaved changes?"
        }
        message={`"${workflowName}" has unsaved edits. Leaving now discards them.`}
        confirmLabel={
          pendingLeave === "disconnect" ? "Discard & disconnect" : "Discard & switch"
        }
        cancelLabel="Stay"
        destructive
        onConfirm={() => {
          const action = pendingLeave;
          setPendingLeave(null);
          if (action === "disconnect") onDisconnect();
          else if (action === "switch") onSwitchProject();
        }}
        onCancel={() => setPendingLeave(null)}
      />

      <ConfirmDialog
        open={pendingSwitch !== null}
        title="Discard unsaved changes?"
        message={`"${workflowName}" has unsaved edits on the canvas. Switching to "${pendingSwitch?.name ?? ""}" will discard them.`}
        confirmLabel="Discard & switch"
        cancelLabel="Stay"
        destructive
        onConfirm={() => {
          const wf = pendingSwitch;
          setPendingSwitch(null);
          if (wf) selectWorkflowNow(wf);
        }}
        onCancel={() => setPendingSwitch(null)}
      />

      {/* API Keys / Secrets Modal */}
      <SecretsPromptModal
        open={secretsModal.open && !demoMode}
        reason={secretsModal.reason}
        workflowName={workflowName}
        requiredSecrets={workflowSecrets}
        values={secretValues}
        deployedEnvKeys={deployedEnvKeys}
        onClose={() => setSecretsModal({ open: false, reason: "manage" })}
        onSave={handleSaveSecretsModal}
      />

      {/* New Flow: example prompts + optimistic create */}
      <NewFlowDialog
        open={newFlowOpen && !demoMode}
        defaultName={`Automation ${workflows.length + 1}`}
        aiReady={aiGatewayReady}
        hasUnsavedChanges={dirty}
        onClose={() => setNewFlowOpen(false)}
        onStartBlank={(name) => {
          setNewFlowOpen(false);
          void handleCreateNewWorkflow({ name });
        }}
        onStartWithPrompt={(name, prompt) => {
          setNewFlowOpen(false);
          void handleCreateNewWorkflow({ name, prompt });
        }}
      />
    </div>
  );
}

export function StudioWorkspace(props: StudioWorkspaceProps) {
  const session = props.demoMode ? DEMO_DISPLAY_SESSION : props.session;
  if (!session) return null;
  return (
    <ReactFlowProvider>
      <StudioWorkspaceInner {...props} session={session} />
    </ReactFlowProvider>
  );
}
