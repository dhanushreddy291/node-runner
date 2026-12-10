import { z } from "zod";
import { executeHttpCall } from "./http-call";
import { getByPath, resolveTemplateString, type TemplateScope } from "./templates";
import { CustomFunctionStepSchema } from "./workflow-types";

function resolvedString(value: unknown): string {
  if (typeof value === "string") return value;
  if (value === undefined || value === null) return "";
  return JSON.stringify(value);
}

export async function runCustomFunction(
  steps: unknown,
  scope: TemplateScope,
  options: { blockPrivateHosts?: boolean },
): Promise<{ result: unknown; steps: Record<string, unknown> }> {
  const parsed = z.array(CustomFunctionStepSchema).max(8).safeParse(steps);
  if (!parsed.success) {
    const detail = parsed.error.issues
      .map((issue) => issue.message)
      .slice(0, 3)
      .join("; ");
    throw new Error(`This function's steps are invalid. ${detail}`);
  }
  if (parsed.data.length === 0) {
    throw new Error("This function has no steps. Describe what it should do, then compile it.");
  }

  const localSteps: Record<string, unknown> = {};
  const localScope: TemplateScope = { ...scope, steps: localSteps };
  let last: unknown = null;

  for (const step of parsed.data) {
    if (Object.prototype.hasOwnProperty.call(localSteps, step.as)) {
      throw new Error(`Function step "${step.as}" is declared more than once`);
    }

    let value: unknown;
    if (step.op === "template") {
      value = resolveTemplateString(step.template, localScope);
    } else if (step.op === "pick") {
      const picked = getByPath(localScope, step.from);
      value = picked === undefined ? null : picked;
    } else {
      const url = resolvedString(resolveTemplateString(step.url, localScope)).trim();
      const headers: Record<string, string> = {};
      for (const [key, header] of Object.entries(step.headers || {})) {
        if (key.trim()) {
          headers[key] = resolvedString(resolveTemplateString(header, localScope));
        }
      }
      const body = step.body
        ? resolvedString(resolveTemplateString(step.body, localScope))
        : undefined;
      value = await executeHttpCall({
        method: step.method,
        url,
        headers,
        body,
        timeoutMs: step.timeoutMs,
        blockPrivateHosts: options.blockPrivateHosts,
      });
    }

    localSteps[step.as] = value;
    last = value;
  }

  return { result: last, steps: localSteps };
}
