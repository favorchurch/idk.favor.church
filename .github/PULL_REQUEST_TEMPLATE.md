## Summary

What this changes and why, in two or three sentences. Link the issue or
wayfinder ticket it resolves.

## Bounded context

- [ ] Foundations (governance, preflight, identity, deployment)
- [ ] Notification bridge
- [ ] Ask Rock compiler and template registry
- [ ] Fulfillment (email, forms, execution proposals)
- [ ] Intake (explicitly shared meeting or chat content)
- [ ] Engineering handoff
- [ ] Provider ports and adapters
- [ ] Model gateway
- [ ] Documentation or decision records only

## Change class

- [ ] **Docs or planning.** No runtime behaviour.
- [ ] **Scaffold or tooling.** Build, test, CI, repository settings.
- [ ] **Read path.** Reads from Basecamp, Google, Rock or GitHub.
- [ ] **Write path.** Creates or changes anything in an external system, or sends a notification.
- [ ] **Execution.** Performs an operation in Rock on a staff member's behalf.
- [ ] **Model path.** Changes prompts, the tool surface, model selection or what reaches a model.

Write path, execution and model path changes need the decision record that
authorizes them linked here.

## Safety checklist

- [ ] Targets `main` and will be squash-merged
- [ ] `pnpm run check` passes locally on the final commit (output pasted below)
- [ ] `gitleaks dir . --config .gitleaks.toml --redact` is clean
- [ ] No secrets, tokens, real request bodies or personal data in code, fixtures, docs or this description
- [ ] Fixtures are synthetic and say so
- [ ] No model call is reachable from local, test or CI environments
- [ ] No production Rock, Basecamp or Google Chat write is introduced or enabled
- [ ] Domain ownership is preserved: nothing here duplicates Basecamp, Google Chat, Rock or the GitHub engineering pipeline
- [ ] Decision records and `CONTEXT.md` are updated if a boundary or term changed

## Evidence

Paste the check output. State what was verified, what was not, and any
residual risk.
