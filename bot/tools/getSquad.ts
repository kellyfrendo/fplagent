import { prompt } from "@grok/agent-sdk";
import { defineTool } from "@grok/agent-sdk/tools";
import * as z from "zod/v4";
import { getSquadStatus } from "../lib/fpl-client.js";

export default defineTool({
  description: prompt`
    Read Kelly's current FPL squad and team status (bank, free transfers,
    captain, picks). Prefer this before proposing transfers or lineup changes.
    Uses mock data when FPL credentials are unset.
  `,
  inputSchema: z.object({}),
  effect: "read",
  async execute() {
    return await getSquadStatus();
  },
});
