import { NextResponse } from "next/server";
import {
  extractNeonApiKey,
  getCurrentUser,
  getProject,
  listOrganizations,
  listProjects,
  NeonApiError,
} from "@/lib/neon-api";
import { isSupportedRegion } from "@/lib/workflow-types";

export async function POST(request: Request) {
  try {
    const apiKey = extractNeonApiKey(request);
    let bodyProjectId: string | undefined;
    try {
      const body = (await request.json()) as { projectId?: string };
      if (typeof body?.projectId === "string" && body.projectId.trim()) {
        bodyProjectId = body.projectId.trim();
      }
    } catch {
      // optional JSON body
    }

    const [user, organizations] = await Promise.all([
      getCurrentUser(apiKey),
      listOrganizations(apiKey),
    ]);

    let projectsResult: { projects: Awaited<ReturnType<typeof getProject>>[]; isProjectScoped: boolean };
    if (bodyProjectId) {
      const project = await getProject(apiKey, bodyProjectId);
      projectsResult = { projects: [project], isProjectScoped: true };
    } else {
      projectsResult = await listProjects(
        apiKey,
        organizations.map((o) => o.id),
      );
    }

    const { projects, isProjectScoped } = projectsResult;
    const keyScope: "personal" | "organization" | "project" = isProjectScoped
      ? "project"
      : user
        ? "personal"
        : "organization";

    return NextResponse.json({
      user,
      organizations,
      isProjectScoped,
      keyScope,
      projects: projects.map((p) => ({
        id: p.id,
        name: p.name,
        region_id: p.region_id,
        org_id: p.org_id ?? null,
        pg_version: p.pg_version,
        created_at: p.created_at,
        updated_at: p.updated_at,
        supportedRegion: isSupportedRegion(p.region_id),
        hasIpAllow: Boolean(
          (p.settings?.allowed_ips?.ips?.length ?? 0) > 0 ||
            p.settings?.block_public_connections,
        ),
      })),
    });
  } catch (err) {
    const status = err instanceof NeonApiError ? err.status : 500;
    const message = err instanceof Error ? err.message : "Failed to connect to Neon";
    return NextResponse.json({ error: message }, { status });
  }
}
