import { prompt } from "@grok/agent-sdk";
import { defineTool } from "@grok/agent-sdk/tools";
import * as z from "zod/v4";
import { getSquadStatus } from "../lib/fpl-client.js";

export default defineTool({
  description: prompt`
    Read Kelly's current FPL squad and team status (bank, free transfers,
    captain, picks). Prefer this before proposing transfers or lineup changes.
    With FPL_ENTRY_ID set, returns live public picks even without private
    auth (source public_entry; FT may be unavailable). my-team (bank/FT)
    needs FPL_API_TOKEN or a working session cookie. Uses mock only when
    entry id and auth are both missing or public fetch fails.
  `,
  inputSchema: z.object({}),
  effect: "read",
  async execute() {
    return await getSquadStatus();
  },
});
