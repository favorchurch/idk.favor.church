# Repository and deploy authority (not granted yet)

The founder decided Bananabot owns repository maintenance and deploys within the authority it is
granted (decisions #57 and #64). **No such authority exists today**: no GitHub account or App, no
token, no deploy identity and no Vercel access is configured for Bananabot. How it works inside
that authority, once granted, is its own.

What a grant should look like, so it stays revocable and auditable:

1. A GitHub identity of its own (a repository-installed GitHub App, or a dedicated account through
   the Dots GitHub plugin) with short-lived, narrowly scoped access to the repositories it is given.
2. The same rules as everyone here (AGENTS.md): branch and pull request, `pnpm run check`, squash
   merge, commits authored as the Tech team's account with `Pushed-by:` naming Bananabot's account.
   Rulesets, workflows, secrets and other repositories stay out of reach.
3. Deploys through a separate, audited identity, preview only until there is a production decision.
4. Routine knowledge edits are publications through the control plane, not pull requests.

Record the grant in the access inventory ([../API.md](../API.md)) when it exists.
