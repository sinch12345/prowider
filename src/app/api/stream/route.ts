import { getChangeSignature } from "@/lib/changes";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60; // seconds; we close at ~50s and the browser reconnects

const CHECK_EVERY_MS = 2000;
const MAX_LIFETIME_MS = 50_000;
const HEARTBEAT_MS = 15_000;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function GET(req: Request) {
  const encoder = new TextEncoder();
  let closed = false;

  const stream = new ReadableStream({
    async start(controller) {
      const send = (text: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(text));
        } catch {
          closed = true;
        }
      };
      const close = () => {
        if (closed) return;
        closed = true;
        try {
          controller.close();
        } catch {}
      };
      req.signal.addEventListener("abort", close);

      send("retry: 2000\n\n"); // browser reconnect delay

      const started = Date.now();
      let lastSig: string | null = null;
      let lastSent = Date.now();

      while (!closed && Date.now() - started < MAX_LIFETIME_MS) {
        try {
          const sig = await getChangeSignature();
          if (sig !== lastSig) {
            lastSig = sig;
            send(`event: version\ndata: ${JSON.stringify({ version: sig })}\n\n`);
            lastSent = Date.now();
          } else if (Date.now() - lastSent > HEARTBEAT_MS) {
            send(": ping\n\n"); // keeps proxies from closing an idle stream
            lastSent = Date.now();
          }
        } catch (e) {
          console.error("stream check failed", e); // transient DB error: try again next tick
        }
        await sleep(CHECK_EVERY_MS);
      }
      close();
    },
    cancel() {
      closed = true;
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}