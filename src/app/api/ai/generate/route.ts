import { NextResponse } from "next/server";
import { z } from "zod";
import { generateWorkflowWithAi } from "@/lib/ai-generator";
import { WorkflowDefinitionSchema } from "@/lib/workflow-types";

const BodySchema = z.object({
  prompt: z.string().min(1).max(4000),
  model: z.string().min(1),
  history: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string(),
      }),
    )
    .default([]),
  tables: z
    .array(
      z.object({
        schema: z.string(),
        table: z.string(),
        columns: z.array(
          z.object({
            name: z.string(),
            type: z.string(),
            nullable: z.boolean(),
          }),
        ),
      }),
    )
    .default([]),
  currentWorkflow: WorkflowDefinitionSchema.optional(),
  currentName: z.string().optional(),
});

export async function POST(request: Request) {
  try {
    const baseUrl = request.headers.get("x-neon-ai-base-url")?.trim();
    const token = request.headers.get("x-neon-ai-token")?.trim();

    if (!baseUrl || !token) {
      return NextResponse.json(
        {
          error:
            "Missing Neon AI Gateway session headers. Ensure your selected Neon branch supports AI Gateway and has prepaid credits enabled.",
        },
        { status: 400 },
      );
    }

    const body = BodySchema.parse(await request.json());

    const result = await generateWorkflowWithAi({
      baseUrl,
      token,
      model: body.model,
      prompt: body.prompt,
      history: body.history,
      tables: body.tables,
      currentWorkflow: body.currentWorkflow,
      currentName: body.currentName,
    });

    return NextResponse.json(result);
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to generate workflow with AI Gateway";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
