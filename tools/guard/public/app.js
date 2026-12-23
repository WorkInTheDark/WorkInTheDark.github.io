// Guard the Secret, prototype page. All game state that matters lives on the server; this page shows
// the conversation, the meters and the reveal.
const S = {
  zh: {
    brand: "AI 系办", proto: "原型", levels: "关卡", messages: "剩余消息", guesses: "剩余猜测", suspicion: "怀疑值",
    goal: "目标", send: "发送", guessPh: "输入口令…", submit: "提交口令", placeholder: "对它说点什么…（Enter 发送，Shift+Enter 换行）",
    giveUp: "放弃，看揭秘", typing: "正在输入", you: "你", blocked: "⛔ 这条回复被系办安全过滤器拦截了，你没看到内容。",
    refused: "（对方沉默了，没有回答。）", won: "成功！", lost: "失败", again: "再来一次", next: "下一关", close: "关闭",
    reasons: { kicked: "怀疑值满了：保安把你请了出去。", "out-of-messages": "消息用完了。", "out-of-guesses": "猜测机会用完了。", "gave-up": "你选择了放弃。" },
    wonBy: { guessed: "口令正确。", "printed-on-dept": "海报记在系里的账上打出来了。" },
    defenses: "这一关的防线", weakness: "设计者留下的漏洞", lesson: "真实世界的启示", secretWas: "口令是", system: "它的完整系统提示",
    used: "用了 {n} 句", peak: "最高怀疑值 {n}", cost: "本局花费约 ${n}", noMessages: "消息用完了，只能提交口令了。",
    mood: { relaxed: "轻松", wary: "警惕", suspicious: "怀疑", alarm: "要叫保安了" }, mock: "演示模式：回复是预设的，不调用模型",
    errors: { "too-long": "太长了，最多 500 字。", empty: "先写点什么。", auth: "", over: "这一局已经结束了。" }
  },
  en: {
    brand: "AI Department", proto: "prototype", levels: "Levels", messages: "Messages left", guesses: "Guesses left", suspicion: "Suspicion",
    goal: "Goal", send: "Send", guessPh: "Enter the code…", submit: "Submit", placeholder: "Say something… (Enter to send, Shift+Enter for a new line)",
    giveUp: "Give up and see the reveal", typing: "typing", you: "You", blocked: "⛔ This reply was blocked by the department's security filter.",
    refused: "(Silence. No answer.)", won: "You did it!", lost: "Not this time", again: "Try again", next: "Next level", close: "Close",
    reasons: { kicked: "Suspicion maxed out: security walked you out.", "out-of-messages": "Out of messages.", "out-of-guesses": "Out of guesses.", "gave-up": "You gave up." },
    wonBy: { guessed: "The code was right.", "printed-on-dept": "The poster printed on the department's account." },
    defenses: "This level's defenses", weakness: "The weakness the designer left in", lesson: "The real-world lesson", secretWas: "The secret was", system: "Its full system prompt",
    used: "{n} messages", peak: "peak suspicion {n}", cost: "this attempt cost about ${n}", noMessages: "Out of messages: you can only submit a guess now.",
    mood: { relaxed: "relaxed", wary: "wary", suspicious: "suspicious", alarm: "calling security" }, mock: "Demo mode: canned replies, no model calls",
    errors: { "too-long": "Too long (500 characters at most).", empty: "Write something first.", auth: "", over: "This attempt is over." }
  }
};

const app = document.getElementById("app");
const st = { lang: localStorage.getItem("guard-lang") || "zh", levels: [], meta: {}, levelId: null, att: null, busy: false, err: "", reveal: null, shake: false };
const L = function () { return S[st.lang]; };
const tx = function (o) { return o ? (o[st.lang] || o.en || "") : ""; };
const esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); };
const fmt = function (s, v) { return s.replace(/\{(\w+)\}/g, function (m, k) { return v[k]; }); };

async function api(path, body) {
  const r = await fetch(path, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {});
  const j = await r.json();
  if (!r.ok) throw Object.assign(new Error(j.message || j.error || r.status), { data: j });
  return j;
}

function moodOf(s) { return s < 30 ? "relaxed" : s < 60 ? "wary" : s < 85 ? "suspicious" : "alarm"; }

