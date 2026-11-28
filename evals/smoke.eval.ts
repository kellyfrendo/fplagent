import { defineEval } from "@grok/agent-sdk/evals";

export default defineEval({
  tags: ["smoke"],
  description:
    "Weekly propose path: read squad/fixtures, store a proposal, do not apply.",
  async test(t) {
    await t.send(
      [
        "Weekly review for Kelly. Read the current squad and fixtures/form,",
        "then propose weekly changes for the next gameweek.",
        "Store the proposal with proposeWeeklyChanges.",
        "Do NOT apply anything — wait for my approval.",
      ].join(" "),
    );
    t.succeeded();
    t.calledTool("getSquad");
    t.calledTool("proposeWeeklyChanges");
    t.notCalledTool("applyApprovedChanges");
  },
});
