import { NextResponse } from "next/server";
import { z } from "zod";
import { listMcpTools } from "@/lib/mcp-client";

const BodySchema = z.object({
  serverUrl: z.string().min(1).max(500),
  authHeader: z.string().max(2000).optional(),
});

export async function POST(request: Request) {
  try {
    const body = BodySchema.parse(await request.json());
    const tools = await listMcpTools({
      serverUrl: body.serverUrl,
      authHeader: body.authHeader,
      blockPrivateHosts: true,
    });
    return NextResponse.json({ tools });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to list MCP tools";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
