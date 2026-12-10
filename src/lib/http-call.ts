import { assertSafeHttpUrl } from "./safe-url";

export async function executeHttpCall(params: {
  method: string;
  url: string;
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  blockPrivateHosts?: boolean;
}): Promise<{ status: number; ok: boolean; data: unknown }> {
  const method = params.method.toUpperCase();
  const url = assertSafeHttpUrl(params.url, Boolean(params.blockPrivateHosts));
  const timeoutMs = Math.min(Math.max(Number(params.timeoutMs || 15000), 500), 60000);
  const headers = { ...(params.headers || {}) };

  let body: string | undefined;
  if (method !== "GET" && method !== "HEAD" && params.body) {
    body = params.body;
    if (!Object.keys(headers).some((key) => key.toLowerCase() === "content-type")) {
      headers["Content-Type"] = "application/json";
    }
  }

  const res = await fetch(url.toString(), {
    method,
    headers,
    body,
    signal: AbortSignal.timeout(timeoutMs),
  });

  const text = await res.text();
  let data: unknown = text;
  try {
    data = JSON.parse(text);
  } catch {
    // Keep the text body.
  }

  if (!res.ok) {
    throw new Error(`HTTP ${res.status} ${res.statusText}: ${text.slice(0, 300)}`);
  }

  return { status: res.status, ok: res.ok, data };
}
