import type { HostKvApi } from "@grok/agent-sdk";
import type { WeeklyProposal } from "./fpl-types.js";

const LATEST_KEY = "fpl:proposal:latest";

function proposalKey(id: string): string {
  return `fpl:proposal:${id}`;
}

export async function storeProposal(
  kv: HostKvApi,
  proposal: WeeklyProposal,
): Promise<void> {
  await kv.put(proposalKey(proposal.proposalId), proposal);
  await kv.put(LATEST_KEY, {
    proposalId: proposal.proposalId,
    createdAt: proposal.createdAt,
  });
}

export async function loadProposal(
  kv: HostKvApi,
  proposalId: string,
): Promise<WeeklyProposal | null> {
  const raw = await kv.get(proposalKey(proposalId));
  if (!raw || typeof raw !== "object") return null;
  return raw as WeeklyProposal;
}

export async function loadLatestProposalId(
  kv: HostKvApi,
): Promise<string | null> {
  const raw = await kv.get(LATEST_KEY);
  if (!raw || typeof raw !== "object") return null;
  const id = (raw as { proposalId?: unknown }).proposalId;
  return typeof id === "string" ? id : null;
}
