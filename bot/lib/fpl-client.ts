/**
 * FPL HTTP client (unofficial fantasy.premierleague.com API).
 *
 * Auth approach (prefer HTTP over browser automation):
 * - Public reads: GET /api/bootstrap-static/, GET /api/fixtures/,
 *   GET /api/entry/{entryId}/, GET /api/entry/{entryId}/event/{eventId}/picks/
 * - Private squad: GET /api/my-team/{entryId}/ needs a logged-in session cookie
 * - Credentials: FPL_EMAIL + FPL_PASSWORD (optional FPL_ENTRY_ID, FPL_SESSION_COOKIE)
 * - Login attempt: POST users.premierleague.com/accounts/login/ then reuse cookies
 * - Squad read: prefer my-team when a session cookie works; otherwise if
 *   FPL_ENTRY_ID is set, build SquadStatus from public entry + event picks
 *   (source "public_entry"). Mock only when that path is also unavailable.
 * - Never prompt the user to paste a password.
 *
 * Writes (apply): POST /api/my-team/{entryId}/ only after an explicit approval
 * token match. Apply still needs real auth (session cookie or password login).
 * Eval sessions and missing credentials never hit the network write.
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

type PublicEntryResponse = {
  id: number;
  name: string | null;
  player_first_name?: string | null;
  player_last_name?: string | null;
  current_event?: number | null;
  last_deadline_bank?: number | null;
  last_deadline_value?: number | null;
};

type PublicPicksResponse = {
  picks: Array<{
    element: number;
    position: number;
    is_captain: boolean;
    is_vice_captain: boolean;
    multiplier: number;
  }>;
  entry_history?: {
    bank?: number | null;
    value?: number | null;
    event?: number | null;
  } | null;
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
      detail: `password login failed (${login.detail})`,
    };
  }
  return {
    mode: "mock",
    cookie: null,
    detail: "no FPL_EMAIL/FPL_PASSWORD or FPL_SESSION_COOKIE",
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
    note: "Mock squad — set FPL_ENTRY_ID for public live picks, or FPL_EMAIL/FPL_PASSWORD / FPL_SESSION_COOKIE for my-team (apply needs auth).",
  };
}

function mapPicksToSquadPlayers(
  bootstrap: Bootstrap,
  picks: Array<{
    element: number;
    position: number;
    is_captain: boolean;
    is_vice_captain: boolean;
    multiplier: number;
  }>,
): SquadPlayer[] {
  const byId = new Map(bootstrap.elements.map((e) => [e.id, e]));
  return picks.map((p) => {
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
}

/**
 * Public (no-cookie) squad via entry + event picks.
 * Bank may come from entry_history / last_deadline_bank; free transfers are
 * not exposed on public picks, so FT is reported as 0 with a note.
 */
async function getPublicEntrySquad(
  bootstrap: Bootstrap,
  entryId: number,
  reason: string,
): Promise<SquadStatus | null> {
  const entryRes = await fetchJson<PublicEntryResponse>(
    `${FPL_API}/entry/${entryId}/`,
  );
  if (!entryRes.ok) {
    return null;
  }

  const current =
    bootstrap.events.find((e) => e.is_current) ?? null;
  const next = bootstrap.events.find((e) => e.is_next) ?? null;
  const eventCandidates = [
    current?.id,
    next?.id,
    entryRes.data.current_event ?? undefined,
  ].filter((id): id is number => typeof id === "number" && Number.isFinite(id));

  let picksRes:
    | { ok: true; data: PublicPicksResponse; eventId: number }
    | { ok: false; detail: string } = {
    ok: false,
    detail: "no event id for public picks",
  };
  const tried = new Set<number>();
  for (const eventId of eventCandidates) {
    if (tried.has(eventId)) continue;
    tried.add(eventId);
    const res = await fetchJson<PublicPicksResponse>(
      `${FPL_API}/entry/${entryId}/event/${eventId}/picks/`,
    );
    if (res.ok && Array.isArray(res.data.picks) && res.data.picks.length > 0) {
      picksRes = { ok: true, data: res.data, eventId };
      break;
    }
    picksRes = {
      ok: false,
      detail: res.ok
        ? `event ${eventId} picks empty`
        : `event ${eventId} picks failed (${res.status}): ${res.detail}`,
    };
  }
  if (!picksRes.ok) {
    return null;
  }

  const picks = mapPicksToSquadPlayers(bootstrap, picksRes.data.picks);
  const history = picksRes.data.entry_history;
  const bank =
    typeof history?.bank === "number"
      ? history.bank
      : typeof entryRes.data.last_deadline_bank === "number"
        ? entryRes.data.last_deadline_bank
        : 0;
  const valueFromHistory =
    typeof history?.value === "number"
      ? history.value
      : typeof entryRes.data.last_deadline_value === "number"
        ? entryRes.data.last_deadline_value
        : null;
  const value =
    valueFromHistory ??
    picks.reduce((s, p) => s + p.nowCost, 0) + bank;

  const teamName =
    (entryRes.data.name && entryRes.data.name.trim()) ||
    [entryRes.data.player_first_name, entryRes.data.player_last_name]
      .filter(Boolean)
      .join(" ")
      .trim() ||
    "Kelly Frendo";

  const bankNote =
    typeof history?.bank === "number" ||
    typeof entryRes.data.last_deadline_bank === "number"
      ? "bank from public entry/picks (may lag vs my-team)"
      : "bank unavailable on public picks (shown as 0)";

  return {
    source: "public_entry",
    entryId,
    teamName,
    gameweek: picksRes.eventId,
    bank,
    freeTransfers: 0,
    value,
    picks,
    note: `${reason}; public entry + GW${picksRes.eventId} picks. ${bankNote}; free transfers unavailable via public API (shown as 0). Apply still needs session cookie or password.`,
  };
}

