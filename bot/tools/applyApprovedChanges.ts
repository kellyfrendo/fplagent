import { prompt } from "@grok/agent-sdk";
import { defineTool } from "@grok/agent-sdk/tools";
import * as z from "zod/v4";
import { applyMyTeam, getSquadStatus } from "../lib/fpl-client.js";
import { loadProposal, storeProposal } from "../lib/proposals.js";
import type { ApplyResult } from "../lib/fpl-types.js";

export default defineTool({
  description: prompt`
    Apply a previously stored proposal ONLY after Kelly explicitly approves.
    Requires proposalId, the exact approvalToken from proposeWeeklyChanges,
    and confirmedByUser=true. Refuse otherwise. Never call this on a schedule
    tick or from a proposal-only review.
  `,
  inputSchema: z.object({
    proposalId: z.string().min(1),
    approvalToken: z.string().min(1),
    confirmedByUser: z.literal(true),
  }),
  effect: "write",
  dryRunResult: ({ proposalId }): ApplyResult => ({
    applied: false,
    proposalId,
    status: "dry_run",
    detail: "Dry-run: write stubbed; proposal not applied.",
  }),
  async execute({ proposalId, approvalToken, confirmedByUser }, ctx) {
    if (confirmedByUser !== true) {
      return {
        applied: false,
        proposalId,
        status: "rejected",
        detail: "confirmedByUser must be true after explicit user approval.",
      } satisfies ApplyResult;
    }

    const proposal = await loadProposal(ctx.host.kv, proposalId);
    if (!proposal) {
      return {
        applied: false,
        proposalId,
        status: "not_found",
        detail: "No proposal with that id in host.kv.",
      } satisfies ApplyResult;
    }
    if (proposal.approvalToken !== approvalToken) {
      return {
        applied: false,
        proposalId,
        status: "token_mismatch",
        detail: "approvalToken does not match the stored proposal.",
      } satisfies ApplyResult;
    }
    if (proposal.status === "applied") {
      return {
        applied: true,
        proposalId,
        status: "already_applied",
        detail: "Proposal was already applied (idempotent).",
      } satisfies ApplyResult;
    }
    if (proposal.status !== "pending_approval") {
      return {
        applied: false,
        proposalId,
        status: proposal.status,
        detail: `Proposal status is ${proposal.status}; expected pending_approval.`,
      } satisfies ApplyResult;
    }

    if (ctx.session.purpose === "eval") {
      proposal.status = "applied";
      await storeProposal(ctx.host.kv, proposal);
      return {
        applied: true,
        proposalId,
        status: "eval_stub_applied",
        detail: "Eval session: marked applied without calling FPL HTTP write.",
      } satisfies ApplyResult;
    }

    const squad = await getSquadStatus();
    const byId = new Map(squad.picks.map((p) => [p.elementId, p]));

    // Apply transfers in-memory onto current picks, then build POST body.
    let working = [...squad.picks];
    for (const t of proposal.transfers) {
      const idx = working.findIndex((p) => p.elementId === t.outElementId);
      if (idx === -1) {
        return {
          applied: false,
          proposalId,
          status: "invalid_transfer",
          detail: `outElementId ${t.outElementId} is not in the current squad.`,
        } satisfies ApplyResult;
      }
      working[idx] = {
        ...working[idx],
        elementId: t.inElementId,
        webName: `#${t.inElementId}`,
      };
    }

    if (proposal.captainElementId != null) {
      working = working.map((p) => ({
        ...p,
        isCaptain: p.elementId === proposal.captainElementId,
        isViceCaptain:
          proposal.viceCaptainElementId != null
            ? p.elementId === proposal.viceCaptainElementId
            : p.isViceCaptain && p.elementId !== proposal.captainElementId,
      }));
    } else if (proposal.viceCaptainElementId != null) {
      working = working.map((p) => ({
        ...p,
        isViceCaptain: p.elementId === proposal.viceCaptainElementId,
      }));
    }

    const picks = working.map((p) => ({
      element: p.elementId,
      position: p.positionInSquad,
      is_captain: p.isCaptain,
      is_vice_captain: p.isViceCaptain,
    }));

    // Preserve unknown players for validation note
    void byId;

    const result = await applyMyTeam({
      proposalId,
      picks,
      chip: proposal.chip,
    });

    if (result.applied) {
      proposal.status = "applied";
      await storeProposal(ctx.host.kv, proposal);
    }

    return {
      applied: result.applied,
      proposalId,
      status: result.applied ? "applied" : "apply_failed",
      detail: result.detail,
    } satisfies ApplyResult;
  },
});
