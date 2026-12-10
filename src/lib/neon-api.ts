import type { AiGatewayModel } from "./workflow-types";

const NEON_API_BASE = "https://console.neon.tech/api/v2";

export class NeonApiError extends Error {
  status: number;
  code?: string;
  details?: unknown;

  constructor(message: string, status: number, code?: string, details?: unknown) {
    super(message);
    this.name = "NeonApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/**
 * Extracts the user's Neon API key from the request header.
 * Zero-trust guarantee: never logged, never written to disk, never persisted.
 */
export function extractNeonApiKey(request: Request): string {
  const key = request.headers.get("x-neon-api-key")?.trim();
  if (!key) {
    throw new NeonApiError("Missing x-neon-api-key header", 401);
  }
  return key;
}

async function neonFetch<T>(
  apiKey: string,
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${apiKey}`);
  headers.set("Accept", "application/json");
  if (init.body && !(init.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const res = await fetch(`${NEON_API_BASE}${path}`, {
    ...init,
    headers,
    cache: "no-store",
  });

  const text = await res.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }

  if (!res.ok) {
    const errObj =
      typeof data === "object" && data !== null ? (data as Record<string, unknown>) : {};
    const msg =
      (typeof errObj.message === "string" && errObj.message) ||
      (typeof errObj.error === "string" && errObj.error) ||
      `Neon API error (${res.status})`;
    const code = typeof errObj.code === "string" ? errObj.code : undefined;
    throw new NeonApiError(msg, res.status, code, data);
  }

  return data as T;
}

export interface NeonUser {
  id: string;
  email: string;
  name: string;
  last_name: string;
  plan: string;
  image?: string;
}

export interface NeonOrganization {
  id: string;
  name: string;
  handle: string;
  plan: string;
}

export interface NeonProject {
  id: string;
  name: string;
  region_id: string;
  org_id?: string;
  pg_version: number;
  created_at: string;
  updated_at: string;
  settings?: {
    allowed_ips?: { ips?: string[] };
    block_public_connections?: boolean;
  };
}

export interface NeonBranch {
  id: string;
  project_id: string;
  parent_id?: string | null;
  name: string;
  default: boolean;
  protected: boolean;
  current_state: string;
  created_at: string;
  expires_at?: string | null;
}

export interface NeonDatabase {
  id: number;
  branch_id: string;
  name: string;
  owner_name: string;
}

export interface NeonRole {
  branch_id: string;
  name: string;
  protected?: boolean;
}

export interface NeonFunctionDeployment {
  id: number;
  status: "pending" | "building" | "completed" | "failed";
  memory_mib: number;
  runtime: string;
  created_at: string;
  environment?: string[];
  error?: string;
}

export interface NeonFunction {
  id: string;
  slug: string;
  name: string;
  invocation_url: string;
  current_deployment?: NeonFunctionDeployment;
  active_deployment?: NeonFunctionDeployment;
  created_at: string;
}

export interface NeonTrigger {
  id: string;
  type: "schedule" | "storage_object_created";
  name: string;
  function_slug: string;
  function_path?: string;
  enabled: boolean;
  schedule?: { cron: string };
  next_run_at?: string;
  created_at?: string;
}

export async function getCurrentUser(apiKey: string): Promise<NeonUser | null> {
  try {
    return await neonFetch<NeonUser>(apiKey, "/users/me");
  } catch (err) {
    // Organization API keys cannot call /users/me; handle gracefully
    if (err instanceof NeonApiError && (err.status === 403 || err.status === 404)) {
      return null;
    }
    throw err;
  }
}

export async function listOrganizations(apiKey: string): Promise<NeonOrganization[]> {
  try {
    const res = await neonFetch<{ organizations: NeonOrganization[] }>(
      apiKey,
      "/users/me/organizations",
    );
    return res.organizations ?? [];
  } catch (err) {
    if (err instanceof NeonApiError && (err.status === 403 || err.status === 404)) {
      return [];
    }
    throw err;
  }
}

export function extractProjectScopedKeyId(err: unknown): string | null {
  if (!(err instanceof NeonApiError)) return null;
  const match = err.message.match(/subject_project_id:"([^"]+)"/);
  return match?.[1]?.trim() || null;
}

export async function getProject(
  apiKey: string,
  projectId: string,
): Promise<NeonProject> {
  const res = await neonFetch<{ project: NeonProject }>(
    apiKey,
    `/projects/${encodeURIComponent(projectId)}`,
  );
  return res.project;
}

export async function listProjects(
  apiKey: string,
  orgIds: string[] = [],
): Promise<{ projects: NeonProject[]; isProjectScoped: boolean }> {
  const seen = new Map<string, NeonProject>();

  // Always try unscoped /projects first (works for personal keys & org-scoped keys)
  try {
    const res = await neonFetch<{ projects: NeonProject[] }>(apiKey, "/projects?limit=100");
    for (const p of res.projects ?? []) {
      seen.set(p.id, p);
    }
  } catch (err) {
    // Check if the key is a project-scoped API key
    const scopedProjectId = extractProjectScopedKeyId(err);
    if (scopedProjectId) {
      const project = await getProject(apiKey, scopedProjectId);
      return { projects: [project], isProjectScoped: true };
    }

    // Some personal accounts belonging exclusively to orgs require org_id
    if (!(err instanceof NeonApiError) || orgIds.length === 0) {
      throw err;
    }
  }

  // Also fetch projects for each organization the user belongs to
  let scopedProjectIdFromOrg: string | null = null;
  await Promise.all(
    orgIds.map(async (orgId) => {
      try {
        const res = await neonFetch<{ projects: NeonProject[] }>(
          apiKey,
          `/projects?org_id=${encodeURIComponent(orgId)}&limit=100`,
        );
        for (const p of res.projects ?? []) {
          seen.set(p.id, p);
        }
      } catch (err) {
        const pid = extractProjectScopedKeyId(err);
        if (pid) scopedProjectIdFromOrg = pid;
        // Ignore orgs without project read access
      }
    }),
  );

  if (seen.size === 0 && scopedProjectIdFromOrg) {
    const project = await getProject(apiKey, scopedProjectIdFromOrg);
    return { projects: [project], isProjectScoped: true };
  }

  return {
    projects: Array.from(seen.values()).sort(
      (a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime(),
    ),
    isProjectScoped: false,
  };
}

export async function createProject(
  apiKey: string,
  params: { name: string; regionId: string; orgId?: string },
): Promise<{ project: NeonProject; branch: NeonBranch }> {
  const body: Record<string, unknown> = {
    project: {
      name: params.name,
      region_id: params.regionId,
      ...(params.orgId ? { org_id: params.orgId } : {}),
    },
  };
  return neonFetch<{ project: NeonProject; branch: NeonBranch }>(apiKey, "/projects", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export async function listBranches(
  apiKey: string,
  projectId: string,
): Promise<NeonBranch[]> {
  const res = await neonFetch<{ branches: NeonBranch[] }>(
    apiKey,
    `/projects/${encodeURIComponent(projectId)}/branches`,
  );
  return res.branches ?? [];
}

export async function getBranch(
  apiKey: string,
  projectId: string,
  branchId: string,
): Promise<NeonBranch> {
  const res = await neonFetch<{ branch: NeonBranch }>(
    apiKey,
    `/projects/${encodeURIComponent(projectId)}/branches/${encodeURIComponent(branchId)}`,
  );
  return res.branch;
}

export async function createBranch(
  apiKey: string,
  projectId: string,
  params: { name: string; parentId: string; expiresAt?: string },
): Promise<{ branch: NeonBranch }> {
  return neonFetch<{ branch: NeonBranch }>(
    apiKey,
    `/projects/${encodeURIComponent(projectId)}/branches`,
    {
      method: "POST",
      body: JSON.stringify({
        branch: {
          name: params.name,
          parent_id: params.parentId,
          ...(params.expiresAt ? { expires_at: params.expiresAt } : {}),
        },
        endpoints: [{ type: "read_write" }],
      }),
    },
  );
}

export async function deleteBranch(
  apiKey: string,
  projectId: string,
  branchId: string,
): Promise<void> {
  await neonFetch<unknown>(
    apiKey,
    `/projects/${encodeURIComponent(projectId)}/branches/${encodeURIComponent(branchId)}`,
    { method: "DELETE" },
  );
}

/**
 * Branch creation returns before the read-write compute can accept connections.
 * Poll the connection URI, which is what the studio needs next.
 */
export async function waitForBranchDatabase(
  apiKey: string,
  projectId: string,
  branchId: string,
  timeoutMs = 30000,
): Promise<void> {
  const started = Date.now();
  let lastError: unknown;
  while (Date.now() - started < timeoutMs) {
    try {
      await resolveBranchDatabaseUrl(apiKey, projectId, branchId);
      return;
    } catch (err) {
      lastError = err;
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }
  const message =
    lastError instanceof Error ? lastError.message : "Branch compute did not become ready";
  throw new NeonApiError(message, 504);
}

export async function listDatabases(
  apiKey: string,
  projectId: string,
  branchId: string,
): Promise<NeonDatabase[]> {
  const res = await neonFetch<{ databases: NeonDatabase[] }>(
    apiKey,
    `/projects/${encodeURIComponent(projectId)}/branches/${encodeURIComponent(branchId)}/databases`,
  );
  return res.databases ?? [];
}

export async function listRoles(
  apiKey: string,
  projectId: string,
  branchId: string,
): Promise<NeonRole[]> {
  const res = await neonFetch<{ roles: NeonRole[] }>(
    apiKey,
    `/projects/${encodeURIComponent(projectId)}/branches/${encodeURIComponent(branchId)}/roles`,
  );
  return res.roles ?? [];
}

export async function getConnectionUri(
  apiKey: string,
  projectId: string,
  params: {
    branchId: string;
    databaseName: string;
    roleName: string;
    pooled?: boolean;
  },
): Promise<string> {
  const qs = new URLSearchParams({
    branch_id: params.branchId,
    database_name: params.databaseName,
    role_name: params.roleName,
    pooled: String(params.pooled ?? true),
  });
  const res = await neonFetch<{ uri: string }>(
    apiKey,
    `/projects/${encodeURIComponent(projectId)}/connection_uri?${qs.toString()}`,
  );
  return res.uri;
}

export async function resolveBranchDatabaseUrl(
  apiKey: string,
  projectId: string,
  branchId: string,
): Promise<{ databaseUrl: string; databaseName: string; roleName: string }> {
  const [databases, roles] = await Promise.all([
    listDatabases(apiKey, projectId, branchId),
    listRoles(apiKey, projectId, branchId),
  ]);

  const db =
    databases.find((d) => d.name === "neondb") ||
    databases.find((d) => !d.name.startsWith("postgres")) ||
    databases[0];

  if (!db) {
    throw new NeonApiError("No Postgres database found on this branch", 404);
  }

  const role =
    roles.find((r) => r.name === db.owner_name) ||
    roles.find((r) => r.name === "neondb_owner") ||
    roles[0];

  if (!role) {
    throw new NeonApiError("No Postgres role found on this branch", 404);
  }

  const databaseUrl = await getConnectionUri(apiKey, projectId, {
    branchId,
    databaseName: db.name,
    roleName: role.name,
    pooled: true,
  });

  return { databaseUrl, databaseName: db.name, roleName: role.name };
}

export async function getBranchAiGateway(
  apiKey: string,
  projectId: string,
  branchId: string,
): Promise<{ enabled: boolean; base_url: string } | null> {
  try {
    return await neonFetch<{ enabled: boolean; base_url: string }>(
      apiKey,
      `/projects/${encodeURIComponent(projectId)}/branches/${encodeURIComponent(branchId)}/ai_gateway`,
    );
  } catch (err) {
    if (err instanceof NeonApiError && err.status === 404) {
      return null;
    }
    throw err;
  }
}

export async function createAiGatewayCredential(
  apiKey: string,
  projectId: string,
  branchId: string,
): Promise<{ token_id: string; api_token: string; expires_at?: string }> {
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  return neonFetch<{ token_id: string; api_token: string; expires_at?: string }>(
    apiKey,
    `/projects/${encodeURIComponent(projectId)}/branches/${encodeURIComponent(branchId)}/credentials`,
    {
      method: "POST",
      body: JSON.stringify({
        name: `noderunner-session-${Date.now().toString(36)}`,
        scopes: ["ai_gateway:invoke"],
        principal_type: "user",
        expires_at: expiresAt,
      }),
    },
  );
}

const NON_CHAT_DIALECTS = new Set(["systemone", "embedding", "embeddings"]);

function modelOutputsText(model: {
  architecture?: {
    modality?: string | null;
    output_modalities?: string[] | null;
  } | null;
  dialects?: string[] | null;
}): boolean {
  const dialects = model.dialects;
  if (
    Array.isArray(dialects) &&
    dialects.length > 0 &&
    dialects.every((dialect) => NON_CHAT_DIALECTS.has(dialect.toLowerCase()))
  ) {
    return false;
  }

  const outputs = model.architecture?.output_modalities;
  if (Array.isArray(outputs) && outputs.length > 0) {
    return outputs.some((part) => part.toLowerCase() === "text");
  }
  const modality = model.architecture?.modality;
  if (typeof modality === "string" && modality.includes("->")) {
    const output = modality.split("->").pop() ?? "";
    return output
      .split("+")
      .some((part) => part.trim().toLowerCase() === "text");
  }
  return false;
}

export async function listAiGatewayModels(
  baseUrl: string,
  token: string,
): Promise<{
  models: AiGatewayModel[];
  enabledModels: AiGatewayModel[];
  unavailableReason?: string;
  recoveryUrl?: string;
}> {
  const cleanBase = baseUrl.replace(/\/+$/, "");
  const res = await fetch(`${cleanBase}/v1/models`, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
    },
    cache: "no-store",
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new NeonApiError(
      `AI Gateway models fetch failed (${res.status}): ${errText.slice(0, 200)}`,
      res.status,
    );
  }

  const json = (await res.json()) as {
    data?: Array<{
      id: string;
      name?: string;
      owned_by?: string;
      enabled?: boolean;
      unavailable_reason?: string;
      recovery_url?: string;
      architecture?: {
        modality?: string | null;
        output_modalities?: string[] | null;
      } | null;
      dialects?: string[] | null;
    }>;
  };

  const models: AiGatewayModel[] = (json.data ?? []).map((m) => ({
    id: m.id,
    name: m.name || m.id,
    owned_by: m.owned_by || "neon",
    enabled: m.enabled !== false,
    unavailable_reason: m.unavailable_reason,
    recovery_url: m.recovery_url,
  }));

  // Editor calls are chat completions. Keep enabled models that can return
  // text. Embeddings omit "text". Decision models are systemone-only and
  // return a schema, not chat text. A model that also lists image stays,
  // because GPT does that and still returns chat text.
  const textIds = new Set(
    (json.data ?? []).filter(modelOutputsText).map((m) => m.id),
  );
  const enabledModels = models.filter((m) => m.enabled && textIds.has(m.id));
  const firstDisabled =
    models.find((m) => !m.enabled && textIds.has(m.id)) ??
    models.find((m) => !m.enabled);

  return {
    models,
    enabledModels,
    unavailableReason: enabledModels.length === 0 ? firstDisabled?.unavailable_reason : undefined,
    recoveryUrl: enabledModels.length === 0 ? firstDisabled?.recovery_url : undefined,
  };
}

export async function deployNeonFunction(
  apiKey: string,
  projectId: string,
  branchId: string,
  slug: string,
  params: {
    zipBytes: Uint8Array;
    environment?: Record<string, string>;
    runtime?: "nodejs24";
  },
): Promise<NeonFunctionDeployment> {
  const form = new FormData();
  const ab = params.zipBytes.buffer.slice(
    params.zipBytes.byteOffset,
    params.zipBytes.byteOffset + params.zipBytes.byteLength,
  ) as ArrayBuffer;
  form.append(
    "zip",
    new Blob([ab], { type: "application/zip" }),
    "function.zip",
  );
  form.append("runtime", params.runtime ?? "nodejs24");
  if (params.environment && Object.keys(params.environment).length > 0) {
    form.append("environment", JSON.stringify(params.environment));
  }

  const res = await neonFetch<{ deployment: NeonFunctionDeployment }>(
    apiKey,
    `/projects/${encodeURIComponent(projectId)}/branches/${encodeURIComponent(branchId)}/functions/${encodeURIComponent(slug)}/deployments`,
    {
      method: "POST",
      body: form,
    },
  );
  return res.deployment;
}

export async function getNeonFunction(
  apiKey: string,
  projectId: string,
  branchId: string,
  slug: string,
): Promise<NeonFunction | null> {
  try {
    const res = await neonFetch<{ function: NeonFunction }>(
      apiKey,
      `/projects/${encodeURIComponent(projectId)}/branches/${encodeURIComponent(branchId)}/functions/${encodeURIComponent(slug)}`,
    );
    return res.function;
  } catch (err) {
    if (err instanceof NeonApiError && err.status === 404) {
      return null;
    }
    throw err;
  }
}

export async function deleteNeonFunction(
  apiKey: string,
  projectId: string,
  branchId: string,
  slug: string,
): Promise<void> {
  try {
    await neonFetch<unknown>(
      apiKey,
      `/projects/${encodeURIComponent(projectId)}/branches/${encodeURIComponent(branchId)}/functions/${encodeURIComponent(slug)}`,
      { method: "DELETE" },
    );
  } catch (err) {
    if (err instanceof NeonApiError && err.status === 404) {
      return;
    }
    throw err;
  }
}

export async function listBranchTriggers(
  apiKey: string,
  projectId: string,
  branchId: string,
): Promise<NeonTrigger[]> {
  try {
    const res = await neonFetch<{ triggers: NeonTrigger[] }>(
      apiKey,
      `/projects/${encodeURIComponent(projectId)}/branches/${encodeURIComponent(branchId)}/triggers`,
    );
    return res.triggers ?? [];
  } catch (err) {
    if (err instanceof NeonApiError && err.status === 404) {
      return [];
    }
    throw err;
  }
}

export async function createScheduleTrigger(
  apiKey: string,
  projectId: string,
  branchId: string,
  params: {
    name: string;
    functionSlug: string;
    functionPath: string;
    cron: string;
    enabled?: boolean;
  },
): Promise<NeonTrigger> {
  const res = await neonFetch<{ trigger: NeonTrigger }>(
    apiKey,
    `/projects/${encodeURIComponent(projectId)}/branches/${encodeURIComponent(branchId)}/triggers`,
    {
      method: "POST",
      body: JSON.stringify({
        type: "schedule",
        name: params.name,
        function_slug: params.functionSlug,
        function_path: params.functionPath,
        schedule: { cron: params.cron },
        enabled: params.enabled ?? true,
      }),
    },
  );
  return res.trigger;
}

export async function updateScheduleTrigger(
  apiKey: string,
  projectId: string,
  branchId: string,
  triggerId: string,
  params: {
    functionSlug?: string;
    functionPath?: string;
    cron?: string;
    enabled?: boolean;
  },
): Promise<NeonTrigger> {
  const res = await neonFetch<{ trigger: NeonTrigger }>(
    apiKey,
    `/projects/${encodeURIComponent(projectId)}/branches/${encodeURIComponent(branchId)}/triggers/${encodeURIComponent(triggerId)}`,
    {
      method: "PATCH",
      body: JSON.stringify({
        type: "schedule",
        ...(params.functionSlug ? { function_slug: params.functionSlug } : {}),
        ...(params.functionPath ? { function_path: params.functionPath } : {}),
        ...(params.cron ? { schedule: { cron: params.cron } } : {}),
        ...(typeof params.enabled === "boolean" ? { enabled: params.enabled } : {}),
      }),
    },
  );
  return res.trigger;
}

export async function deleteBranchTrigger(
  apiKey: string,
  projectId: string,
  branchId: string,
  triggerId: string,
): Promise<void> {
  try {
    await neonFetch<unknown>(
      apiKey,
      `/projects/${encodeURIComponent(projectId)}/branches/${encodeURIComponent(branchId)}/triggers/${encodeURIComponent(triggerId)}`,
      { method: "DELETE" },
    );
  } catch (err) {
    if (err instanceof NeonApiError && err.status === 404) {
      return;
    }
    throw err;
  }
}
