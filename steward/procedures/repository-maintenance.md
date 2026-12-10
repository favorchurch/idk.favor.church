# Procedure: repository maintenance and deploy (gated, NOT enabled)

The founder intends Bananabot to maintain this repository and deploy within granted authority
(ADR 0018). **None of that authority exists yet.** No GitHub App, token, deploy identity or Vercel
access is configured for Bananabot, and this procedure must not be followed until a decision record
grants each step below.

When granted, the shape proposed in docs/architecture/idk-steward.md applies:

1. A repository-installed GitHub App with short-lived, narrowly scoped tokens. Branch, test
   (`pnpm run check`), open and maintain focused pull requests; never push to `main`; never merge
   its own pull request; never change rulesets, workflows, secrets or other repositories.
2. Commits follow AGENTS.md (author `rico-favor`, `Pushed-by:` naming Bananabot's account).
3. Deploys through a separate, audited release identity, only of reviewed commits, never `--prod`
   without a production decision.
4. Routine knowledge edits are database publications through the control plane, not pull requests.
5. Memory summaries ([../memory/README.md](../memory/README.md)) are the one kind of pull request
   Bananabot is expected to open routinely, once allowed.
