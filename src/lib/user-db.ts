import { Client } from "pg";
import {
  makeFunctionSlug,
  type ExecutionRecord,
  type NodeExecutionResult,
  type WorkflowDefinition,
  type WorkflowRecord,
  type WorkflowVersionRecord,
} from "./workflow-types";

/**
 * Opens a short-lived Postgres client against the user's selected Neon branch.
 * Nothing is stored server-side; the connection closes cleanly in `finally`.
 */
export async function withUserDb<T>(
  databaseUrl: string,
  fn: (client: Client) => Promise<T>,
): Promise<T> {
  const client = new Client({
    connectionString: databaseUrl,
    connectionTimeoutMillis: 15000,
    query_timeout: 30000,
  });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end().catch(() => {});
  }
}

export const NODERUNNER_SCHEMA_SQL = `
CREATE SCHEMA IF NOT EXISTS noderunner;

CREATE TABLE IF NOT EXISTS noderunner.workflows (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  slug TEXT NOT NULL UNIQUE,
  definition JSONB NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  deployed_version INTEGER,
  invocation_url TEXT,
  webhook_secret_hint TEXT,
  trigger_id TEXT,
  trigger_cron TEXT,
  status TEXT NOT NULL DEFAULT 'draft',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS noderunner.workflow_versions (
  id TEXT PRIMARY KEY,
  workflow_id TEXT NOT NULL REFERENCES noderunner.workflows(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  definition JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(workflow_id, version)
);

CREATE TABLE IF NOT EXISTS noderunner.executions (
  id TEXT PRIMARY KEY,
  workflow_id TEXT NOT NULL REFERENCES noderunner.workflows(id) ON DELETE CASCADE,
  workflow_version INTEGER NOT NULL DEFAULT 1,
  mode TEXT NOT NULL DEFAULT 'test',
  status TEXT NOT NULL DEFAULT 'running',
  trigger_input JSONB,
  node_results JSONB NOT NULL DEFAULT '[]'::jsonb,
  final_output JSONB,
  error TEXT,
  duration_ms INTEGER,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_noderunner_executions_wf_started
  ON noderunner.executions (workflow_id, started_at DESC);

CREATE INDEX IF NOT EXISTS idx_noderunner_versions_wf_ver
  ON noderunner.workflow_versions (workflow_id, version DESC);
`;

export async function ensureNodeRunnerSchema(databaseUrl: string): Promise<void> {
  await withUserDb(databaseUrl, async (client) => {
    await client.query(NODERUNNER_SCHEMA_SQL);
  });
}

export interface TableSchemaSummary {
  schema: string;
  table: string;
  columns: Array<{ name: string; type: string; nullable: boolean }>;
}

export async function introspectUserSchema(
  databaseUrl: string,
): Promise<TableSchemaSummary[]> {
  return withUserDb(databaseUrl, async (client) => {
    const { rows } = await client.query<{
      table_schema: string;
      table_name: string;
      column_name: string;
      data_type: string;
      is_nullable: string;
    }>(`
      SELECT table_schema, table_name, column_name, data_type, is_nullable
      FROM information_schema.columns
      WHERE table_schema NOT IN ('pg_catalog', 'information_schema', 'neon_auth', 'noderunner')
      ORDER BY table_schema, table_name, ordinal_position
      LIMIT 400
    `);

    const map = new Map<string, TableSchemaSummary>();
    for (const r of rows) {
      const key = `${r.table_schema}.${r.table_name}`;
      let entry = map.get(key);
      if (!entry) {
        entry = { schema: r.table_schema, table: r.table_name, columns: [] };
        map.set(key, entry);
      }
      entry.columns.push({
        name: r.column_name,
        type: r.data_type,
        nullable: r.is_nullable === "YES",
      });
    }
    return Array.from(map.values());
  });
}

export async function listWorkflows(databaseUrl: string): Promise<WorkflowRecord[]> {
  return withUserDb(databaseUrl, async (client) => {
    const { rows } = await client.query<WorkflowRecord>(
      `SELECT * FROM noderunner.workflows ORDER BY updated_at DESC`,
    );
    return rows;
  });
}

export async function getWorkflow(
  databaseUrl: string,
  workflowId: string,
): Promise<WorkflowRecord | null> {
  return withUserDb(databaseUrl, async (client) => {
    const { rows } = await client.query<WorkflowRecord>(
      `SELECT * FROM noderunner.workflows WHERE id = $1`,
      [workflowId],
    );
    return rows[0] ?? null;
  });
}

