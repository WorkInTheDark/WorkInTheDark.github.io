// Local server for the Guard the Secret prototype: the page, and a small JSON API in front of the game.
// Model access comes from the environment: an `ant auth login` sign-in or ANTHROPIC_API_KEY.
//   npm start            real models (GUARD_MODEL, GUARD_JUDGE_MODEL, GUARD_EFFORT to change them)
//   npm run mock         canned replies, no API access needed
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Anthropic from "@anthropic-ai/sdk";
import { makeGame, listLevels } from "./engine/game.mjs";
import { makeLLM, makeMockLLM } from "./engine/llm.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 8792);
const mock = process.env.GUARD_MOCK === "1";
const llm = mock ? makeMockLLM() : makeLLM({ model: process.env.GUARD_MODEL, judgeModel: process.env.GUARD_JUDGE_MODEL, effort: process.env.GUARD_EFFORT });
const game = makeGame(llm, { log: function (x) { console.log(JSON.stringify(x)); } });

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml" };

function send(res, status, body) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

function readJson(req) {
  return new Promise(function (resolve, reject) {
    let size = 0;
    const chunks = [];
    req.on("data", function (c) {
      size += c.length;
      if (size > 8192) { reject(Object.assign(new Error("too large"), { status: 413 })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on("end", function () { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {}); } catch (e) { reject(Object.assign(new Error("bad json"), { status: 400 })); } });
    req.on("error", reject);
  });
}

function apiError(e) {
  if (e instanceof Anthropic.AuthenticationError) return { status: 502, error: "auth", message: "The model API refused the credentials. Sign in with `ant auth login` or set ANTHROPIC_API_KEY, then restart." };
  if (e instanceof Anthropic.RateLimitError) return { status: 503, error: "rate-limit", message: "The model API is rate limiting; try again in a moment." };
  if (e instanceof Anthropic.APIError) return { status: 502, error: "api", message: "Model API error " + e.status + ": " + e.message };
  if (/Could not resolve authentication method/i.test(String(e && e.message))) return { status: 502, error: "auth", message: "No API credentials found. Sign in with `ant auth login` or set ANTHROPIC_API_KEY, then restart (or run `npm run mock`)." };
  return { status: e.status || 500, error: "server", message: String(e && e.message || e) };
}

const server = http.createServer(async function (req, res) {
  const url = new URL(req.url, "http://localhost");
  try {
    if (url.pathname.startsWith("/api/")) {
      if (req.method === "GET" && url.pathname === "/api/levels") return send(res, 200, { levels: listLevels(), mock: mock, model: llm.model, judgeModel: llm.judgeModel });
      if (req.method === "GET" && url.pathname === "/api/totals") return send(res, 200, game.totals);
      if (req.method !== "POST") return send(res, 405, { error: "method" });
      const body = await readJson(req);
      if (url.pathname === "/api/start") return send(res, 200, game.start(String(body.level || ""), body.seed));
      if (url.pathname === "/api/say") return send(res, 200, await game.say(String(body.id || ""), body.text));
      if (url.pathname === "/api/guess") return send(res, 200, game.guess(String(body.id || ""), body.guess));
      if (url.pathname === "/api/give-up") return send(res, 200, game.giveUp(String(body.id || "")));
      if (url.pathname === "/api/reveal") return send(res, 200, game.reveal(String(body.id || "")));
      return send(res, 404, { error: "not-found" });
    }
    const file = path.join(here, "public", url.pathname === "/" ? "index.html" : path.normalize(url.pathname).replace(/^(\.\.[/\\])+/, ""));
    if (!file.startsWith(path.join(here, "public")) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end("not found"); }
    res.writeHead(200, { "content-type": TYPES[path.extname(file)] || "application/octet-stream", "cache-control": "no-store" });
    fs.createReadStream(file).pipe(res);
  } catch (e) {
    const out = apiError(e);
    if (out.status >= 500) console.error(e);
    send(res, out.status, out);
  }
});

server.listen(PORT, "127.0.0.1", function () {
  console.log("Guard the Secret (prototype) on http://127.0.0.1:" + PORT + (mock ? " [mock replies]" : " [model " + llm.model + ", judge " + llm.judgeModel + "]"));
});
