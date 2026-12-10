# Founder actions

What only the founder, or a system owner the founder asks, can do. Initial
founder decisions were recorded on 2026-12-01; provisioning and follow-up
items remain tracked below. Each item names why it is needed, who can do it,
and how its completion is checked without exposing a secret.

**How credentials are handled, always.** A secret is entered by its owner
directly into the deployed environment's secret store. It is never pasted into
a chat, an issue, a pull request, a document, a terminal that an agent is
reading, or this repository. What comes back for verification is a name, a
last-rotated date, or the result of a harmless call.

## 1. Decisions needed first

These unblock everything else. Each is a ticket on the
[issue map](../planning/issue-map.md).

| Decision | Recommendation | Founder decision (2026-12-01) | Why it is yours |
|---|---|---|---|
| Hosting for the service | Vercel, in the shape `rock-mcp` uses | **Vercel** (connected via connector); Tech lead agreed | Cost, ownership, and it needs the Tech lead's agreement |
| How staff sign in, and where the Ask Rock page source lives | Auth0 sign-on; the page shell in `rock-pages` | **Auth0**; Tech lead agreed | Touches `rock-auth0` and `rock-pages`, which the Tech lead owns |
| Approved model IDs, monthly spend limit, retention terms | `claude-opus-5-5` for drafting; a small preview limit to start | **Sonnet** for drafts (medium); **$120/month** (23rd cycle); **30-day** retention, history is the user's | It is your organization's budget and data |
| Notification policy | Opt-in for the pilot; the five kinds; title and link only | **Opt-in** | Staff trust, and who may be messaged without asking |
| Awaiting Reply signal | Read the existing `[DRAFTS / INCOMPLETE]` list plus a mention | **Option B** (mention of the requester on an open request). `[DRAFTS / INCOMPLETE]` reflects the state of the ask itself and may be more internal | It is your daily workflow |
| Review and access settings for this repository | Keep zero required approvals for now; give your Favor identity access | **No approvals at all** | Your governance |

## 2. GitHub identity

**The situation.** Commits to `favorchurch` repositories on this machine are
authored as `marco-favor`, the Favor identity created on 2026-12-01. That
account is not a member of the `favorchurch` organization, so it cannot create
a repository there and has no access to this one. The repository was created,
and its pull request opened, by `mbtiongson1`, which is an organization member
and the active GitHub CLI account. Commits are authored as `marco-favor`.

**Why it matters at merge time.** A squash merge writes one new commit to
`main`, and GitHub chooses its author. It normally uses the account that opened
the pull request and lists other commit authors as co-authors. The founding pull
request was opened by `mbtiongson1`, so the commit on `main` may carry that name
even though every commit in it is `marco-favor`. This could not be confirmed
from Favor's own history, where the opener, the merger and the commit author
were always the same account.

**What to decide.**

- [x] Ask an organization owner to add `marco-favor` to `favorchurch`, or to
      this repository, if it is to be the identity you work as. *(Done: `marco-favor` is already added.)*
      *Checked on GitHub the same day: the account has write access to
      `rock-steward` and `rock-dashboards`, no access to this repository, and is
      not visible as an organization member. It still needs adding here.*
      *Later the same day the founder added the account, and GitHub confirms it:
      `marco-favor` is an admin on this repository. Its code-owner lines are in
      effect.*
- [x] If the commit on `main` should carry `marco-favor`, have that account open
      the pull request once it has access. *(Decision: no need to reopen the founding PR; proceed with squash commit.)*
- [ ] Then replace `@mbtiongson1` in `.github/CODEOWNERS` with the identity you
      choose. *(Decision: include both `@mbtiongson1` and `@marco-favor`.)*

Nothing was switched, invited or granted during initialization.

## 3. Claude API credits

You said you will set this up together. This is the list to work through. No
call is made until every line is confirmed.

**Confirm**

