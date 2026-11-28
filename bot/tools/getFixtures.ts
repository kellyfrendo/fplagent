import { prompt } from "@grok/agent-sdk";
import { defineTool } from "@grok/agent-sdk/tools";
import * as z from "zod/v4";
import { getMarketSnapshot } from "../lib/fpl-client.js";

export default defineTool({
  description: prompt`
    Read upcoming fixtures plus a form/price snapshot of players from the
    unofficial FPL bootstrap API. Use before drafting weekly proposals.
  `,
  inputSchema: z.object({
    maxFixtures: z.number().int().min(1).max(50).optional(),
    maxPlayers: z.number().int().min(5).max(100).optional(),
  }),
  effect: "read",
  async execute({ maxFixtures, maxPlayers }) {
    return await getMarketSnapshot({ maxFixtures, maxPlayers });
  },
});
