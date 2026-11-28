import { prompt } from "@grok/agent-sdk";
import { defineTool } from "@grok/agent-sdk/tools";
import * as z from "zod/v4";
import { newProposalIds } from "../lib/fpl-client.js";
import { storeProposal } from "../lib/proposals.js";
import type { WeeklyProposal } from "../lib/fpl-types.js";

export default defineTool({
  description: prompt`
    Store a weekly FPL change proposal for Kelly to review. Call only after
    reading squad and fixtures. Returns proposalId + approvalToken. Does NOT
    apply transfers or lineup changes. Same inputs overwrite the stored
    pending proposal idempotently for this proposal cycle.
  `,
  inputSchema: z.object({
    gameweek: z.number().int().positive().nullable().optional(),
    summary: z.string().min(1),
    transfers: z
      .array(
        z.object({
          outElementId: z.number().int().positive(),
          inElementId: z.number().int().positive(),
          reason: z.string().min(1),
        }),
      )
      .default([]),
    captainElementId: z.number().int().positive().nullable().optional(),
    viceCaptainElementId: z.number().int().positive().nullable().optional(),
    chip: z.string().nullable().optional(),
  }),
  effect: "idempotent",
  async execute(input, ctx) {
    const ids = newProposalIds();
    const proposal: WeeklyProposal = {
      proposalId: ids.proposalId,
      approvalToken: ids.approvalToken,
      createdAt: new Date().toISOString(),
      gameweek: input.gameweek ?? null,
      summary: input.summary,
      transfers: input.transfers,
      captainElementId: input.captainElementId ?? null,
      viceCaptainElementId: input.viceCaptainElementId ?? null,
      chip: input.chip ?? null,
      status: "pending_approval",
    };
    await storeProposal(ctx.host.kv, proposal);
    return {
      ...proposal,
      message:
        "Proposal stored as pending_approval. Present it to Kelly and WAIT. Do not call applyApprovedChanges until she explicitly approves with this approvalToken.",
    };
  },
});
