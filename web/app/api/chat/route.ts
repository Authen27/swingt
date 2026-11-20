import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { getOwner } from "@/lib/supabase/server";
import { getAgent, SHARED_RULES, type AgentId } from "@/lib/agents";
import { loadDeskContext } from "@/lib/desk-context";

export const runtime = "nodejs";
export const maxDuration = 120;

const Body = z.object({
  agent: z.enum(["desk", "swing", "value", "risk", "macro", "funds", "compliance"]),
  page: z.string().max(200),
  pageContext: z.string().max(8000).optional(),
  messages: z
    .array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().min(1).max(8000) }))
    .min(1)
    .max(40),
});

const client = new Anthropic(); // reads ANTHROPIC_API_KEY (server-only env var)

export async function POST(req: Request) {
  const owner = await getOwner();
  if (!owner) return Response.json({ error: "unauthorized" }, { status: 401 });

  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "bad request" }, { status: 400 });
  const { agent: agentId, page, pageContext, messages } = parsed.data;
  if (messages[messages.length - 1].role !== "user") {
    return Response.json({ error: "last message must be from the user" }, { status: 400 });
  }

  const agent = getAgent(agentId);
  const desk = await loadDeskContext(owner.supabase, agentId as AgentId);

  const stream = client.beta.messages.stream({
    model: "claude-opus-5-5",
    max_tokens: 8000,
    output_config: { effort: "medium" },
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    system: [
      // Stable part first so it caches across turns and agents.
      { type: "text", text: SHARED_RULES },
      { type: "text", text: agent.prompt, cache_control: { type: "ephemeral" } },
      {
        type: "text",
        text: `CURRENT PAGE: ${page}\n\nPAGE CONTEXT (what the user is looking at):\n${pageContext || "none provided"}\n\nDESK CONTEXT (latest precomputed data, JSON):\n${desk}`,
      },
    ],
    messages,
  });

  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        for await (const event of stream) {
          if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
            controller.enqueue(encoder.encode(event.delta.text));
          }
        }
        const final = await stream.finalMessage();
        if (final.stop_reason === "refusal") {
          controller.enqueue(encoder.encode("\n\n_The model declined to answer this request._"));
        } else if (final.stop_reason === "max_tokens") {
          controller.enqueue(encoder.encode("\n\n_(Reply cut off at the length limit.)_"));
        }
      } catch (err) {
        const msg =
          err instanceof Anthropic.RateLimitError
            ? "Rate limited — try again in a minute."
            : err instanceof Anthropic.APIError
              ? `Assistant error (${err.status ?? "network"}).`
              : "Assistant unavailable.";
        controller.enqueue(encoder.encode(`\n\n_${msg}_`));
      } finally {
        controller.close();
      }
    },
  });

  return new Response(body, {
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
  });
}
