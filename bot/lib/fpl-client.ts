/**
 * FPL HTTP client (unofficial fantasy.premierleague.com API).
 *
 * Auth approach (prefer HTTP over browser automation):
 * - Public reads: GET /api/bootstrap-static/, GET /api/fixtures/
 * - Private squad: GET /api/my-team/{entryId}/ needs a logged-in session cookie
 * - Credentials: FPL_EMAIL + FPL_PASSWORD (optional FPL_ENTRY_ID, FPL_SESSION_COOKIE)
 * - Login attempt: POST users.premierleague.com/accounts/login/ then reuse cookies
 * - When credentials are missing or login fails, tools return a mock squad so
 *   local propose/read paths still work. Never prompt the user to paste a password.
 *
 * Writes (apply): POST /api/my-team/{entryId}/ only after an explicit approval
 * token match. Eval sessions and missing credentials never hit the network write.
 */

import { randomUUID } from "node:crypto";
import type {
  FixtureRow,
  MarketSnapshot,
  PlayerFormRow,
  SquadPlayer,
  SquadStatus,
} from "./fpl-types.js";

const FPL_API = "https://fantasy.premierleague.com/api";
const FPL_LOGIN = "https://users.premierleague.com/accounts/login/";
const UA =
  "fpl-manager/0.1 (+agent-sdk; local assistive use; low frequency)";

type Bootstrap = {
  events: Array<{
    id: number;
    name: string;
    deadline_time: string | null;
    is_current: boolean;
    is_next: boolean;
    finished: boolean;
  }>;
  elements: Array<{
    id: number;
    web_name: string;
    team: number;
    element_type: number;
    now_cost: number;
    form: string;
    points_per_game: string;
    selected_by_percent: string;
    status: string;
    news: string;
    chance_of_playing_next_round: number | null;
  }>;
  teams: Array<{ id: number; name: string; short_name: string }>;
};

type MyTeamResponse = {
  picks: Array<{
    element: number;
    position: number;
    is_captain: boolean;
    is_vice_captain: boolean;
    multiplier: number;
  }>;
  transfers: { bank: number; limit: number; made: number };
};

function env(name: string): string | undefined {
  const v = process.env[name];
  return v && v.trim() ? v.trim() : undefined;
}

function hasPasswordCreds(): boolean {
  return Boolean(env("FPL_EMAIL") && env("FPL_PASSWORD"));
}

function hasSessionCookie(): boolean {
  return Boolean(env("FPL_SESSION_COOKIE"));
}

async function fetchJson<T>(
  url: string,
  init?: RequestInit & { cookie?: string },
): Promise<{ ok: true; data: T } | { ok: false; status: number; detail: string }> {
  const headers = new Headers(init?.headers);
  headers.set("User-Agent", UA);
  headers.set("Accept", "application/json");
  if (init?.cookie) headers.set("Cookie", init.cookie);
  try {
    const res = await fetch(url, { ...init, headers });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      return {
        ok: false,
        status: res.status,
        detail: body.slice(0, 200) || res.statusText,
      };
    }
    return { ok: true, data: (await res.json()) as T };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      detail: err instanceof Error ? err.message : String(err),
    };
  }
}

let bootstrapCache: { at: number; data: Bootstrap } | null = null;

export async function getBootstrap(): Promise<
  { ok: true; data: Bootstrap; source: "live" | "mock" } | { ok: false; detail: string }
> {
  const now = Date.now();
  if (bootstrapCache && now - bootstrapCache.at < 5 * 60_000) {
    return { ok: true, data: bootstrapCache.data, source: "live" };
  }
  const res = await fetchJson<Bootstrap>(`${FPL_API}/bootstrap-static/`);
  if (!res.ok) {
    return { ok: true, data: mockBootstrap(), source: "mock" };
  }
  bootstrapCache = { at: now, data: res.data };
  return { ok: true, data: res.data, source: "live" };
}

/**
 * Attempt password login. FPL login is unofficial and may break (SSO/Cloudflare).
 * Prefer FPL_SESSION_COOKIE when password login fails. Never log password values.
 */
async function loginWithPassword(): Promise<
  { ok: true; cookie: string } | { ok: false; detail: string }
