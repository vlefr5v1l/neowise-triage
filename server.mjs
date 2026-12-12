import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { json as readJson } from "node:stream/consumers";
import { pathToFileURL } from "node:url";
import { classify } from "./mock-ai.mjs";

const html = await readFile(new URL("./index.html", import.meta.url));
const topics = new Set(["delivery", "pricing", "other"]);
const manual = { status: "manual_review", topic: null, draft: null };
const modelTimeoutMs = 300;

function json(response, status, body) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(body));
}

async function suggest(text) {
  const controller = new AbortController();
  let timer;

  // Срок ожидания действует и для провайдера, который игнорирует сигнал отмены.
  const deadline = new Promise((resolve) => {
    timer = setTimeout(() => {
      controller.abort();
      resolve(null);
    }, modelTimeoutMs);
  });

  try {
    const prediction = classify(text, { signal: controller.signal });
    const raw = await Promise.race([prediction, deadline]);
    if (raw === null) return manual;

    const result = JSON.parse(raw);
    if (!topics.has(result?.topic) || typeof result.draft !== "string") return manual;
    const draft = result.draft.trim();
    if (!draft) return manual;

    return { status: "ready", topic: result.topic, draft };
  } catch {
    return manual;
  } finally {
    clearTimeout(timer);
  }
}

async function handleTriage(request, response) {
  let input;
  try {
    input = await readJson(request);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return json(response, 400, { status: "invalid_input" });
  }

  const text = typeof input?.text === "string" ? input.text.trim() : "";
  if (!text) return json(response, 400, { status: "invalid_input" });

  return json(response, 200, await suggest(text));
}

export const server = createServer(async (request, response) => {
  if (request.method === "GET" && request.url === "/") {
    response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    response.end(html);
    return;
  }
  if (request.method !== "POST" || request.url !== "/api/triage") {
    return json(response, 404, { status: "not_found" });
  }
  try {
    await handleTriage(request, response);
  } catch {
    json(response, 500, { status: "server_error" });
  }
});

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  server.listen(Number(process.env.PORT || 3000), "127.0.0.1");
}
