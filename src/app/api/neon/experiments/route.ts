import { NextResponse } from "next/server";
import { z } from "zod";
import {
  createBranch,
  deleteBranch,
  extractNeonApiKey,
  getBranch,
  NeonApiError,
  waitForBranchDatabase,
} from "@/lib/neon-api";

const BodySchema = z.object({
  action: z.enum(["create", "delete"]),
  projectId: z.string().min(1),
  parentBranchId: z.string().min(1).optional(),
  branchId: z.string().min(1).optional(),
  workflowName: z.string().max(120).optional(),
});

function experimentBranchName(workflowName: string): string {
  const slug = workflowName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 28);
  const suffix = Math.random().toString(36).slice(2, 6);
  const base = slug.length >= 2 ? slug : "workflow";
  return `exp-${base}-${suffix}`.slice(0, 63);
}

function sevenDaysFromNow(): string {
  return new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)
    .toISOString()
    .replace(/\.\d{3}Z$/, "Z");
}

function isExpirationUnsupported(err: unknown): boolean {
  const message = err instanceof Error ? err.message : "";
  return /expir|ttl_interval|early access/i.test(message);
}

function isNameTaken(err: unknown): boolean {
  const message = err instanceof Error ? err.message : "";
  return /already exists|duplicate name|name is already/i.test(message);
}

async function createNamedBranch(
  apiKey: string,
  projectId: string,
  parentBranchId: string,
  workflowName: string,
  expiresAt: string | undefined,
) {
  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return await createBranch(apiKey, projectId, {
        name: experimentBranchName(workflowName),
        parentId: parentBranchId,
        expiresAt,
      });
    } catch (err) {
      lastError = err;
      if (isNameTaken(err) && attempt === 0) continue;
      throw err;
    }
  }
  throw lastError instanceof Error ? lastError : new Error("Could not create branch");
}

export async function POST(request: Request) {
  try {
    const apiKey = extractNeonApiKey(request);
    const body = BodySchema.parse(await request.json());

    if (body.action === "delete") {
      if (!body.branchId) {
        return NextResponse.json({ error: "branchId is required" }, { status: 400 });
      }
      const branch = await getBranch(apiKey, body.projectId, body.branchId);
      if (branch.default || branch.protected) {
        return NextResponse.json(
          { error: "This branch can't be deleted from Node Runner" },
          { status: 400 },
        );
      }
      await deleteBranch(apiKey, body.projectId, body.branchId);
      return NextResponse.json({ ok: true });
    }

    if (!body.parentBranchId) {
      return NextResponse.json({ error: "parentBranchId is required" }, { status: 400 });
    }

    const parent = await getBranch(apiKey, body.projectId, body.parentBranchId);
    const workflowName = body.workflowName?.trim() || "workflow";
    const expiresAt = sevenDaysFromNow();
    let created;
    let expirationSkipped = false;
    try {
      created = await createNamedBranch(
        apiKey,
        body.projectId,
        parent.id,
        workflowName,
        expiresAt,
      );
    } catch (err) {
      if (!isExpirationUnsupported(err)) throw err;
      expirationSkipped = true;
      created = await createNamedBranch(
        apiKey,
        body.projectId,
        parent.id,
        workflowName,
        undefined,
      );
    }

    try {
      await waitForBranchDatabase(apiKey, body.projectId, created.branch.id);
    } catch (err) {
      await deleteBranch(apiKey, body.projectId, created.branch.id).catch(() => {});
      const message = err instanceof Error ? err.message : "Branch compute did not become ready";
      return NextResponse.json(
        { error: `Experiment branch did not become ready, so it was removed. ${message}` },
        { status: 504 },
      );
    }

    return NextResponse.json({
      branch: created.branch,
      expiresAt: expirationSkipped ? null : (created.branch.expires_at ?? expiresAt),
      expirationSkipped,
    });
  } catch (err) {
    const status = err instanceof NeonApiError ? err.status : 400;
    const message = err instanceof Error ? err.message : "Could not update the experiment branch";
    return NextResponse.json({ error: message }, { status });
  }
}