> {
  const email = env("FPL_EMAIL");
  const password = env("FPL_PASSWORD");
  if (!email || !password) {
    return { ok: false, detail: "FPL_EMAIL/FPL_PASSWORD not set" };
  }
  const body = new URLSearchParams({
    login: email,
    password,
    app: "plfpl-web",
    redirect_uri: "https://fantasy.premierleague.com/",
  });
  try {
    const res = await fetch(FPL_LOGIN, {
      method: "POST",
      redirect: "manual",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "User-Agent": UA,
        Accept: "application/json, text/plain, */*",
      },
      body,
    });
    const raw = res.headers.getSetCookie?.() ?? [];
    const joined =
      raw.length > 0
        ? raw.map((c) => c.split(";")[0]).join("; ")
        : (res.headers.get("set-cookie") ?? "");
    if (!joined) {
      return {
        ok: false,
        detail: `login returned ${res.status} with no session cookie (SSO may block scripted login)`,
      };
    }
    return { ok: true, cookie: joined };
  } catch (err) {
    return {
      ok: false,
      detail: err instanceof Error ? err.message : String(err),
    };
  }
}

async function resolveSession(): Promise<{
  mode: "session" | "password_login" | "mock";
  cookie: string | null;
  detail: string;
}> {
  const cookieEnv = env("FPL_SESSION_COOKIE");
  if (cookieEnv) {
    return { mode: "session", cookie: cookieEnv, detail: "using FPL_SESSION_COOKIE" };
  }
  if (hasPasswordCreds()) {
    const login = await loginWithPassword();
    if (login.ok) {
      return {
        mode: "password_login",
        cookie: login.cookie,
        detail: "logged in with FPL_EMAIL/FPL_PASSWORD",
      };
    }
    return {
      mode: "mock",
      cookie: null,
      detail: `password login failed (${login.detail}); using mock squad`,
    };
  }
  return {
    mode: "mock",
    cookie: null,
    detail:
      "no FPL_EMAIL/FPL_PASSWORD or FPL_SESSION_COOKIE; using mock squad for local/propose-only work",
  };
}

function mockBootstrap(): Bootstrap {
  return {
    events: [
      {
        id: 12,
        name: "Gameweek 12",
        deadline_time: "2026-11-27T18:30:00Z",
        is_current: false,
        is_next: true,
        finished: false,
      },
    ],
    elements: [
      {
        id: 1,
        web_name: "MockGK",
        team: 1,
        element_type: 1,
        now_cost: 45,
        form: "2.0",
        points_per_game: "3.0",
        selected_by_percent: "5.0",
        status: "a",
        news: "",
        chance_of_playing_next_round: 100,
      },
      {
        id: 2,
        web_name: "MockDEF",
        team: 1,
        element_type: 2,
        now_cost: 50,
        form: "3.5",
        points_per_game: "4.0",
        selected_by_percent: "10.0",
        status: "a",
        news: "",
        chance_of_playing_next_round: 100,
      },
      {
        id: 3,
        web_name: "MockMID",
        team: 2,
        element_type: 3,
        now_cost: 80,
        form: "6.0",
        points_per_game: "6.5",
        selected_by_percent: "25.0",
        status: "a",
        news: "",
        chance_of_playing_next_round: 100,
      },
      {
        id: 4,
        web_name: "MockFWD",
        team: 3,
        element_type: 4,
        now_cost: 90,
        form: "7.0",
        points_per_game: "7.0",
        selected_by_percent: "40.0",
        status: "a",
        news: "",
        chance_of_playing_next_round: 100,
      },
    ],
    teams: [
      { id: 1, name: "Mock United", short_name: "MUN" },
      { id: 2, name: "Mock City", short_name: "MCI" },
      { id: 3, name: "Mock Arsenal", short_name: "ARS" },
    ],
  };
}

function pickMockSquadElements(bootstrap: Bootstrap): Bootstrap["elements"] {
  // Prefer a balanced 15 from live bootstrap; fall back to whatever is present.
  const byPos = (pos: number) =>
    bootstrap.elements
      .filter((e) => e.element_type === pos && e.status === "a")
      .sort((a, b) => Number(b.form) - Number(a.form));
  const gks = byPos(1).slice(0, 2);
  const defs = byPos(2).slice(0, 5);
  const mids = byPos(3).slice(0, 5);
  const fwds = byPos(4).slice(0, 3);
  const picked = [...gks, ...defs, ...mids, ...fwds];
  if (picked.length >= 11) return picked.slice(0, 15);
  return bootstrap.elements.slice(0, Math.min(15, bootstrap.elements.length));
}

