import { z } from "zod";
import { CustomFunctionStepSchema } from "./workflow-types";

const CompiledFunctionSchema = z.object({
  description: z.string().min(1).max(400),
  inputSchema: z.record(z.string(), z.unknown()),
  steps: z.array(CustomFunctionStepSchema).min(1).max(8),
});

export type CompiledFunction = z.infer<typeof CompiledFunctionSchema>;

function parseModelJson(content: string): unknown {
  try {
    return JSON.parse(content);
  } catch {
    const fenced = content.match(/```(?:json)?\s*([\s\S]*?)```/i);
    const candidate = fenced ? fenced[1].trim() : content.match(/\{[\s\S]*\}/)?.[0];
    if (!candidate) {
      throw new Error("The model did not return JSON");
    }
    return JSON.parse(candidate);
  }
}

function buildCompilerPrompt(): string {
  return `You compile a user's description or pseudocode into a Node Runner function. The function is data, not JavaScript. Return one JSON object and nothing else.

{
  "description": "One sentence describing the function",
  "inputSchema": {
    "type": "object",
    "properties": {
      "query": { "type": "string", "description": "Value the model may pass when it calls this function" }
    },
    "required": []
  },
  "steps": [
    { "op": "template", "as": "title", "template": "Hello {{input.name}}" },
    { "op": "http", "as": "page", "method": "GET", "url": "https://example.com", "headers": {}, "body": "", "timeoutMs": 15000 },
    { "op": "pick", "as": "headline", "from": "steps.page.data.title" }
  ]
}

Rules:
- Use 1 to 6 steps. Each "as" name is unique and matches [A-Za-z_][A-Za-z0-9_]{0,40}.
- ops are only "template", "http", and "pick". Never emit JavaScript, SQL, eval, or filesystem access.
- template reads {{prev}}, {{input.field}}, {{steps.name}}, {{trigger.body}}, {{secrets.KEY}}, and {{nodes.id.field}}.
- http calls a public https URL. Put API keys in headers or the URL as {{secrets.KEY}}, never as a literal token.
- pick copies one value. "from" is a path such as prev.title, input.query, or steps.page.data.id.
- inputSchema is a JSON Schema object. Include a property only when a caller should pass that value.
- Translate the requested behavior. Do not wrap the user's pseudocode in a string and return it.`;
}

async function requestCompilation(params: {
  baseUrl: string;
  token: string;
  model: string;
  source: string;
  temperature?: number;
}): Promise<Response> {
  const payload: Record<string, unknown> = {
    model: params.model,
    messages: [
      { role: "system", content: buildCompilerPrompt() },
      { role: "user", content: params.source },
    ],
  };
  if (params.temperature !== undefined) payload.temperature = params.temperature;
  return fetch(`${params.baseUrl}/v1/chat/completions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${params.token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(90000),
  });
}

export async function compileCustomFunction(params: {
  baseUrl: string;
  token: string;
  model: string;
  source: string;
}): Promise<CompiledFunction> {
  const base = params.baseUrl.replace(/\/+$/, "");
  let res = await requestCompilation({ ...params, baseUrl: base, temperature: 0.1 });
  let rawText = await res.text();
  if (!res.ok && /temperature/i.test(rawText)) {
    res = await requestCompilation({ ...params, baseUrl: base });
    rawText = await res.text();
  }
  if (!res.ok) {
    throw new Error(`Neon AI Gateway returned ${res.status}: ${rawText.slice(0, 400)}`);
  }
  const json = JSON.parse(rawText) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const content = json.choices?.[0]?.message?.content?.trim() ?? "";
  if (!content) throw new Error("Neon AI Gateway returned an empty response");

  const parsedRaw = parseModelJson(content);
  const record =
    parsedRaw && typeof parsedRaw === "object" && !Array.isArray(parsedRaw)
      ? (parsedRaw as Record<string, unknown>)
      : null;
  if (record) {
    const schema = record.inputSchema;
    const schemaRecord =
      schema && typeof schema === "object" && !Array.isArray(schema)
        ? (schema as Record<string, unknown>)
        : null;
    if (!schemaRecord || schemaRecord.type !== "object") {
      record.inputSchema = {
        type: "object",
        properties: {},
        additionalProperties: true,
      };
    }
    if (typeof record.description !== "string" || !record.description.trim()) {
      record.description = params.source.replace(/\s+/g, " ").slice(0, 180);
    }
  }

  const validated = CompiledFunctionSchema.safeParse(record);
  if (!validated.success) {
    throw new Error(
      "The model returned steps this node cannot run. Describe the behavior again, without asking it to execute raw code.",
    );
  }
  return validated.data;
}