- [x] The credits are **programmatic API** usage in the Claude Console, not a
      Claude subscription. Subscription credits do not transfer to an
      application. *(Confirmed: Claude Console.)*
- [x] Which Console organization bills them, and that this application is an
      approved use. *(Confirmed: `"Favor Database - Marco"`.)*
- [x] The retention period in force for that organization, and that inputs and
      outputs are not used for training. *(Confirmed: 30 days, history is the user's; no inputs or outputs used for training.)*
- [x] The approved model IDs. Note that the largest models require a 30-day
      retention setting. *(Confirmed: Sonnet for drafts, medium.)*
- [x] A monthly spend limit for the preview environment, and what happens when
      it is reached (recommended: calls stop). *(Confirmed: $120/month, billing/reset on the 23rd.)*

**Provision**, once hosting is decided

- [ ] A dedicated workspace for this application, so its usage and keys are
      separate.
- [ ] A spend limit on that workspace ($120/month on the 23rd cycle).
- [ ] **Preferred:** a workload identity federation rule bound to the deployed
      preview environment, so there is no long-lived key. *(Founder preference: Vercel workload identity federation; fall back to a scoped API key if Claude Console does not support OIDC WIF.)*
- [ ] **Otherwise:** one API key scoped to that workspace, entered by you into
      the deployed preview environment's secret store. *(Founder note: add hidden admin settings scoped to the founder's `rock-security` profile, including Rico Tiongson, so the founder can enter bot API keys.)*
- [ ] `RI_MODEL_CALLS=enabled` and `RI_MODEL_ALLOWLIST` set in that environment
      only.

**Verify, without exposing anything**

- The secret's name and creation date in the host's secret list.
- One call from the deployed preview, visible in the Console's usage for that
  workspace and in this system's usage records.
- A local run and a CI run both showing the mock, with the same settings
  present.

**Where the rule is enforced.** `src/model-gateway/gateway.ts`. It never builds
a live provider on a laptop, in an agent session or in CI, whatever variables
are set.

## 4. Credential checklist

Names follow existing Favor conventions where one exists. See `.env.example`
for the full list and where each name comes from. Preview and production are
separate registrations with separate secrets. Production is not to be
provisioned yet.

### Deployed preview environment