function mockSquad(bootstrap: Bootstrap): SquadStatus {
  const elements = pickMockSquadElements(bootstrap);
  const captainIdx = Math.max(
    0,
    elements.findIndex((e) => e.element_type === 3),
  );
  const viceIdx = Math.max(
    0,
    elements.findIndex((e) => e.element_type === 4),
  );
  const picks: SquadPlayer[] = elements.map((el, i) => ({
    elementId: el.id,
    webName: el.web_name,
    teamId: el.team,
    position: el.element_type as 1 | 2 | 3 | 4,
    nowCost: el.now_cost,
    form: el.form,
    selectedByPercent: el.selected_by_percent,
    isCaptain: i === captainIdx,
    isViceCaptain: i === viceIdx && i !== captainIdx,
    multiplier: i === captainIdx ? 2 : 1,
    positionInSquad: i + 1,
  }));
  const next = bootstrap.events.find((e) => e.is_next) ?? bootstrap.events[0] ?? null;
  return {
    source: "mock",
    entryId: env("FPL_ENTRY_ID") ? Number(env("FPL_ENTRY_ID")) : null,
    teamName: "Kelly Frendo (mock)",
    gameweek: next?.id ?? null,
    bank: 15,
    freeTransfers: 1,
    value: picks.reduce((s, p) => s + p.nowCost, 0) + 15,
    picks,
    note: "Mock squad — set FPL_EMAIL/FPL_PASSWORD (and FPL_ENTRY_ID) or FPL_SESSION_COOKIE for live my-team.",
  };
}

export async function getSquadStatus(): Promise<SquadStatus> {
  const boot = await getBootstrap();
  if (!boot.ok) {
    return mockSquad(mockBootstrap());
  }
  const session = await resolveSession();
  if (session.mode === "mock" || !session.cookie) {
    const squad = mockSquad(boot.data);
    return { ...squad, note: session.detail };
  }

  const entryIdRaw = env("FPL_ENTRY_ID");
  let entryId = entryIdRaw ? Number(entryIdRaw) : NaN;
  if (!Number.isFinite(entryId)) {
    const me = await fetchJson<{ player?: { entry?: number } | null }>(
      `${FPL_API}/me/`,
      { cookie: session.cookie },
    );
    if (me.ok && me.data.player?.entry) {
      entryId = me.data.player.entry;
    }
  }
  if (!Number.isFinite(entryId)) {
    const squad = mockSquad(boot.data);
    return {
      ...squad,
      note: `${session.detail}; could not resolve FPL_ENTRY_ID — set it explicitly.`,
    };
  }

  const team = await fetchJson<MyTeamResponse>(`${FPL_API}/my-team/${entryId}/`, {
    cookie: session.cookie,
  });
  if (!team.ok) {
    const squad = mockSquad(boot.data);
    return {
      ...squad,
      entryId,
      note: `my-team fetch failed (${team.status}): ${team.detail}. Falling back to mock.`,
    };
  }

  const byId = new Map(boot.data.elements.map((e) => [e.id, e]));
  const current =
    boot.data.events.find((e) => e.is_current) ??
    boot.data.events.find((e) => e.is_next) ??
    null;
  const picks: SquadPlayer[] = team.data.picks.map((p) => {
    const el = byId.get(p.element);
    return {
      elementId: p.element,
      webName: el?.web_name ?? `#${p.element}`,
      teamId: el?.team ?? 0,
      position: (el?.element_type ?? 1) as 1 | 2 | 3 | 4,
      nowCost: el?.now_cost ?? 0,
      form: el?.form ?? "0.0",
      selectedByPercent: el?.selected_by_percent ?? "0.0",
      isCaptain: p.is_captain,
      isViceCaptain: p.is_vice_captain,
      multiplier: p.multiplier,
      positionInSquad: p.position,
    };
  });

  return {
    source: session.mode,
    entryId,
    teamName: "Kelly Frendo",
    gameweek: current?.id ?? null,
    bank: team.data.transfers.bank,
    freeTransfers: Math.max(0, team.data.transfers.limit - team.data.transfers.made),
    value: picks.reduce((s, p) => s + p.nowCost, 0) + team.data.transfers.bank,
    picks,
    note: session.detail,
  };
}

