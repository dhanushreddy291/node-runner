import { normalizeSecretKey } from "./workflow-types";

export interface TemplateScope {
  trigger: {
    mode: "test" | "webhook" | "schedule";
    method?: string;
    path?: string;
    headers?: Record<string, string>;
    query?: Record<string, string>;
    body?: unknown;
    scheduledAt?: string;
  };
  nodes: Record<string, unknown>;
  prev: unknown;
  secrets: Record<string, string>;
  env: Record<string, string>;
  meta: {
    startedAt: string;
    workflowName: string;
  };
  /** Present only when a model invokes this node as a tool. */
  input?: unknown;
  /** Named values produced while a custom function is running. */
  steps?: Record<string, unknown>;
}

export function getByPath(obj: unknown, path: string): unknown {
  const trimmed = path.trim();
  const parts = trimmed.split(".");
  if ((parts[0] === "secrets" || parts[0] === "env") && parts.length >= 2) {
    const rawKey = parts.slice(1).join(".");
    const normalized = normalizeSecretKey(rawKey);
    const scopeObj = obj as TemplateScope;
    const val = scopeObj.secrets?.[rawKey] ?? scopeObj.secrets?.[normalized];
    if (val === undefined || val === "") {
      throw new Error(
        `Missing required workflow key "${normalized}". Add it in Workflow Keys before running or deploying.`,
      );
    }
    return val;
  }

  let cur: unknown = obj;
  for (const part of parts) {
    if (cur === null || cur === undefined) return undefined;
    if (Array.isArray(cur)) {
      const idx = Number(part);
      cur = Number.isInteger(idx) ? cur[idx] : undefined;
    } else if (typeof cur === "object") {
      cur = (cur as Record<string, unknown>)[part];
    } else {
      return undefined;
    }
  }
  return cur;
}

export function resolveTemplateString(template: string, scope: TemplateScope): unknown {
  const singleMatch = template.match(/^\s*\{\{([^{}]+)\}\}\s*$/);
  if (singleMatch) {
    const val = getByPath(scope, singleMatch[1]);
    return val === undefined ? "" : val;
  }

  return template.replace(/\{\{([^{}]+)\}\}/g, (_match, expr: string) => {
    const val = getByPath(scope, expr);
    if (val === undefined || val === null) return "";
    if (typeof val === "object") return JSON.stringify(val);
    return String(val);
  });
}

export function resolveDeep(value: unknown, scope: TemplateScope): unknown {
  if (typeof value === "string") {
    return resolveTemplateString(value, scope);
  }
  if (Array.isArray(value)) {
    return value.map((item) => resolveDeep(item, scope));
  }
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
      out[key] = resolveDeep(inner, scope);
    }
    return out;
  }
  return value;
}

export function toolInput(scope: TemplateScope): Record<string, unknown> {
  const input = scope.input;
  if (input && typeof input === "object" && !Array.isArray(input)) {
    return input as Record<string, unknown>;
  }
  return {};
}
