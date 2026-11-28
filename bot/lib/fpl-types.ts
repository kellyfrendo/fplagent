/** Shared JSON-shaped types for FPL tools (aliases, not interfaces). */

export type FplAuthMode = "session" | "password_login" | "public_entry" | "mock";

export type SquadPlayer = {
  elementId: number;
  webName: string;
  teamId: number;
  position: 1 | 2 | 3 | 4;
  nowCost: number;
  form: string;
  selectedByPercent: string;
  isCaptain: boolean;
  isViceCaptain: boolean;
  multiplier: number;
  positionInSquad: number;
};

export type SquadStatus = {
  source: FplAuthMode;
  entryId: number | null;
  teamName: string;
  gameweek: number | null;
  bank: number;
  freeTransfers: number;
  value: number;
  picks: SquadPlayer[];
  note: string;
};

export type FixtureRow = {
  id: number;
  event: number | null;
  kickoffTime: string | null;
  teamH: number;
  teamA: number;
  teamHDifficulty: number | null;
  teamADifficulty: number | null;
};

export type PlayerFormRow = {
  elementId: number;
  webName: string;
  teamId: number;
  position: number;
  nowCost: number;
  form: string;
  pointsPerGame: string;
  selectedByPercent: string;
  status: string;
  news: string;
  chanceOfPlayingNextRound: number | null;
};

export type MarketSnapshot = {
  source: "live" | "mock";
  currentGameweek: number | null;
  nextGameweek: number | null;
  nextDeadline: string | null;
  fixtures: FixtureRow[];
  players: PlayerFormRow[];
  note: string;
};

export type ProposedTransfer = {
  outElementId: number;
  inElementId: number;
  reason: string;
};

export type WeeklyProposal = {
  proposalId: string;
  approvalToken: string;
  createdAt: string;
  gameweek: number | null;
  summary: string;
  transfers: ProposedTransfer[];
  captainElementId: number | null;
  viceCaptainElementId: number | null;
  chip: string | null;
  status: "pending_approval" | "applied" | "cancelled";
};

export type ApplyResult = {
  applied: boolean;
  proposalId: string;
  status: string;
  detail: string;
};