export async function createWorkflow(
  databaseUrl: string,
  params: {
    name: string;
    description?: string;
    definition: WorkflowDefinition;
    summary?: string;
  },
): Promise<WorkflowRecord> {
  const id = `wf_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
  const slug = makeFunctionSlug(params.name, id);
  const versionId = `ver_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;

  return withUserDb(databaseUrl, async (client) => {
    await client.query("BEGIN");
    try {
      const { rows } = await client.query<WorkflowRecord>(
        `INSERT INTO noderunner.workflows (id, name, description, slug, definition, version, status)
         VALUES ($1, $2, $3, $4, $5::jsonb, 1, 'draft')
         RETURNING *`,
        [id, params.name, params.description ?? "", slug, JSON.stringify(params.definition)],
      );
      await client.query(
        `INSERT INTO noderunner.workflow_versions (id, workflow_id, version, summary, definition)
         VALUES ($1, $2, 1, $3, $4::jsonb)`,
        [versionId, id, params.summary ?? "Initial version", JSON.stringify(params.definition)],
      );
      await client.query("COMMIT");
      return rows[0];
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    }
  });
}

export async function saveWorkflowVersion(
  databaseUrl: string,
  params: {
    workflowId: string;
    name?: string;
    description?: string;
    definition: WorkflowDefinition;
    summary?: string;
  },
): Promise<WorkflowRecord> {
  const versionId = `ver_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;

  return withUserDb(databaseUrl, async (client) => {
    await client.query("BEGIN");
    try {
      const { rows: existingRows } = await client.query<WorkflowRecord>(
        `SELECT * FROM noderunner.workflows WHERE id = $1 FOR UPDATE`,
        [params.workflowId],
      );
      const existing = existingRows[0];
      if (!existing) {
        throw new Error("Workflow not found");
      }

      const nextVersion = existing.version + 1;
      const { rows } = await client.query<WorkflowRecord>(
        `UPDATE noderunner.workflows
         SET name = COALESCE($2, name),
             description = COALESCE($3, description),
             definition = $4::jsonb,
             version = $5,
             updated_at = NOW()
         WHERE id = $1
         RETURNING *`,
        [
          params.workflowId,
          params.name ?? null,
          params.description ?? null,
          JSON.stringify(params.definition),
          nextVersion,
        ],
      );

      await client.query(
        `INSERT INTO noderunner.workflow_versions (id, workflow_id, version, summary, definition)
         VALUES ($1, $2, $3, $4, $5::jsonb)`,
        [
          versionId,
          params.workflowId,
          nextVersion,
          params.summary ?? `Saved version v${nextVersion}`,
          JSON.stringify(params.definition),
        ],
      );
      await client.query("COMMIT");
      return rows[0];
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    }
  });
}

/**
 * Writes a workflow graph onto a branch.
 * An existing row keeps its function slug so the live URL stays stable.
 * A new row is inserted when the experiment created the workflow after the fork.
 */
export async function copyWorkflowOntoBranch(
  databaseUrl: string,
  params: {
    id: string;
    name: string;
    description: string;
    slug: string;
    definition: WorkflowDefinition;
    summary: string;
  },
): Promise<WorkflowRecord> {
  const versionId = `ver_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;

  return withUserDb(databaseUrl, async (client) => {
    await client.query("BEGIN");
    try {
      const { rows: existingRows } = await client.query<WorkflowRecord>(
        `SELECT * FROM noderunner.workflows WHERE id = $1 FOR UPDATE`,
        [params.id],
      );
      const existing = existingRows[0];

      if (existing) {
        const nextVersion = existing.version + 1;
        const { rows } = await client.query<WorkflowRecord>(
          `UPDATE noderunner.workflows
           SET name = $2,
               description = $3,
               definition = $4::jsonb,
               version = $5,
               updated_at = NOW()
           WHERE id = $1
           RETURNING *`,
          [
            params.id,
            params.name,
            params.description,
            JSON.stringify(params.definition),
            nextVersion,
          ],
        );
        await client.query(
          `INSERT INTO noderunner.workflow_versions (id, workflow_id, version, summary, definition)
           VALUES ($1, $2, $3, $4, $5::jsonb)`,
          [
            versionId,
            params.id,
            nextVersion,
            params.summary,
            JSON.stringify(params.definition),
          ],
        );
        await client.query("COMMIT");
        return rows[0];
      }

      let slug = params.slug;
      const clash = await client.query<{ id: string }>(
        `SELECT id FROM noderunner.workflows WHERE slug = $1`,
        [slug],
      );
      if (clash.rows.length > 0) {
        slug = makeFunctionSlug(params.name, params.id);
      }

      const { rows } = await client.query<WorkflowRecord>(
        `INSERT INTO noderunner.workflows (id, name, description, slug, definition, version, status)
         VALUES ($1, $2, $3, $4, $5::jsonb, 1, 'draft')
         RETURNING *`,
        [params.id, params.name, params.description, slug, JSON.stringify(params.definition)],
      );
      await client.query(
        `INSERT INTO noderunner.workflow_versions (id, workflow_id, version, summary, definition)
         VALUES ($1, $2, 1, $3, $4::jsonb)`,
        [versionId, params.id, params.summary, JSON.stringify(params.definition)],
      );
      await client.query("COMMIT");
      return rows[0];
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    }
  });
}

