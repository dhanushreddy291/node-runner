"use client";

import React, { useMemo, useState } from "react";
import { AlertTriangle, Eye, EyeOff, Loader2 } from "lucide-react";
import { SUPPORTED_REGIONS, type SupportedRegion } from "@/lib/workflow-types";
import type {
  ConnectedBranch,
  ConnectedOrg,
  ConnectedProject,
  ConnectedUser,
  NeonSession,
} from "./types";

export interface ConnectScreenProps {
  initialApiKey?: string;
  onConnected: (
    session: NeonSession,
    initialWorkflows: import("@/lib/workflow-types").WorkflowRecord[],
  ) => void;
}

const REGION_LABELS: Record<SupportedRegion, string> = {
  "aws-us-east-2": "US East (Ohio)",
  "aws-us-east-1": "US East (N. Virginia)",
  "aws-eu-central-1": "Europe (Frankfurt)",
  "aws-ap-southeast-1": "Asia Pacific (Singapore)",
};

type WizardStep = "key" | "project" | "branch";

export function ConnectScreen({
  initialApiKey = "",
  onConnected,
}: ConnectScreenProps) {
  const [step, setStep] = useState<WizardStep>("key");
  const [apiKey, setApiKey] = useState(initialApiKey);
  const [showKey, setShowKey] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [user, setUser] = useState<ConnectedUser | null>(null);
  const [organizations, setOrganizations] = useState<ConnectedOrg[]>([]);
  const [projects, setProjects] = useState<ConnectedProject[]>([]);
  const [isProjectScoped, setIsProjectScoped] = useState(false);
  const [keyScope, setKeyScope] = useState<
    "personal" | "organization" | "project"
  >("personal");
  const [projectSearch, setProjectSearch] = useState("");
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);

  const [branches, setBranches] = useState<ConnectedBranch[]>([]);
  const [selectedBranchId, setSelectedBranchId] = useState<string>("");
  const [loadingBranches, setLoadingBranches] = useState(false);
  const [initializing, setInitializing] = useState(false);

  const [showCreateProject, setShowCreateProject] = useState(false);
  const [newProjectName, setNewProjectName] = useState("noderunner-workspace");
  const [newProjectRegion, setNewProjectRegion] =
    useState<SupportedRegion>("aws-us-east-2");
  const [newProjectOrgId, setNewProjectOrgId] = useState<string>("");
  const [creatingProject, setCreatingProject] = useState(false);

  const selectedProject = useMemo(
    () => projects.find((p) => p.id === selectedProjectId) ?? null,
    [projects, selectedProjectId],
  );

  const filteredProjects = useMemo(() => {
    const q = projectSearch.trim().toLowerCase();
    const sorted = [...projects].sort((a, b) => {
      if (a.supportedRegion !== b.supportedRegion) {
        return a.supportedRegion ? -1 : 1;
      }
      return new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime();
    });
    if (!q) return sorted;
    return sorted.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.id.toLowerCase().includes(q) ||
        p.region_id.toLowerCase().includes(q),
    );
  }, [projects, projectSearch]);

  async function handleConnectKey(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = apiKey.trim();
    if (!trimmed) {
      setError("Please enter your Neon API key.");
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/neon/connect", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-neon-api-key": trimmed,
        },
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Invalid Neon API key");

      const list: ConnectedProject[] = data.projects || [];
      const scoped = Boolean(data.isProjectScoped);
      const scope: "personal" | "organization" | "project" =
        data.keyScope || (scoped ? "project" : data.user ? "personal" : "organization");

      setUser(data.user);
      setOrganizations(data.organizations || []);
      setProjects(list);
      setIsProjectScoped(scoped);
      setKeyScope(scope);
      if (data.organizations?.length > 0) {
        setNewProjectOrgId(data.organizations[0].id);
      }

      const firstReady = list.find((p) => p.supportedRegion) || list[0];
      setSelectedProjectId(firstReady ? firstReady.id : null);

      if (scoped && list.length === 1) {
        await handleNextToBranch(list[0], trimmed);
      } else {
        setStep("project");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to connect");
    } finally {
      setLoading(false);
    }
  }

  async function handleNextToBranch(
    projectOverride?: ConnectedProject,
    apiKeyOverride?: string,
  ) {
    const target = projectOverride ?? selectedProject;
    if (!target) {
      setError("Please select a project first.");
      return;
    }
    const keyToUse = (apiKeyOverride ?? apiKey).trim();
    setSelectedProjectId(target.id);
    setLoadingBranches(true);
    setError(null);
    try {
      const res = await fetch("/api/neon/branches", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-neon-api-key": keyToUse,
        },
        body: JSON.stringify({ projectId: target.id }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to load branches");
      const list: ConnectedBranch[] = data.branches || [];
      setBranches(list);
      const def = list.find((b) => b.default) || list[0];
      setSelectedBranchId(def ? def.id : "");
      setStep("branch");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load branches");
    } finally {
      setLoadingBranches(false);
    }
  }

  async function handleCreateProject(e: React.FormEvent) {
    e.preventDefault();
    if (!newProjectName.trim()) return;
    setCreatingProject(true);
    setError(null);
    try {
      const res = await fetch("/api/neon/projects", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-neon-api-key": apiKey.trim(),
        },
        body: JSON.stringify({
          name: newProjectName.trim(),
          regionId: newProjectRegion,
          orgId: newProjectOrgId || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to create project");

      const createdProject: ConnectedProject = data.project;
      const createdBranch: ConnectedBranch | undefined = data.branch;
      setProjects((prev) => [createdProject, ...prev]);
      setSelectedProjectId(createdProject.id);
      setShowCreateProject(false);
      if (createdBranch) {
        setBranches([createdBranch]);
        setSelectedBranchId(createdBranch.id);
        setStep("branch");
      } else {
        await handleNextToBranch(createdProject);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create project");
    } finally {
      setCreatingProject(false);
    }
  }

  async function handleLaunchStudio() {
    if (!selectedProject || !selectedBranchId) return;
    const branch = branches.find((b) => b.id === selectedBranchId);
    if (!branch) return;

    setInitializing(true);
    setError(null);
    try {
      const res = await fetch("/api/neon/init-branch", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-neon-api-key": apiKey.trim(),
        },
        body: JSON.stringify({
          projectId: selectedProject.id,
          branchId: branch.id,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to initialize branch");

      const session: NeonSession = {
        apiKey: apiKey.trim(),
        isProjectScoped,
        keyScope,
        user,
        organizations,
        projects,
        project: selectedProject,
        branch,
        databaseName: data.databaseName,
        roleName: data.roleName,
        tables: data.tables || [],
        aiGateway: data.aiGateway || null,
        aiGatewayError: data.aiGatewayError || null,
      };
      onConnected(session, data.workflows || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to initialize branch");
    } finally {
      setInitializing(false);
    }
  }

  const stepsMeta: Array<{ id: WizardStep; label: string }> = [
    { id: "key", label: "API key" },
    { id: "project", label: "Project" },
    { id: "branch", label: "Branch" },
  ];
  const currentStepIdx = stepsMeta.findIndex((s) => s.id === step);

  return (
    <div className="w-full text-[#E8EEF2]">
      <div className="mb-5 flex items-center justify-between gap-3">
        <p className="desk-kicker">Connect a project</p>
        <a
          href="https://console.neon.tech/"
          target="_blank"
          rel="noreferrer"
          className="desk-link text-[0.875rem]"
        >
          Neon console
        </a>
      </div>

      <div className="desk-steps mb-5" aria-label="Connection steps">
        {stepsMeta.map((s, idx) => {
          const done = idx < currentStepIdx;
          const active = idx === currentStepIdx;
          if (done) {
            return (
              <button
                key={s.id}
                type="button"
                className="desk-step"
                data-done="true"
                onClick={() => {
                  setStep(s.id);
                  setError(null);
                }}
              >
                {s.label}
              </button>
            );
          }
          return (
            <span key={s.id} className="desk-step" aria-current={active ? "step" : undefined}>
              {s.label}
            </span>
          );
        })}
      </div>

      <div className="desk-panel">
        {step === "key" && (
          <form onSubmit={handleConnectKey} className="space-y-5">
            <div>
              <h2 className="desk-title">Paste your API key</h2>
              <p className="desk-copy">
                A project-scoped key. It can reach only that one project.
              </p>
            </div>

            <div>
              <label htmlFor="neon-api-key" className="desk-label">
                API key
              </label>
              <div className="relative">
                <input
                  id="neon-api-key"
                  type={showKey ? "text" : "password"}
                  value={apiKey}
                  onChange={(e) => {
                    setApiKey(e.target.value);
                    if (error) setError(null);
                  }}
                  placeholder="napi_..."
                  autoComplete="off"
                  spellCheck={false}
                  aria-invalid={error ? true : undefined}
                  aria-describedby={error ? "neon-api-key-error" : "neon-api-key-hint"}
                  className="desk-field pr-12 font-mono text-[0.875rem]"
                />
                <button
                  type="button"
                  onClick={() => setShowKey((s) => !s)}
                  className="absolute top-1/2 right-1 inline-flex size-11 -translate-y-1/2 cursor-pointer items-center justify-center text-[#8FA3AE] hover:text-[#E8EEF2]"
                  aria-label={showKey ? "Hide key" : "Show key"}
                >
                  {showKey ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                </button>
              </div>
            </div>

            {error && (
              <div id="neon-api-key-error" role="alert" className="desk-alert">
                <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading || !apiKey.trim()}
              className="desk-btn desk-btn-wide"
            >
              {loading ? (
                <>
                  <Loader2 className="size-4 animate-spin" aria-hidden />
                  Connecting...
                </>
              ) : (
                "Continue"
              )}
            </button>

            <p id="neon-api-key-hint" className="text-center text-[0.875rem] text-[#8FA3AE]">
              Stays in this browser’s session. Not written to a database.
            </p>

            <details className="desk-details">
              <summary>How to create a project-scoped key</summary>
              <div className="space-y-2 px-3.5 pb-3.5 text-[0.875rem] leading-relaxed text-[#8FA3AE]">
                <p>
                  Open the{" "}
                  <a
                    href="https://console.neon.tech/"
                    target="_blank"
                    rel="noreferrer"
                    className="desk-link"
                  >
                    Neon console
                  </a>
                  , switch to your organization, then Settings, API keys, Create new,
                  Project-scoped. A personal key can reach every project on the account.
                </p>
                <p>
                  For deploy, use a project in{" "}
                  <span className="font-mono text-[#C5D2DA]">aws-us-east-2</span>,{" "}
                  <span className="font-mono text-[#C5D2DA]">aws-us-east-1</span>,{" "}
                  <span className="font-mono text-[#C5D2DA]">aws-eu-central-1</span>, or{" "}
                  <span className="font-mono text-[#C5D2DA]">aws-ap-southeast-1</span>.
                </p>
                <p className="desk-code">
                  neon api-keys create --name noderunner --project-id &lt;project-id&gt;
                </p>
              </div>
            </details>
          </form>
        )}

        {step === "project" && (
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="desk-title">Select a project</h2>
                <p className="desk-copy">
                  {isProjectScoped
                    ? `Project-scoped key (${projects[0]?.name || "1 project"})`
                    : user
                      ? `Signed in as ${user.name || user.email}`
                      : organizations[0]
                        ? `Organization key, ${organizations[0].name}`
                        : "Connected to Neon"}
                </p>
              </div>
              {!isProjectScoped && (
                <button
                  type="button"
                  onClick={() => setShowCreateProject((s) => !s)}
                  className="desk-ghost shrink-0"
                >
                  {showCreateProject ? "Cancel" : "New project"}
                </button>
              )}
            </div>

            {showCreateProject && (
              <form onSubmit={handleCreateProject} className="space-y-3 border border-[#3D5160] bg-[#101418] p-4">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label htmlFor="new-project-name" className="desk-label">
                      Project name
                    </label>
                    <input
                      id="new-project-name"
                      type="text"
                      value={newProjectName}
                      onChange={(e) => setNewProjectName(e.target.value)}
                      placeholder="my-automations"
                      required
                      className="desk-field text-[0.9375rem]"
                    />
                  </div>
                  <div>
                    <label htmlFor="new-project-region" className="desk-label">
                      Region
                    </label>
                    <select
                      id="new-project-region"
                      value={newProjectRegion}
                      onChange={(e) => setNewProjectRegion(e.target.value as SupportedRegion)}
                      className="desk-field text-[0.9375rem]"
                    >
                      {SUPPORTED_REGIONS.map((r) => (
                        <option key={r} value={r}>
                          {REGION_LABELS[r]} ({r})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                {organizations.length > 0 && (
                  <div>
                    <label htmlFor="new-project-org" className="desk-label">
                      Organization
                    </label>
                    <select
                      id="new-project-org"
                      value={newProjectOrgId}
                      onChange={(e) => setNewProjectOrgId(e.target.value)}
                      className="desk-field text-[0.9375rem]"
                    >
                      {organizations.map((org) => (
                        <option key={org.id} value={org.id}>
                          {org.name} ({org.plan})
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                <div className="flex justify-end pt-1">
                  <button type="submit" disabled={creatingProject} className="desk-btn">
                    {creatingProject && <Loader2 className="size-4 animate-spin" aria-hidden />}
                    Create project
                  </button>
                </div>
              </form>
            )}

            {projects.length > 4 && (
              <div>
                <label htmlFor="project-search" className="desk-label">
                  Search projects
                </label>
                <input
                  id="project-search"
                  type="text"
                  value={projectSearch}
                  onChange={(e) => setProjectSearch(e.target.value)}
                  placeholder="Name, id, or region"
                  className="desk-field text-[0.9375rem]"
                />
              </div>
            )}

            <div className="max-h-[280px] space-y-1.5 overflow-y-auto">
              {filteredProjects.length === 0 ? (
                <p className="border border-dashed border-[#3D5160] px-3 py-8 text-center text-[0.875rem] text-[#8FA3AE]">
                  {projects.length === 0
                    ? "No projects yet. Use New project to create one."
                    : "No matching projects."}
                </p>
              ) : (
                filteredProjects.map((p) => {
                  const active = selectedProjectId === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => {
                        setSelectedProjectId(p.id);
                        setError(null);
                      }}
                      onDoubleClick={() => handleNextToBranch(p)}
                      className="desk-choice"
                    >
                      <span className="min-w-0">
                        <span className="block truncate text-[0.975rem] font-medium text-[#E8EEF2]">
                          {p.name}
                        </span>
                        <span className="mt-0.5 block truncate font-mono text-[0.75rem] text-[#8FA3AE]">
                          {p.region_id}, PG {p.pg_version}
                          {p.hasIpAllow ? ", IP allow" : ""}
                        </span>
                      </span>
                      <span className="shrink-0 text-[0.8125rem] text-[#C5D2DA]">
                        {p.supportedRegion ? "Ready" : "Limited"}
                      </span>
                    </button>
                  );
                })
              )}
            </div>

            {selectedProject && !selectedProject.supportedRegion && (
              <div className="desk-note">
                <strong className="font-semibold text-[#E8EEF2]">{selectedProject.region_id}</strong>{" "}
                doesn&apos;t support Neon Functions yet. You can still edit, or pick a Ready project to deploy.
              </div>
            )}

            {error && (
              <div role="alert" className="desk-alert">
                <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
                {error}
              </div>
            )}

            <div className="flex items-center justify-between border-t border-[#2A3842] pt-4">
              <button
                type="button"
                onClick={() => {
                  setStep("key");
                  setError(null);
                }}
                className="desk-textbtn"
              >
                Back
              </button>
              <button
                type="button"
                onClick={() => handleNextToBranch()}
                disabled={!selectedProject || loadingBranches}
                className="desk-btn"
              >
                {loadingBranches ? (
                  <>
                    <Loader2 className="size-4 animate-spin" aria-hidden />
                    Loading branches...
                  </>
                ) : (
                  "Choose branch"
                )}
              </button>
            </div>
          </div>
        )}

        {step === "branch" && selectedProject && (
          <div className="space-y-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="desk-title">Choose a branch</h2>
                  {isProjectScoped && <span className="desk-chip">Project-scoped</span>}
                </div>
                <p className="desk-copy">
                  Workflows and deployed functions are scoped to{" "}
                  <span className="font-medium text-[#C5D2DA]">{selectedProject.name}</span>{" "}
                  <span className="font-mono text-[0.75rem] text-[#8FA3AE]">
                    ({selectedProject.region_id})
                  </span>
                  .
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setStep(isProjectScoped ? "key" : "project");
                  setError(null);
                }}
                className="desk-textbtn shrink-0"
              >
                {isProjectScoped ? "Change key" : "Switch project"}
              </button>
            </div>

            {!selectedProject.supportedRegion && (
              <div className="desk-note">
                <strong className="font-semibold text-[#E8EEF2]">{selectedProject.region_id}</strong>{" "}
                doesn&apos;t support Neon Functions yet. You can still edit and test workflows, or use a
                project in a supported region (aws-us-east-2, aws-us-east-1, aws-eu-central-1,
                aws-ap-southeast-1) to deploy.
              </div>
            )}

            <div className="max-h-[250px] space-y-1.5 overflow-y-auto">
              {branches.map((b) => {
                const active = selectedBranchId === b.id;
                return (
                  <button
                    key={b.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setSelectedBranchId(b.id)}
                    className="desk-choice"
                  >
                    <span className="min-w-0">
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="truncate text-[0.975rem] font-medium text-[#E8EEF2]">
                          {b.name}
                        </span>
                        {b.default && <span className="desk-chip">default</span>}
                        {b.protected && <span className="desk-chip">protected</span>}
                      </span>
                      <span className="mt-0.5 block truncate font-mono text-[0.75rem] text-[#8FA3AE]">
                        {b.id}
                      </span>
                    </span>
                    <span className="shrink-0 text-[0.8125rem] text-[#8FA3AE] capitalize">
                      {b.current_state}
                    </span>
                  </button>
                );
              })}
            </div>

            {error && (
              <div role="alert" className="desk-alert">
                <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
                {error}
              </div>
            )}

            <div className="flex items-center justify-between border-t border-[#2A3842] pt-4">
              <button
                type="button"
                onClick={() => {
                  setStep(isProjectScoped ? "key" : "project");
                  setError(null);
                }}
                className="desk-textbtn"
              >
                Back
              </button>
              <button
                type="button"
                onClick={handleLaunchStudio}
                disabled={!selectedBranchId || initializing}
                className="desk-btn"
              >
                {initializing ? (
                  <>
                    <Loader2 className="size-4 animate-spin" aria-hidden />
                    Opening studio...
                  </>
                ) : (
                  "Open the studio"
                )}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
