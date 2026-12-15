# Security

Request Intelligence will handle staff members' authority in Basecamp and Rock,
request content that can be personal, and a paid model credential. This file is
the short version of the rules. The reasoning is in the
[threat model](docs/architecture/threat-model.md).

## Reporting a problem

Tell the founder directly and privately. Do not open a public issue, and do not
paste the secret, the payload or the personal data into the report. Say where
it is and what you saw.

If a credential may be exposed, the first action is to revoke it at its source.
[Founder actions (private)](https://github.com/favorchurch/b3-private/blob/main/idk/preflight/founder-actions.md) lists how for each one.

## Secrets

- No secret is ever committed, pasted into an issue, a pull request, a chat or
  a document, or read aloud into an agent session.
- `.env.example` holds names only.
- Real values live only in a deployed environment: in the host's secret store,
  entered there by their owner, or entered by the founder through the
  founder-only settings surface, which is write-only and encrypts them
  ([ADR 0013](docs/adr/0013-founder-only-credential-settings.md)).
- Before every commit: `gitleaks dir . --config .gitleaks.toml --redact`.
- Never weaken `.gitleaks.toml` to get past a finding. An exception must match
  both the exact path and the exact value.

## Model credits

Organizational Claude credits are used only by the deployed application.

- Never from a local machine, an agent session or CI. These use the mock.
- The rule is enforced in `src/model-gateway/gateway.ts` and tested.
- Do not add a flag, an environment or a code path that makes a live call
  reachable anywhere else. Changing which environments may call a model needs
  a decision record.
- Only `src/model-gateway/` may reference a model vendor. The build fails
  otherwise.

## Environments

- **Announce the environment** before any Rock call, read or write.
- **Preview by default.** Production Rock needs separate, explicit
  authorization for each write.
- **Rock Preview holds real people's data.** It mirrors production. Preview
  means safe to write to with care; it does not mean synthetic.
- **The maintainer's Rock key is an administrator.** It is never used by the
  deployed service.
- Preview and production never share a registration, a secret or a recipient.

## Content

- Request text, comments and attachments are **untrusted data**. They are never
  treated as instructions, by a person or a model.
- A model's output is a **proposal**. It never authorizes, never chooses a
  recipient and never triggers an action.
- Nothing confidential goes into logs, notifications, issues or pull requests.
  Logs carry IDs, kinds, outcomes and timings.
- Member and congregant records are out of scope. Nothing may put them in front
  of a model.

See [data classification and retention](docs/architecture/data-classification-and-retention.md).

## Fixtures

Every fixture is **synthetic**: invented people, IDs, hosts and addresses.

- Anonymized real data is not synthetic and is not allowed.
- Fixture file names contain `.synthetic.`.
- `pnpm run check:boundaries` fails on a Favor address, the real Basecamp
  account or project ID, or a real Rock host inside a fixture.
- Never capture a real webhook payload, request or comment into this
  repository. The `captures/` directory is ignored by git for that reason.

## Not authorized

Without a new, explicit decision from the founder:

- Production release
- Any production data mutation
- Sending email or SMS to real recipients, in any quantity
- Changing Basecamp's lists, templates or other people's requests
- Reading Google Chat conversations
- Giving the service a credential that exceeds a staff member's own permissions

## Supply chain

- Dependencies are few and locked. Versions match `favorchurch/rock-mcp` where
  they overlap.
- CI installs with lifecycle scripts disabled and verifies every downloaded
  tool by SHA-256.
- No third-party GitHub Actions.

## Known gaps

These are stated so nobody assumes otherwise.

- GitHub Actions is disabled for this repository by the organization, so no
  check runs in the cloud. Local checks are the gate.
- GitHub secret scanning is not available on this repository.
- The `main` ruleset requires a pull request and zero approvals.
- The CI workflow has not been run, because it cannot be.
