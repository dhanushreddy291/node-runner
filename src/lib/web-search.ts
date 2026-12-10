export interface WebSource {
  title: string;
  domain: string;
  uri: string;
}

export interface WebSearchResult {
  text: string;
  searchText: string;
  queries: string[];
  sources: WebSource[];
  searchModel: string;
  model: string;
  usage: unknown;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return null;
}

export function parseGeminiSearchResponse(json: unknown): {
  searchText: string;
  queries: string[];
  sources: WebSource[];
} {
  const root = asRecord(json);
  const candidates = Array.isArray(root?.candidates) ? root.candidates : [];
  const candidate = asRecord(candidates[0]);
  const content = asRecord(candidate?.content);
  const parts = Array.isArray(content?.parts) ? content.parts : [];
  const searchText = parts
    .map((part) => {
      const record = asRecord(part);
      return typeof record?.text === "string" ? record.text : "";
    })
    .filter(Boolean)
    .join("\n")
    .trim();

  const metadata = asRecord(candidate?.groundingMetadata);
  const queries = Array.isArray(metadata?.webSearchQueries)
    ? metadata.webSearchQueries.filter((query): query is string => typeof query === "string")
    : [];
  const chunks = Array.isArray(metadata?.groundingChunks) ? metadata.groundingChunks : [];
  const sources: WebSource[] = [];
  const seen = new Set<string>();
  for (const chunk of chunks) {
    const web = asRecord(asRecord(chunk)?.web);
    if (!web) continue;
    const uri = typeof web.uri === "string" ? web.uri : "";
    const domain = typeof web.domain === "string" ? web.domain : "";
    const title = typeof web.title === "string" ? web.title : domain;
    const key = uri || `${domain}|${title}`;
    if (!key || seen.has(key)) continue;
    seen.add(key);
    sources.push({ title, domain, uri });
  }

  return { searchText, queries, sources: sources.slice(0, 12) };
}

/** UTC calendar day, sent with every Gemini Google Search so "latest" stays current. */
export function formatSearchDate(now = new Date()): string {
  const year = now.getUTCFullYear();
  const month = String(now.getUTCMonth() + 1).padStart(2, "0");
  const day = String(now.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function withSearchDate(text: string, now = new Date()): string {
  const line = `Today's date: ${formatSearchDate(now)}`;
  const trimmed = text.trim();
  if (trimmed === line || trimmed.startsWith(`${line}\n`)) return trimmed;
  return `${line}\n\n${trimmed}`;
}

export async function runWebSearch(params: {
  baseUrl: string;
  token: string;
  query: string;
  searchModel: string;
  model: string;
  instruction: string;
  temperature: number;
}): Promise<WebSearchResult> {
  const base = params.baseUrl.replace(/\/+$/, "");
  const headers = {
    Authorization: `Bearer ${params.token}`,
    "Content-Type": "application/json",
  };
  const datedQuery = withSearchDate(params.query);

  const searchRes = await fetch(
    `${base}/gemini/v1beta/models/${encodeURIComponent(params.searchModel)}:generateContent`,
    {
      method: "POST",
      headers,
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: datedQuery }] }],
        tools: [{ google_search: {} }],
      }),
      signal: AbortSignal.timeout(90000),
    },
  );
  const searchBody = await searchRes.text();
  if (!searchRes.ok) {
    throw new Error(
      `Google search failed (${searchRes.status}): ${searchBody.slice(0, 400)}`,
    );
  }

  let searchJson: unknown;
  try {
    searchJson = JSON.parse(searchBody);
  } catch {
    throw new Error("Google search returned a response that was not JSON");
  }
  const grounded = parseGeminiSearchResponse(searchJson);
  const sourceLines =
    grounded.sources.length > 0
      ? grounded.sources
          .map((source) => `- ${source.domain || source.title}${source.uri ? ` (${source.uri})` : ""}`)
          .join("\n")
      : "(none)";
  const findings = grounded.searchText.slice(0, 12000) || "(no grounded text)";

  const answerRes = await fetch(`${base}/v1/chat/completions`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      model: params.model,
      temperature: params.temperature,
      messages: [
        { role: "system", content: params.instruction },
        {
          role: "user",
          content: withSearchDate(
            `Question:\n${params.query}\n\nWeb findings:\n${findings}\n\nSources:\n${sourceLines}`,
          ),
        },
      ],
    }),
    signal: AbortSignal.timeout(90000),
  });
  const answerBody = await answerRes.text();
  if (!answerRes.ok) {
    throw new Error(
      `Base model failed (${answerRes.status}): ${answerBody.slice(0, 400)}`,
    );
  }
  const answerJson = JSON.parse(answerBody) as {
    choices?: Array<{ message?: { content?: string } }>;
    usage?: unknown;
    model?: string;
  };
  const text = answerJson.choices?.[0]?.message?.content ?? "";
  if (!text.trim()) {
    throw new Error("The base model returned an empty answer");
  }

  return {
    text,
    searchText: grounded.searchText,
    queries: grounded.queries,
    sources: grounded.sources,
    searchModel: params.searchModel,
    model: answerJson.model || params.model,
    usage: answerJson.usage ?? null,
  };
}
