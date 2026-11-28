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
- Private squad: `GET /api/my-team/{entryId}/` needs a session cookie.
- Env: `FPL_ENTRY_ID` alone is enough to **view** the real squad via public
  entry/picks (`source: public_entry`). `FPL_EMAIL` + `FPL_PASSWORD` or
  `FPL_SESSION_COOKIE` still preferred for my-team (bank/FT accurate) and
  **required to apply**. Login is attempted against
  `users.premierleague.com/accounts/login/`; if SSO blocks it, set
  `FPL_SESSION_COOKIE` instead. Missing entry id and creds → mock squad.
- Apply writes require an approval token from `proposeWeeklyChanges` plus
  explicit user confirmation. Schedule fires are propose-only.
- Weekly cron: `0 22 * * 4` (Thu 22:00 UTC ≈ 5pm America/Nassau on EST).

## Do not

- Grow host TypeScript for formatting, classification, or reply composition.
  That stays in instructions/skills. Host code owns auth, idempotency,
  evidence seeding, and side-effect gates.
- Add npm deps on a first cut. Stick to what `@grok/agent-sdk` already ships.
- Point `serve` at a parent folder during bring-up. It mounts every sibling.
- Ask the user to paste `FPL_PASSWORD` or session cookies into chat.

## Pointers

- Package loop: `node_modules/@grok/agent-sdk/AGENTS.md`
- Skills: `node_modules/@grok/agent-sdk/skills/` (`create-agent`, `deploy`, `evals`, `hillclimb`, `debug`)
- Docs: `npx @grok/agent-sdk docs`
- LLM docs index: `node_modules/@grok/agent-sdk/dist/docs/llms.txt`
