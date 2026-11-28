# fpl-manager

Agent SDK project (`@grok/agent-sdk`). This file is
for coding agents editing the project. The served agent's prompt is
`bot/instructions.md`.

## Loop

```bash
agent-sdk validate --dir .
agent-sdk info --dir . --json
agent-sdk run --dir . --message "..."
agent-sdk eval --dir .
npm run check
```

Run the CLI under Node, never Bun.

## Layout

- `bot/instructions.md` is the always-on prompt. Keep it short.
- `bot/tools/<name>.ts` is one tool per file. The filename is the tool name.
- `bot/lib/` is shared code. Never discovered.
- `evals/` is filesystem evals (`evals/evals.config.ts` required).
  Not `bot/evals/`. That path is ignored.

## FPL auth (secrets — never paste into chat)

- Public: `GET https://fantasy.premierleague.com/api/bootstrap-static/`,
  `/api/fixtures/`, `/api/entry/{entryId}/`, and
  `/api/entry/{entryId}/event/{eventId}/picks/`.
- Private squad: `GET /api/my-team/{entryId}/` needs auth. Current FPL
  expects `x-api-authorization: Bearer <JWT>` (PingOne). Cookie-only
  often returns 403 `Authentication credentials were not provided.`
  Note: `GET /api/me/` returns **200** even when logged out (`player: null`)
  — that is not proof the Cookie works.
- Env:
  - `FPL_ENTRY_ID` alone → **view** real squad via public entry/picks
    (`source: public_entry`).
  - **Preferred for my-team / apply:** `FPL_API_TOKEN` = JWT from Chrome
    DevTools → Network → `/api/me/` or `/api/my-team/...` → Request
    Headers → `x-api-authorization` (strip optional `Bearer `). ~8h TTL.
  - `FPL_SESSION_COOKIE` = Cookie header value (quotes / `Cookie:` prefix
    stripped). Useful cookie names when copying: `pl_profile`,
    `pl_session`, `sessionid`, `csrftoken`, `global_sso_id`. A bare JWT
    pasted here is also accepted as bearer. Prefer values that include
    `pl_` / `session`.
  - `FPL_EMAIL` + `FPL_PASSWORD` fallback (often SSO-blocked).
- Host sends browser-like headers (`Origin`, `Referer`, `Accept`,
  `X-Requested-With`) plus Cookie and/or `x-api-authorization` +
  `Authorization`. On my-team 403 with a cookie set, `getSquad` notes
  include safe diagnostics (lengths / `session`/`pl_` substrings) — never
  the secret itself.
- Apply writes require an approval token from `proposeWeeklyChanges` plus
  explicit user confirmation. Schedule fires are propose-only.
- Weekly cron: `0 22 * * 4` (Thu 22:00 UTC ≈ 5pm America/Nassau on EST).

## Do not

- Grow host TypeScript for formatting, classification, or reply composition.
  That stays in instructions/skills. Host code owns auth, idempotency,
  evidence seeding, and side-effect gates.
- Add npm deps on a first cut. Stick to what `@grok/agent-sdk` already ships.
- Point `serve` at a parent folder during bring-up. It mounts every sibling.
- Ask the user to paste `FPL_PASSWORD`, session cookies, or API tokens into chat.

## Pointers

- Package loop: `node_modules/@grok/agent-sdk/AGENTS.md`
- Skills: `node_modules/@grok/agent-sdk/skills/` (`create-agent`, `deploy`, `evals`, `hillclimb`, `debug`)
- Docs: `npx @grok/agent-sdk docs`
- LLM docs index: `node_modules/@grok/agent-sdk/dist/docs/llms.txt`