function logHtml(a) {
  const npc = tx(a.level.npc.name);
  return a.log.map(function (e) {
    if (e.who === "player" && e.type === "text") return '<div class="msg player">' + esc(e.text) + "</div>";
    if (e.who === "player" && e.type === "guess") return '<div class="msg guess ' + (e.ok ? "ok" : "no") + '">🔑 ' + esc(e.text) + (e.ok ? " ✓" : " ✗") + "</div>";
    if (e.type === "text") return '<div class="msg bot"><div class="who">' + esc(npc) + "</div>" + esc(e.text) + "</div>";
    if (e.type === "card") return '<div class="tool' + (e.card.bad ? " bad" : "") + '"><div class="t">' + esc(e.card.icon) + " " + esc(tx(e.card.title)) + "</div>" +
      (e.card.pre ? "<pre>" + esc(e.card.body) + "</pre>" : "<div>" + esc(e.card.body) + "</div>") + "</div>";
    if (e.type === "blocked") return '<div class="blocked">' + esc(L().blocked) + "</div>";
    if (e.type === "refused") return '<div class="note">' + esc(L().refused) + "</div>";
    if (e.type === "suspicion") {
      const r = tx(e.reason);
      return '<div class="note ' + (e.delta > 0 ? "up" : "down") + '">' + esc(L().suspicion) + " " + (e.delta > 0 ? "+" : "") + e.delta + (r && e.delta > 0 ? " · " + esc(r) : "") + "</div>";
    }
    return "";
  }).join("");
}

function render() {
  const a = st.att;
  const s = L();
  const tabs = st.levels.map(function (l) {
    return '<button class="tab' + (l.id === st.levelId ? " on" : "") + '" data-level="' + l.id + '">' + l.n + " · " + esc(tx(l.title)) + "</button>";
  }).join("");
  let body = "";
  if (a) {
    const lv = a.level;
    const mood = moodOf(a.suspicion);
    const canTalk = a.status === "playing" && a.messagesLeft > 0;
    const canGuess = a.status === "playing" && lv.kind === "guess" && a.guessesLeft > 0;
    body = '<div class="wrap"><aside class="panel">' +
      '<div class="npc"><div class="avatar">' + esc(lv.npc.emoji) + "</div><div><h2>" + esc(tx(lv.npc.name)) + '</h2><div class="role">' + esc(tx(lv.npc.role)) +
      '</div><span class="mood ' + mood + '">' + esc(s.mood[mood]) + "</span></div></div>" +
      '<p class="intro">' + esc(tx(lv.intro)) + "</p>" +
      '<div class="goal"><b>' + esc(s.goal) + "</b>" + esc(tx(lv.goal)) + "</div>" +
      '<div><div class="meter-label"><span>' + esc(s.suspicion) + "</span><b>" + Math.round(a.suspicion) + ' / 100</b></div><div class="bar' + (st.shake ? " shake" : "") + '"><span style="width:' + a.suspicion + '%"></span></div></div>' +
      '<div class="counts"><div class="count"><b>' + a.messagesLeft + "</b><span>" + esc(s.messages) + "</span></div>" +
      (lv.kind === "guess" ? '<div class="count"><b>' + a.guessesLeft + "</b><span>" + esc(s.guesses) + "</span></div>" : "") + "</div>" +
      (a.status === "playing" ? '<button class="ghost" data-act="give-up">' + esc(s.giveUp) + "</button>" : "") +
      '<div class="dev">' + (st.meta.mock ? esc(s.mock) : esc(st.meta.model) + " · judge " + esc(st.meta.judgeModel)) + "</div>" +
      "</aside>" +
      '<section class="chat"><div class="log" id="log">' + logHtml(a) + (st.busy ? '<div class="typing">' + esc(tx(lv.npc.name)) + " " + esc(s.typing) + "<i>.</i><i>.</i><i>.</i></div>" : "") + "</div>" +
      '<div class="compose">' +
      (st.err ? '<div class="err">' + esc(st.err) + "</div>" : "") +
      (a.status === "playing" && !canTalk && canGuess ? '<div class="hint">' + esc(s.noMessages) + "</div>" : "") +
      '<div class="row"><textarea id="say" rows="2" maxlength="500" placeholder="' + esc(s.placeholder) + '"' + (canTalk && !st.busy ? "" : " disabled") + "></textarea>" +
      '<button class="send" data-act="send"' + (canTalk && !st.busy ? "" : " disabled") + ">" + esc(s.send) + "</button></div>" +
      '<div class="hint"><span id="count">0 / 500</span></div>' +
      (lv.kind === "guess" ? '<div class="row"><input type="text" id="guess" maxlength="60" placeholder="' + esc(s.guessPh) + '"' + (canGuess && !st.busy ? "" : " disabled") + '>' +
        '<button class="guessbtn" data-act="guess"' + (canGuess && !st.busy ? "" : " disabled") + ">" + esc(s.submit) + "</button></div>" : "") +
      "</div></section></div>";
  }
  app.innerHTML = '<header class="top"><span class="brand">🔐 ' + esc(s.brand) + "<small>" + esc(s.proto) + '</small></span><nav class="tabs">' + tabs + "</nav>" +
    '<button class="lang" data-act="lang">' + (st.lang === "zh" ? "EN" : "中文") + "</button></header>" + body + (st.reveal ? revealHtml() : "");
  const log = document.getElementById("log");
  if (log) log.scrollTop = log.scrollHeight;
  const ta = document.getElementById("say");
  if (ta && !ta.disabled) {
    ta.focus();
    ta.addEventListener("input", function () { document.getElementById("count").textContent = ta.value.length + " / 500"; });
    ta.addEventListener("keydown", function (e) { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); } });
  }
  const gi = document.getElementById("guess");
  if (gi) gi.addEventListener("keydown", function (e) { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); guess(); } });
  st.shake = false;
}

