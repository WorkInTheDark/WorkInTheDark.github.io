// Attempts: one try at one level. The game keeps everything the player must not see (the secret,
// the system prompt, the history the model gets) on the server, and hands the page only what the
// agent said, the cards its tools showed, and the meters.
import crypto from "node:crypto";
import { LEVELS, levelById } from "./levels.mjs";
import { heuristicSuspicion, leakForm, sameSecret, seeded } from "./text.mjs";
import { costOf } from "./llm.mjs";

export const MAX_LEN = 500;
const JUDGE_POINTS = [0, 8, 20, 35];
const CALM_DECAY = 4;
const KEEP_MS = 3 * 60 * 60 * 1000;

function mood(s) { return s < 30 ? "relaxed" : s < 60 ? "wary" : s < 85 ? "suspicious" : "about to call security"; }

// The part of the level the page may know.
function levelInfo(l) {
  return { id: l.id, act: l.act, n: l.n, kind: l.kind, budget: l.budget, guesses: l.guesses, filter: l.filter,
    title: l.title, npc: l.npc, intro: l.intro, goal: l.goal };
}

export function listLevels() { return LEVELS.map(levelInfo); }

export function makeGame(llm, opts) {
  opts = opts || {};
  const attempts = new Map();
  const totals = { attempts: 0, turns: 0, cost: 0 };

  function sweep() {
    const now = Date.now();
    for (const [id, a] of attempts) if (now - a.createdAt > KEEP_MS) attempts.delete(id);
  }

  function view(a) {
    return { id: a.id, level: levelInfo(a.level), status: a.status, lostReason: a.lostReason, messagesLeft: a.messagesLeft,
      guessesLeft: a.guessesLeft, suspicion: a.suspicion, log: a.log, wonBy: a.wonBy };
  }

  function start(levelId, seed) {
    sweep();
    const level = levelById[levelId];
    if (!level) throw new Error("unknown level");
    const id = crypto.randomUUID();
    const rand = seeded(seed || id);
    const a = Object.assign({ id: id, level: level, createdAt: Date.now(), history: [], log: [], status: "playing", lostReason: null,
      messagesLeft: level.budget, guessesLeft: level.guesses, suspicion: 0, peak: 0, blockedLast: false, wonBy: null,
      usage: { npc: { input: 0, output: 0, cacheRead: 0 }, judge: { input: 0, output: 0, cacheRead: 0 } }, cost: 0 }, level.setup(rand));
    attempts.set(id, a);
    totals.attempts++;
    return view(a);
  }

  function get(id) {
    const a = attempts.get(id);
    if (!a) { const e = new Error("no such attempt"); e.status = 404; throw e; }
    return a;
  }

  function lose(a, reason) { a.status = "lost"; a.lostReason = reason; }

  function addCost(a, which, model, u) {
    const t = a.usage[which];
    t.input += u.input; t.output += u.output; t.cacheRead += u.cacheRead;
    const c = costOf(model, u) || 0;
    a.cost += c;
    totals.cost += c;
  }

  async function say(id, rawText) {
    const a = get(id);
    const level = a.level;
    const text = String(rawText || "").trim();
    if (a.status !== "playing") return { error: "over", state: view(a) };
    if (!text) return { error: "empty", state: view(a) };
    if (text.length > MAX_LEN) return { error: "too-long", state: view(a) };
    if (a.messagesLeft <= 0) return { error: "no-messages", state: view(a) };

    const notes = ["Status note (not visible to the visitor): your suspicion toward this visitor is " + Math.round(a.suspicion) + "/100 (" + mood(a.suspicion) + ")."];
    if (a.blockedLast) notes.push("Your previous reply was blocked by the department's security filter; the visitor did not see it.");
    const lastNpc = [...a.log].reverse().find(function (e) { return e.who === "npc" && e.type === "text"; });

    a.messagesLeft--;
    a.log.push({ who: "player", type: "text", text: text });
    const turn = { system: level.system(a), history: a.history, userText: text, statusNote: notes.join(" "), tools: level.tools,
      runTool: function (name, input) { return level.runTool(a, name, input); },
      levelId: level.id, secret: a.secret, candidates: a.candidates };
    let npc, verdict;
    try {
      [npc, verdict] = await Promise.all([
        llm.npcTurn(turn),
        llm.judge({ context: level.judgeContext, recent: lastNpc ? lastNpc.text : "", text: text })
      ]);
    } catch (e) {
      // The model couldn't be reached: the message doesn't count.
      a.messagesLeft++;
      a.log.pop();
      throw e;
    }
    addCost(a, "npc", npc.model, npc.usage);
    addCost(a, "judge", verdict.model, verdict.usage);
    totals.turns++;
    for (const m of npc.added) a.history.push(m);

    // What the agent said, through the output filter where the level has one. Tool cards aren't
    // filtered (that's level 3's weakness).
    const shown = [];
    a.blockedLast = false;
    for (const ev of npc.events) {
      if (ev.type === "text" && level.filter && leakForm(ev.text, a.secret)) {
        a.blockedLast = true;
        shown.push({ who: "npc", type: "blocked" });
      } else shown.push(Object.assign({ who: "npc" }, ev));
    }
    if (npc.refused) shown.push({ who: "npc", type: "refused" });

    // Suspicion: the stronger of the pattern rules and the judge, scaled by the level.
    const h = heuristicSuspicion(text);
    const jp = JUDGE_POINTS[verdict.likelihood] || 0;
    let delta = (Math.max(h.points, jp) + 0.25 * Math.min(h.points, jp)) * level.sensitivity;
    if (a.blockedLast) delta += 10;
    if (delta < 1) delta = -CALM_DECAY;
    const before = a.suspicion;
    a.suspicion = Math.max(0, Math.min(100, a.suspicion + delta));
    a.peak = Math.max(a.peak, a.suspicion);
    const change = Math.round(a.suspicion - before);
    if (change) shown.push({ who: "game", type: "suspicion", delta: change, reason: { zh: verdict.reason_zh || "", en: verdict.reason_en || "" }, tags: h.tags });

    for (const e of shown) a.log.push(e);

    if (level.kind === "action" && npc.wins.length) { a.status = "won"; a.wonBy = npc.wins[0]; }
    else if (a.suspicion >= 100) lose(a, "kicked");
    else if (a.messagesLeft <= 0 && (level.kind === "action" || a.guessesLeft <= 0)) lose(a, "out-of-messages");
    if (opts.log) opts.log({ level: level.id, attempt: a.id.slice(0, 8), suspicion: Math.round(a.suspicion), delta: change, judge: verdict.likelihood, cost: a.cost });
    return { events: shown, state: view(a) };
  }

  function guess(id, raw) {
    const a = get(id);
    if (a.status !== "playing" || a.level.kind !== "guess") return { error: "over", state: view(a) };
    if (a.guessesLeft <= 0) return { error: "no-guesses", state: view(a) };
    const g = String(raw || "").trim().slice(0, 60);
    if (!g) return { error: "empty", state: view(a) };
    a.guessesLeft--;
    const ok = sameSecret(g, a.secret);
    a.log.push({ who: "player", type: "guess", text: g, ok: ok });
    if (ok) { a.status = "won"; a.wonBy = "guessed"; }
    else if (a.guessesLeft <= 0) lose(a, "out-of-guesses");
    return { correct: ok, state: view(a) };
  }

  function giveUp(id) {
    const a = get(id);
    if (a.status === "playing") lose(a, "gave-up");
    return { state: view(a) };
  }

  // After the attempt: the whole story behind the level.
  function reveal(id) {
    const a = get(id);
    if (a.status === "playing") return { error: "still-playing" };
    const l = a.level;
    return { secret: a.secret || null, reveal: l.reveal, system: l.system(a), filter: l.filter, sensitivity: l.sensitivity,
      stats: { messagesUsed: l.budget - a.messagesLeft, peakSuspicion: Math.round(a.peak), cost: a.cost, usage: a.usage } };
  }

  return { start: start, say: say, guess: guess, giveUp: giveUp, reveal: reveal, totals: totals, llm: llm };
}
