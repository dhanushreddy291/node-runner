import { NextResponse } from "next/server";
import { z } from "zod";
import {
  createAiGatewayCredential,
  extractNeonApiKey,
  getBranchAiGateway,
  listAiGatewayModels,
  NeonApiError,
  resolveBranchDatabaseUrl,
} from "@/lib/neon-api";
import {
  ensureNodeRunnerSchema,
  introspectUserSchema,
  listWorkflows,
} from "@/lib/user-db";

const BodySchema = z.object({
  projectId: z.string().min(1),
  branchId: z.string().min(1),
  reuseAiToken: z.string().optional(),
});

export async function POST(request: Request) {
  try {
    const apiKey = extractNeonApiKey(request);
    const { projectId, branchId, reuseAiToken } = BodySchema.parse(
      await request.json(),
    );

    // 1. Resolve pooled DATABASE_URL for this branch
    const { databaseUrl, databaseName, roleName } =
      await resolveBranchDatabaseUrl(apiKey, projectId, branchId);

    // 2. Ensure noderunner schema exists inside the user's Postgres database
    await ensureNodeRunnerSchema(databaseUrl);

    // 3. Load workflows, introspect user tables, and probe AI Gateway in parallel
    const [workflows, tables, gatewayInfo] = await Promise.all([
      listWorkflows(databaseUrl),
      introspectUserSchema(databaseUrl),
      getBranchAiGateway(apiKey, projectId, branchId).catch(() => null),
    ]);

    let aiGateway: {
      enabled: boolean;
      baseUrl: string;
      token: string;
      models: Awaited<ReturnType<typeof listAiGatewayModels>>["models"];
      enabledModels: Awaited<ReturnType<typeof listAiGatewayModels>>["enabledModels"];
      unavailableReason?: string;
      recoveryUrl?: string;
    } | null = null;
    let aiGatewayError: string | null = null;

    if (gatewayInfo?.enabled && gatewayInfo.base_url) {
      try {
        let token = reuseAiToken?.trim() || "";
        if (!token) {
          const cred = await createAiGatewayCredential(apiKey, projectId, branchId);
          token = cred.api_token;
        }
        const modelInfo = await listAiGatewayModels(gatewayInfo.base_url, token);
        aiGateway = {
          enabled: true,
          baseUrl: gatewayInfo.base_url,
          token,
          models: modelInfo.models,
          enabledModels: modelInfo.enabledModels,
          unavailableReason: modelInfo.unavailableReason,
          recoveryUrl: modelInfo.recoveryUrl,
        };
      } catch (err) {
        aiGatewayError =
          err instanceof Error ? err.message : "Could not initialize AI Gateway";
      }
    }

    return NextResponse.json({
      databaseName,
      roleName,
      workflows,
      tables,
      aiGateway,
      aiGatewayError,
    });
  } catch (err) {
    const status = err instanceof NeonApiError ? err.status : 500;
    const message =
      err instanceof Error ? err.message : "Failed to initialize Neon branch";
    return NextResponse.json({ error: message }, { status });
  }
}
