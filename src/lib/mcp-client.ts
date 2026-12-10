import { assertSafeHttpUrl } from "./safe-url";

const MCP_ACCEPT = "application/json, text/event-stream";

export interface McpToolInfo {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface McpCallResult {
  text: string;
  isError: boolean;
  content: unknown;
}

export function parseMcpPayload(raw: string): unknown {
  const trimmed = raw.trim();
  if (!trimmed) throw new Error("Empty MCP response");
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    return JSON.parse(trimmed);
  }

  const events: string[] = [];
  let data = "";
  for (const line of trimmed.split(/\r?\n/)) {
    if (line.startsWith("data:")) {
      data += line.slice(5).trim();
    } else if (line.trim() === "" && data) {
      events.push(data);
      data = "";
    }
  }
  if (data) events.push(data);
  if (events.length === 0) {
    throw new Error("MCP response had no JSON payload");
  }
  return JSON.parse(events[events.length - 1]);
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return null;
}

async function mcpPost(params: {
  url: URL;
  body: unknown;
  headers: Record<string, string>;
  timeoutMs?: number;
}): Promise<{ payload: unknown; sessionId: string | null }> {
  const res = await fetch(params.url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: MCP_ACCEPT,
      ...params.headers,
    },
    body: JSON.stringify(params.body),
    signal: AbortSignal.timeout(params.timeoutMs ?? 30000),
    redirect: "error",
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`MCP ${res.status}: ${text.slice(0, 300)}`);
  }
  const payload = text.trim() ? parseMcpPayload(text) : {};
  const record = asRecord(payload);
  const error = asRecord(record?.error);
  if (error) {
    throw new Error(String(error.message || "MCP request failed"));
  }
  return { payload, sessionId: res.headers.get("mcp-session-id") };
}

async function openMcpSession(params: {
  serverUrl: string;
  authHeader?: string;
  blockPrivateHosts: boolean;
}): Promise<{ url: URL; headers: Record<string, string> }> {
  const url = assertSafeHttpUrl(params.serverUrl, params.blockPrivateHosts);
  const headers: Record<string, string> = {};
  const auth = params.authHeader?.trim();
  if (auth) headers.Authorization = auth;

  const init = await mcpPost({
    url,
    headers,
    body: {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-03-26",
        capabilities: {},
        clientInfo: { name: "noderunner", version: "0.1.0" },
      },
    },
  });

  const result = asRecord(asRecord(init.payload)?.result);
  const protocolVersion = String(result?.protocolVersion || "2025-03-26");
  if (init.sessionId) headers["Mcp-Session-Id"] = init.sessionId;
  headers["MCP-Protocol-Version"] = protocolVersion;

  try {
    await mcpPost({
      url,
      headers,
      timeoutMs: 10000,
      body: { jsonrpc: "2.0", method: "notifications/initialized" },
    });
  } catch {
    // A server can ignore the initialized notification.
  }

  return { url, headers };
}

function readTools(payload: unknown): McpToolInfo[] {
  const result = asRecord(asRecord(payload)?.result);
  const tools = Array.isArray(result?.tools) ? result.tools : [];
  return tools.flatMap((tool) => {
    const record = asRecord(tool);
    if (!record || typeof record.name !== "string") return [];
    const schema = asRecord(record.inputSchema) ?? {
      type: "object",
      properties: {},
      additionalProperties: true,
    };
    return [
      {
        name: record.name,
        description: typeof record.description === "string" ? record.description : "",
        inputSchema: schema,
      },
    ];
  });
}

export async function listMcpTools(params: {
  serverUrl: string;
  authHeader?: string;
  blockPrivateHosts: boolean;
}): Promise<McpToolInfo[]> {
  const session = await openMcpSession(params);
  const listed = await mcpPost({
    url: session.url,
    headers: session.headers,
    body: { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} },
  });
  return readTools(listed.payload);
}

export async function callMcpTool(params: {
  serverUrl: string;
  toolName: string;
  args: Record<string, unknown>;
  authHeader?: string;
  blockPrivateHosts: boolean;
}): Promise<McpCallResult> {
  const session = await openMcpSession(params);
  const called = await mcpPost({
    url: session.url,
    headers: session.headers,
    timeoutMs: 45000,
    body: {
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: params.toolName, arguments: params.args },
    },
  });
  const result = asRecord(asRecord(called.payload)?.result) ?? {};
  const content = Array.isArray(result.content) ? result.content : [];
  const text = content
    .map((block) => {
      const record = asRecord(block);
      return typeof record?.text === "string" ? record.text : "";
    })
    .filter(Boolean)
    .join("\n\n");
  const isError = result.isError === true;
  if (isError) {
    throw new Error(text || `MCP tool ${params.toolName} failed`);
  }
  return { text, isError, content };
}
