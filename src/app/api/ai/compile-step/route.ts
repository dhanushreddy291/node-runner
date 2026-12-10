import { NextResponse } from "next/server";
import { z } from "zod";
import { compileCustomFunction } from "@/lib/step-compiler";

const BodySchema = z.object({
  source: z.string().min(1).max(8000),
  model: z.string().min(1),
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
    const result = await compileCustomFunction({
      baseUrl,
      token,
      model: body.model,
      source: body.source,
    });
    return NextResponse.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to compile this function";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
