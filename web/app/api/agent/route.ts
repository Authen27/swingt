import { z } from "zod";
import { deskProvider } from "@/lib/agent/desk-provider";
import type { AgentProvider } from "@/lib/agent/types";

export const runtime = "nodejs";
export const maxDuration = 60;

const Body = z.object({
  agent: z.string().max(20),
  page: z.string().max(200),
  pageContext: z.record(z.string(), z.unknown()).default({}),
  messages: z.array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().max(4000) })).min(1).max(40),
});

/** The desk pipeline always runs; BEDROCK_MODEL_ID switches request interpretation to Amazon Bedrock (rules fallback). */
function provider(): AgentProvider | null {
  const p = process.env.AGENT_PROVIDER ?? "desk";
  return p === "desk" ? deskProvider : null;
}

export async function POST(req: Request) {
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "invalid request" }, { status: 400 });
  const p = provider();
  if (!p) return Response.json({ error: "agent provider not configured" }, { status: 501 });

  const enc = new TextEncoder();
  const stream = new ReadableStream({
    async start(ctl) {
      try {
        for await (const ev of p.stream(parsed.data)) ctl.enqueue(enc.encode(JSON.stringify(ev) + "\n"));
      } catch {
        ctl.enqueue(enc.encode(JSON.stringify({ type: "error", message: "The agent failed to respond." }) + "\n"));
      } finally {
        ctl.close();
      }
    },
  });
  return new Response(stream, { headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store" } });
}