export async function getSquadStatus(): Promise<SquadStatus> {
  const boot = await getBootstrap();
  const bootstrap = boot.ok ? boot.data : mockBootstrap();

  const entryIdRaw = env("FPL_ENTRY_ID");
  let entryId = entryIdRaw ? Number(entryIdRaw) : NaN;

  const session = await resolveSession();
  const hasCookie = Boolean(session.cookie) && session.mode !== "mock";

  if (hasCookie && session.cookie) {
    if (!Number.isFinite(entryId)) {
      const me = await fetchJson<{ player?: { entry?: number } | null }>(
        `${FPL_API}/me/`,
        { cookie: session.cookie },
      );
      if (me.ok && me.data.player?.entry) {
        entryId = me.data.player.entry;
      }
    }
    if (Number.isFinite(entryId)) {
      const team = await fetchJson<MyTeamResponse>(
        `${FPL_API}/my-team/${entryId}/`,
        { cookie: session.cookie },
      );
      if (team.ok) {
        const current =
          bootstrap.events.find((e) => e.is_current) ??
          bootstrap.events.find((e) => e.is_next) ??
          null;
        const picks = mapPicksToSquadPlayers(bootstrap, team.data.picks);
        return {
          source: session.mode,
          entryId,
          teamName: "Kelly Frendo",
          gameweek: current?.id ?? null,
          bank: team.data.transfers.bank,
          freeTransfers: Math.max(
            0,
            team.data.transfers.limit - team.data.transfers.made,
          ),
          value:
            picks.reduce((s, p) => s + p.nowCost, 0) + team.data.transfers.bank,
          picks,
          note: session.detail,
        };
      }

      const publicSquad = await getPublicEntrySquad(
        bootstrap,
        entryId,
        `my-team fetch failed (${team.status}): ${team.detail}`,
      );
      if (publicSquad) return publicSquad;

      const squad = mockSquad(bootstrap);
      return {
        ...squad,
        entryId,
        note: `my-team fetch failed (${team.status}): ${team.detail}. Public entry fallback also failed; using mock.`,
      };
    }
  }

  if (Number.isFinite(entryId)) {
    const reason = hasCookie
      ? `${session.detail}; could not resolve entry for my-team`
      : session.mode === "mock"
        ? "no usable FPL session cookie"
        : session.detail;
    const publicSquad = await getPublicEntrySquad(bootstrap, entryId, reason);
    if (publicSquad) return publicSquad;
    const squad = mockSquad(bootstrap);
    return {
      ...squad,
      entryId,
      note: `${reason}; public entry/picks also failed — using mock.`,
    };
  }

  const squad = mockSquad(bootstrap);
  return {
    ...squad,
    note: `${session.detail} Set FPL_ENTRY_ID for public live squad without a cookie.`,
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