export async function updateWorkflowDeployment(
  databaseUrl: string,
  params: {
    workflowId: string;
    deployedVersion: number;
    invocationUrl: string;
    webhookSecretHint?: string | null;
    triggerId?: string | null;
    triggerCron?: string | null;
    status: "deployed" | "error";
  },
): Promise<WorkflowRecord> {
  return withUserDb(databaseUrl, async (client) => {
    const { rows } = await client.query<WorkflowRecord>(
      `UPDATE noderunner.workflows
       SET deployed_version = $2,
           invocation_url = $3,
           webhook_secret_hint = COALESCE($4, webhook_secret_hint),
           trigger_id = $5,
           trigger_cron = $6,
           status = $7,
           updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [
        params.workflowId,
        params.deployedVersion,
        params.invocationUrl,
        params.webhookSecretHint ?? null,
        params.triggerId ?? null,
        params.triggerCron ?? null,
        params.status,
      ],
    );
    return rows[0];
  });
}

export async function deleteWorkflow(
  databaseUrl: string,
  workflowId: string,
): Promise<void> {
  await withUserDb(databaseUrl, async (client) => {
    await client.query(`DELETE FROM noderunner.workflows WHERE id = $1`, [workflowId]);
  });
}

export async function listWorkflowVersions(
  databaseUrl: string,
  workflowId: string,
): Promise<WorkflowVersionRecord[]> {
  return withUserDb(databaseUrl, async (client) => {
    const { rows } = await client.query<WorkflowVersionRecord>(
      `SELECT * FROM noderunner.workflow_versions
       WHERE workflow_id = $1
       ORDER BY version DESC
       LIMIT 50`,
      [workflowId],
    );
    return rows;
  });
}

export async function restoreWorkflowVersion(
  databaseUrl: string,
  workflowId: string,
  targetVersion: number,
): Promise<WorkflowRecord> {
  const version = await withUserDb(databaseUrl, async (client) => {
    const { rows } = await client.query<WorkflowVersionRecord>(
      `SELECT * FROM noderunner.workflow_versions
       WHERE workflow_id = $1 AND version = $2`,
      [workflowId, targetVersion],
    );
    return rows[0] ?? null;
  });

  if (!version) {
    throw new Error(`Version v${targetVersion} not found`);
  }

  return saveWorkflowVersion(databaseUrl, {
    workflowId,
    definition: version.definition,
    summary: `Restored from v${targetVersion}`,
  });
}

export async function listExecutions(
  databaseUrl: string,
  workflowId: string,
  limit = 30,
): Promise<ExecutionRecord[]> {
  return withUserDb(databaseUrl, async (client) => {
    const { rows } = await client.query<ExecutionRecord>(
      `SELECT * FROM noderunner.executions
       WHERE workflow_id = $1
       ORDER BY started_at DESC
       LIMIT $2`,
      [workflowId, limit],
    );
    return rows;
  });
}

export async function recordExecution(
  databaseUrl: string,
  params: {
    workflowId: string;
    workflowVersion: number;
    mode: "test" | "webhook" | "schedule";
    status: "success" | "error";
    triggerInput: unknown;
    nodeResults: NodeExecutionResult[];
    finalOutput: unknown;
    error: string | null;
    durationMs: number;
  },
): Promise<ExecutionRecord> {
  const id = `exec_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`;
  return withUserDb(databaseUrl, async (client) => {
    const { rows } = await client.query<ExecutionRecord>(
      `INSERT INTO noderunner.executions
        (id, workflow_id, workflow_version, mode, status, trigger_input, node_results, final_output, error, duration_ms, finished_at)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8::jsonb, $9, $10, NOW())
       RETURNING *`,
      [
        id,
        params.workflowId,
        params.workflowVersion,
        params.mode,
        params.status,
        JSON.stringify(params.triggerInput ?? {}),
        JSON.stringify(params.nodeResults ?? []),
        JSON.stringify(params.finalOutput ?? null),
        params.error,
        params.durationMs,
      ],
    );
    return rows[0];
  });
}