| Purpose | Names | Who provisions | Scope | Verify by | Status / Notes (2026-12-01) |
|---|---|---|---|---|---|
| Hosting project, domain, secret store | (host's own) | Founder with the Tech lead | One project for this application | The preview URL responds on its health path | **Vercel** (connected via connector) |
| Runtime gate | `RI_ENVIRONMENT=deployed-preview`, `RI_MODEL_CALLS`, `RI_MODEL_ALLOWLIST` | Founder | Not secret | Startup log shows the resolved environment | Pending preview deploy |
| Staff sign-in | `AUTH0_DOMAIN`, `AUTH0_AUDIENCE`, `AUTH0_CLIENT_ID`, `AUTH0_CLIENT_SECRET` | Tech lead (owner of `rock-auth0`) | A new application on the **preview** tenant; callback on the preview host; the host added to the preview side of the Rock host table | A sign-in resolves to a Rock Preview person | **Auth0** agreed with Tech lead |
| Rock | `ROCK_PUBLIC_URL`, `ROCK_API_URL`, `ROCK_API_KEY` | `rock-security` owner | A **new** REST user for this application, read-only, limited to reading `EntityTypes`, `Auths`, `Groups` and `GroupMembers` to check internal-Rock access. Not the maintainer key | An access check succeeds; a write is refused | `rico-favor` agreed; use `mbtiongson1` access to check |
| Basecamp integration | `BASECAMP_CLIENT_ID`, `BASECAMP_CLIENT_SECRET`, `BASECAMP_REDIRECT_URI`, `BASECAMP_ACCOUNT_ID`, `BASECAMP_USER_AGENT` | Founder, at `launchpad.37signals.com/integrations` | One integration for preview; redirect URI on the preview host | The connect flow completes for your own account | Use founder's on connector (or add one if needed); check `favorchurch` repos for an existing integration to reuse |
| Basecamp webhook | `BASECAMP_WEBHOOK_PATH_SECRET` | Founder creates the webhook on a **sandbox project**; the secret is generated in the host | Types: to-do, comment, step | A test event is received and re-read | Pending sandbox project setup |
| Bridge identity | `BASECAMP_BRIDGE_CREDENTIAL` | Depends on the bridge identity decision | Read access to the sandbox project only | The bridge reads a sandbox to-do | Check `rock-dashboards` events for an existing bridge identity / credentials |
| Google Chat app | `GOOGLE_CLOUD_PROJECT`, and keyless credentials or `GOOGLE_APPLICATION_CREDENTIALS` | Founder with the Workspace administrator | A Cloud project, the Chat API configured as an app, a service account with the `chat.bot` scope, administrator approval | The app sends you one private message | Not yet created — to be created (use `ego-browser` if logged-in access is needed) |
| Grant encryption | `RI_TOKEN_ENCRYPTION_KEY` | Generated in the host | 256-bit, never leaves the host | A stored grant decrypts after a redeploy | Pending preview deploy |
| State store | Depends on the hosting decision | Founder | One small store for preview | A dedupe key survives a redeploy | Any — check what `favorchurch` uses on Vercel |
| Claude | See section 3 | Founder | Dedicated workspace, spend limit | See section 3 | Claude Console (`"Favor Database - Marco"`), Sonnet, $120/mo (23rd), 30d retention |

### Rotation and revocation

| Secret | Rotate | Revoke by |
|---|---|---|
| Basecamp client secret | On suspicion, and yearly | Regenerating at Launchpad |
| A staff member's grant | Refreshes itself every two weeks | The staff member disconnecting, or removing the integration in their Basecamp account |
| Webhook path secret | On suspicion | Changing the webhook's URL in Basecamp |
| Rock REST key | Yearly | Disabling the REST user in Rock |
| Auth0 client secret | Yearly | Rotating in the tenant |
| Google credentials | Not applicable if keyless; otherwise 90 days | Deleting the key |
| Claude credential | Not applicable if keyless; otherwise 90 days | Deleting the key in the Console |
| Grant encryption key | Only with a re-encryption plan | Deleting it revokes every stored grant at once |

## 5. Things to ask other people

Nobody was contacted, assigned or invited during initialization.

| Ask | Of | Why | Status / Notes (2026-12-01) |
|---|---|---|---|
| Agreement on hosting, the Auth0 application and the page shell's home | Tech lead | Owner of the platforms, `rock-auth0` and `rock-pages` | **Agreed already** |
| A least-privilege Rock REST user | `rock-security` owner (`rico-favor`) | Owner of Rock grants | **Agreed already** (use `mbtiongson1` access to check) |
| Favor's Workspace edition, and approval of a Chat app | Workspace administrator (`rico-favor`) | Chat apps need Business or Enterprise and administrator approval | **Not yet handled** |
| A sandbox Basecamp project for testing | Basecamp account owner | So no test touches the real pipeline | **Agreed to use**; likely same credentials as `rock-dashboards` events dashboard |
| Which request types need QA, and what proves it | PM and template owners | They own the templates | **Agreed already**; follow-up needed on details (**Department Heads**, e.g. Global, Brisbane, etc., do the QA) |
| Retention periods, and notifying people who have not opted in | Data protection owner (`marco-favor`) | Staff data | Owner is **`marco-favor`** (30-day retention, opt-in notifications) |
| Enabling GitHub Actions for this repository, if wanted | Organization owner (`rico-favor`) | It is disabled by the organization | **Local CI preferred** (GitHub Actions CI is available but very limited monthly) |

## 6. What you do not need to do yet

- Provision anything for production.
- Change anything in Basecamp's lists or templates.
- Ask staff to do anything.