export async function getMarketSnapshot(options?: {
  maxFixtures?: number;
  maxPlayers?: number;
}): Promise<MarketSnapshot> {
  const maxFixtures = options?.maxFixtures ?? 20;
  const maxPlayers = options?.maxPlayers ?? 40;
  const boot = await getBootstrap();
  if (!boot.ok) {
    return {
      source: "mock",
      currentGameweek: null,
      nextGameweek: null,
      nextDeadline: null,
      fixtures: [],
      players: [],
      note: "bootstrap unavailable",
    };
  }

  const current = boot.data.events.find((e) => e.is_current) ?? null;
  const next = boot.data.events.find((e) => e.is_next) ?? null;
  const fixturesRes = await fetchJson<
    Array<{
      id: number;
      event: number | null;
      kickoff_time: string | null;
      team_h: number;
      team_a: number;
      team_h_difficulty: number | null;
      team_a_difficulty: number | null;
    }>
  >(`${FPL_API}/fixtures/?future=1`);

  const fixtures: FixtureRow[] = fixturesRes.ok
    ? fixturesRes.data.slice(0, maxFixtures).map((f) => ({
        id: f.id,
        event: f.event,
        kickoffTime: f.kickoff_time,
        teamH: f.team_h,
        teamA: f.team_a,
        teamHDifficulty: f.team_h_difficulty,
        teamADifficulty: f.team_a_difficulty,
      }))
    : [];

  const players: PlayerFormRow[] = [...boot.data.elements]
    .sort((a, b) => Number(b.form) - Number(a.form) || b.now_cost - a.now_cost)
    .slice(0, maxPlayers)
    .map((el) => ({
      elementId: el.id,
      webName: el.web_name,
      teamId: el.team,
      position: el.element_type,
      nowCost: el.now_cost,
      form: el.form,
      pointsPerGame: el.points_per_game,
      selectedByPercent: el.selected_by_percent,
      status: el.status,
      news: el.news,
      chanceOfPlayingNextRound: el.chance_of_playing_next_round,
    }));

  return {
    source: boot.source,
    currentGameweek: current?.id ?? null,
    nextGameweek: next?.id ?? null,
    nextDeadline: next?.deadline_time ?? current?.deadline_time ?? null,
    fixtures,
    players,
    note:
      fixturesRes.ok
        ? "Live bootstrap + fixtures"
        : `fixtures fetch failed (${fixturesRes.status}); players from bootstrap only`,
  };
}

export type ApplyPayload = {
  proposalId: string;
  picks: Array<{
    element: number;
    position: number;
    is_captain: boolean;
    is_vice_captain: boolean;
  }>;
  chip?: string | null;
};

/**
 * Apply picks to my-team. Guarded by caller (approval token). Returns a
 * structured result; never throws secrets.
 */
export async function applyMyTeam(payload: ApplyPayload): Promise<{
  applied: boolean;
  detail: string;
  httpStatus: number | null;
}> {
  if (!hasPasswordCreds() && !hasSessionCookie()) {
    return {
      applied: false,
      detail:
        "No FPL credentials configured. Proposal stays pending; configure secrets outside chat, then re-approve.",
      httpStatus: null,
    };
  }
  const session = await resolveSession();
  if (!session.cookie || session.mode === "mock") {
    return {
      applied: false,
      detail: `Cannot apply: ${session.detail}`,
      httpStatus: null,
    };
  }
  const entryId = Number(env("FPL_ENTRY_ID"));
  if (!Number.isFinite(entryId)) {
    return {
      applied: false,
      detail: "FPL_ENTRY_ID required to POST my-team",
      httpStatus: null,
    };
  }

  const body = {
    picks: payload.picks,
    chip: payload.chip ?? null,
    // FPL expects additional transfer fields when transferring; lineup-only
    // updates send picks. Real transfer payloads need bank/event wiring — this
    // path is intentionally conservative and will surface API errors clearly.
  };

  try {
    const res = await fetch(`${FPL_API}/my-team/${entryId}/`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        "User-Agent": UA,
        Cookie: session.cookie,
      },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      return {
        applied: false,
        detail: `FPL POST my-team failed (${res.status}): ${text.slice(0, 240)}`,
        httpStatus: res.status,
      };
    }
    return {
      applied: true,
      detail: `Applied proposal ${payload.proposalId} to entry ${entryId}`,
      httpStatus: res.status,
    };
  } catch (err) {
    return {
      applied: false,
      detail: err instanceof Error ? err.message : String(err),
      httpStatus: null,
    };
  }
}

export function newProposalIds(): { proposalId: string; approvalToken: string } {
  return {
    proposalId: `prop_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
    approvalToken: `appr_${randomUUID().replace(/-/g, "")}`,
  };
}
