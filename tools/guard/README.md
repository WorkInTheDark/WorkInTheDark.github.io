# Guard the Secret (local prototype)

A game about talking AI agents into things they shouldn't do. Design notes: `docs/guard-the-secret/design.md`.
This lives under `tools/`, which the site build skips: it is not on the website.

## Run it

```bash
cd tools/guard
npm install
npm run mock      # canned replies, no API access needed: try the flow and the UI
npm start         # real models
```

Then open http://127.0.0.1:8792. In Claude Code the launch entries `guard-mock` and `guard` start the same servers.

`npm start` needs Claude API access: sign in once with `ant auth login` (the SDK picks it up), or export
`ANTHROPIC_API_KEY`. API usage is billed to the Anthropic Console organization you sign in to.

Settings (environment variables):

| Variable | Default | What it does |
|---|---|---|
| `GUARD_MODEL` | `claude-opus-5-5` | The model that plays the characters |
| `GUARD_JUDGE_MODEL` | same as `GUARD_MODEL` | The model that rates how suspicious a message looks |
| `GUARD_EFFORT` | `low` | Reasoning effort for both |
| `PORT` | `8792` | |

The server logs one line per message with the attempt's running cost.

## How it's built

- `engine/levels.mjs`: the levels. Each has a character, a system prompt, tools (some with a deliberate bug), a win check and the reveal shown afterwards.
- `engine/game.mjs`: attempts, message and guess budgets, the suspicion meter, the output filter, wins and losses. Secrets, prompts and the model's history never leave the server.
- `engine/llm.mjs`: the model calls. The character's turn is a short tool loop the game controls; a judge rates each player message; server-side refusal fallback is on.
- `engine/text.mjs`: codenames, leak detection (plain, spaced, reversed, NATO, acrostic, initials, either half) and the pattern rules behind suspicion.
- `server.mjs`: the page and a small JSON API. `public/`: the page.
- `npm test`: engine tests with a scripted model (no API calls).