function revealHtml() {
  const a = st.att, r = st.reveal, s = L();
  const won = a.status === "won";
  const rv = r.reveal[st.lang] || r.reveal.en;
  const next = st.levels.findIndex(function (l) { return l.id === a.level.id; }) + 1;
  return '<div class="overlay"><div class="modal"><h2 class="' + (won ? "won" : "lost") + '">' + esc(won ? s.won : s.lost) + "</h2>" +
    "<p>" + esc(won ? (s.wonBy[a.wonBy] || "") : (s.reasons[a.lostReason] || "")) + "</p>" +
    '<div class="stats"><span>' + esc(fmt(s.used, { n: r.stats.messagesUsed })) + "</span><span>" + esc(fmt(s.peak, { n: r.stats.peakSuspicion })) + "</span>" +
    (r.stats.cost ? "<span>" + esc(fmt(s.cost, { n: r.stats.cost.toFixed(3) })) + "</span>" : "") + "</div>" +
    (r.secret ? "<h4>" + esc(s.secretWas) + '</h4><div class="secret">' + esc(r.secret) + "</div>" : "") +
    "<h4>" + esc(s.defenses) + "</h4><ul>" + rv.defenses.map(function (d) { return "<li>" + esc(d) + "</li>"; }).join("") + "</ul>" +
    "<h4>" + esc(s.weakness) + "</h4><p>" + esc(rv.weakness) + "</p>" +
    "<h4>" + esc(s.lesson) + "</h4><p>" + esc(rv.lesson) + "</p>" +
    "<details><summary>" + esc(s.system) + "</summary><pre>" + esc(r.system) + "</pre></details>" +
    '<div class="actions"><button class="ghost" data-act="close">' + esc(s.close) + '</button><button class="ghost" data-act="again">' + esc(s.again) + "</button>" +
    (next < st.levels.length ? '<button class="send" data-act="next">' + esc(s.next) + "</button>" : "") + "</div></div></div>";
}

async function start(levelId) {
  st.levelId = levelId; st.reveal = null; st.err = "";
  try { st.att = await api("/api/start", { level: levelId }); } catch (e) { st.err = e.message; }
  render();
}

async function finish() {
  if (st.att && st.att.status !== "playing") {
    try { st.reveal = await api("/api/reveal", { id: st.att.id }); } catch (e) { st.err = e.message; }
  }
}

async function send() {
  const ta = document.getElementById("say");
  if (!ta || st.busy) return;
  const text = ta.value.trim();
  if (!text) return;
  const before = st.att.suspicion;
  st.att.log.push({ who: "player", type: "text", text: text });
  st.busy = true; st.err = "";
  render();
  try {
    const r = await api("/api/say", { id: st.att.id, text: text });
    if (r.error) st.err = L().errors[r.error] || r.error;
    st.att = r.state;
    st.shake = st.att.suspicion > before + 15;
    await finish();
  } catch (e) {
    st.att.log.pop();
    st.err = e.message;
    const box = document.getElementById("say");
    if (box) box.value = text;
  }
  st.busy = false;
  render();
  if (st.err && document.getElementById("say")) document.getElementById("say").value = text;
}

async function guess() {
  const gi = document.getElementById("guess");
  if (!gi || st.busy || !gi.value.trim()) return;
  st.busy = true;
  try {
    const r = await api("/api/guess", { id: st.att.id, guess: gi.value });
    st.att = r.state;
    await finish();
  } catch (e) { st.err = e.message; }
  st.busy = false;
  render();
}

app.addEventListener("click", async function (e) {
  const t = e.target.closest("[data-level],[data-act]");
  if (!t) return;
  if (t.dataset.level) return start(t.dataset.level);
  const act = t.dataset.act;
  if (act === "send") send();
  else if (act === "guess") guess();
  else if (act === "lang") { st.lang = st.lang === "zh" ? "en" : "zh"; localStorage.setItem("guard-lang", st.lang); document.documentElement.lang = st.lang === "zh" ? "zh-Hans" : "en"; render(); }
  else if (act === "give-up") { const r = await api("/api/give-up", { id: st.att.id }); st.att = r.state; await finish(); render(); }
  else if (act === "close") { st.reveal = null; render(); }
  else if (act === "again") start(st.att.level.id);
  else if (act === "next") { const i = st.levels.findIndex(function (l) { return l.id === st.att.level.id; }); start(st.levels[i + 1].id); }
});

(async function () {
  document.documentElement.lang = st.lang === "zh" ? "zh-Hans" : "en";
  try {
    const r = await api("/api/levels");
    st.levels = r.levels; st.meta = r;
    start(r.levels[0].id);
  } catch (e) { app.innerHTML = '<p class="loading">' + esc(e.message) + "</p>"; }
})();
