#!/usr/bin/env bash
# idk dev-setup doctor. Read-only: it checks, it never logs in, writes or deploys.
# It prints names and states only, never a secret value.
#
#   doctor.sh            tooling, repo, GitHub, Vercel, preview health and sign-in, Auth0 CLI, Rock config
#   doctor.sh --rock     also one read-only whoami call on rock-preview (announced)
#   doctor.sh --remote   also check the Auth0 CLI on favor-imac-2 through herdr
#   doctor.sh --full     also run `pnpm run check` (about a minute)
#
# Exit status: 0 when nothing blocks dev work, 1 when at least one BLOCKED line was printed.

set -u

REPO="$(git -C "$(dirname "$0")" rev-parse --show-toplevel 2>/dev/null || pwd)"
DEPLOY_DIR="${IDK_DEPLOY_DIR:-$HOME/idk-deploy-main}"
VERCEL_SCOPE="favor-church"
VERCEL_PROJECT_ID="prj_pgLDBtJsooEcVuQ59sjEDRHePUrj"
PREVIEW_URL="https://idk-preview.favor.church"
AUTH0_TENANT="favorchurch.au.auth0.com"
ROCK_POST_LOGIN_ACTION="b59a5cb2-5f71-4b2d-8196-5b7f5311be97"
ROCK_ENV_FILE="$HOME/.config/rock-favor/.env"
REMOTE_MACHINE="favor-imac-2"

RUN_ROCK=0 RUN_REMOTE=0 RUN_FULL=0
for arg in "$@"; do
  case "$arg" in
    --rock) RUN_ROCK=1 ;;
    --remote) RUN_REMOTE=1 ;;
    --full) RUN_FULL=1 ;;
    -h|--help) sed -n '2,11p' "$0"; exit 0 ;;
    *) echo "unknown option: $arg" >&2; exit 2 ;;
  esac
done

BLOCKED=0
ok()      { printf '  OK       %s\n' "$1"; }
note()    { printf '  NOTE     %s\n' "$1"; }
blocked() { printf '  BLOCKED  %s\n           fix: %s\n' "$1" "$2"; BLOCKED=1; }
section() { printf '\n%s\n' "$1"; }
have()    { command -v "$1" >/dev/null 2>&1; }

version_ge() { [ "$(printf '%s\n%s\n' "$2" "$1" | sort -V | head -1)" = "$2" ]; }

section "Tooling"
if have node; then
  v="$(node -v | tr -d v)"
  if version_ge "$v" "22.12.0"; then ok "node $v"; else blocked "node $v is older than 22.12" "install Node 22.12 or later"; fi
else blocked "node is missing" "install Node 22.12 or later"; fi
want_pnpm="$(sed -n 's/.*"packageManager": *"pnpm@\([^"]*\)".*/\1/p' "$REPO/package.json")"
if have pnpm; then
  v="$(pnpm -v)"
  if [ "$v" = "$want_pnpm" ]; then ok "pnpm $v"; else blocked "pnpm $v, the repo pins $want_pnpm" "corepack enable && corepack prepare pnpm@$want_pnpm --activate"; fi
else blocked "pnpm is missing" "corepack enable && corepack prepare pnpm@$want_pnpm --activate"; fi
if have gitleaks; then ok "gitleaks $(gitleaks version 2>/dev/null | head -1)"; else blocked "gitleaks is missing" "brew install gitleaks"; fi
if have herdr; then ok "herdr $(herdr --version 2>/dev/null | awk '{print $2}')"; else note "herdr is missing (only needed to run workers)"; fi

section "Repository"
if [ "$(git -C "$REPO" config core.hooksPath)" = ".githooks" ]; then ok "git hooks enabled (.githooks)"; else blocked "git hooks are off" "git -C $REPO config core.hooksPath .githooks"; fi
if [ -f "$REPO/node_modules/.modules.yaml" ]; then ok "dependencies installed"; else blocked "dependencies not installed" "cd $REPO && pnpm install --frozen-lockfile"; fi
if [ "$RUN_FULL" = 1 ]; then
  if (cd "$REPO" && pnpm run check >/tmp/idk-doctor-check.log 2>&1); then ok "pnpm run check passed"; else blocked "pnpm run check failed" "read /tmp/idk-doctor-check.log"; fi
fi

section "GitHub"
if have gh && login="$(gh api user --jq .login 2>/dev/null)"; then
  ok "gh signed in as $login"
  if gh api repos/favorchurch/idk.favor.church --jq .name >/dev/null 2>&1; then ok "favorchurch/idk.favor.church reachable"; else blocked "no access to favorchurch/idk.favor.church" "gh auth login (as marco-favor)"; fi
else blocked "gh is not signed in" "gh auth login"; fi

section "Vercel"
VERCEL_OK=0
if have vercel && who="$(vercel whoami 2>/dev/null | tail -1)" && [ -n "$who" ]; then
  ok "vercel signed in as $who"
  if [ -f "$DEPLOY_DIR/.vercel/project.json" ] && grep -q "$VERCEL_PROJECT_ID" "$DEPLOY_DIR/.vercel/project.json"; then
    ok "deploy checkout $DEPLOY_DIR is linked to idk-favor-church"; VERCEL_OK=1
  else
    blocked "no deploy checkout linked to idk-favor-church at $DEPLOY_DIR" \
      "git clone https://github.com/favorchurch/idk.favor.church $DEPLOY_DIR && cd $DEPLOY_DIR && vercel link --project idk-favor-church --scope $VERCEL_SCOPE --yes"
  fi
else blocked "vercel CLI is not signed in" "vercel login (an account on the favor-church team)"; fi

if [ "$VERCEL_OK" = 1 ]; then
  health="$(cd "$DEPLOY_DIR" && vercel curl /health --deployment "$PREVIEW_URL" --scope "$VERCEL_SCOPE" 2>/dev/null | tail -1)"
  case "$health" in
    *'"status":"ok"'*) ok "preview /health: $health" ;;
    *) blocked "preview /health did not answer ok" "check the alias: vercel alias ls --scope $VERCEL_SCOPE | grep idk-preview" ;;
  esac
  names="$(cd "$DEPLOY_DIR" && vercel env ls preview --scope "$VERCEL_SCOPE" 2>/dev/null | awk 'NR>1 && $1 ~ /^[A-Z][A-Z0-9_]+$/ {print $1}')"
  has() { printf '%s\n' "$names" | grep -qx "$1"; }
  auth0_n=0; for n in AUTH0_DOMAIN AUTH0_AUDIENCE AUTH0_CLIENT_ID AUTH0_CLIENT_SECRET; do has "$n" && auth0_n=$((auth0_n+1)); done
  siwv_n=0; for n in IDK_VERCEL_CLIENT_ID IDK_VERCEL_CLIENT_SECRET IDK_VERCEL_OPERATORS; do has "$n" && siwv_n=$((siwv_n+1)); done
  if [ "$auth0_n" = 4 ]; then
    ok "preview sign-in: Auth0 (all four AUTH0_* set; Auth0 wins over Sign in with Vercel)"
    PREVIEW_SIGNIN="auth0"
  elif [ "$siwv_n" = 3 ]; then
    ok "preview sign-in: Sign in with Vercel (IDK_VERCEL_* set)"
    PREVIEW_SIGNIN="vercel"
  else
    blocked "preview has no complete sign-in (AUTH0_* $auth0_n/4, IDK_VERCEL_* $siwv_n/3)" \
      "set one complete group on Preview; see favorchurch/b3-private idk/handovers/2026-12-11-idk-preview-activation-runbook.md (private repository)"
    PREVIEW_SIGNIN="none"
  fi
  has IDK_ROCK_ACCESS_MAP_GUID && ok "IDK_ROCK_ACCESS_MAP_GUID set" || blocked "IDK_ROCK_ACCESS_MAP_GUID missing" "see the activation runbook, step 2"
fi

section "Auth0 CLI ($AUTH0_TENANT)"
check_auth0() {
  # Prints one status word. Errors come back as JSON on stdout or stderr, so read both.
  out="$(auth0 api get "actions/actions/$ROCK_POST_LOGIN_ACTION" --no-input 2>&1)"
  if printf '%s' "$out" | grep -q '"session_expired"'; then echo expired
  elif printf '%s' "$out" | grep -q '"secrets"'; then echo ok
  elif printf '%s' "$out" | grep -qiE 'config.json|not logged in|login'; then echo none
  else echo error; fi
}
if have auth0; then
  case "$(check_auth0)" in
    ok)
      ok "auth0 CLI authorized"
      action="$(auth0 api get "actions/actions/$ROCK_POST_LOGIN_ACTION" --no-input 2>/dev/null)"
      if printf '%s' "$action" | grep -q '"ROCK_PREVIEW_API_TOKEN"'; then
        ok "Rock Post-Login Action has a ROCK_PREVIEW_API_TOKEN secret"
      elif [ "${PREVIEW_SIGNIN:-}" = "auth0" ]; then
        blocked "Rock Post-Login Action has no ROCK_PREVIEW_API_TOKEN, so Auth0 sign-in on idk-preview fails (missing-rock-person)" \
          "deploy rock-auth0 #150 and add the preview key as that secret on all three Rock Actions"
      else
        note "Rock Post-Login Action has no ROCK_PREVIEW_API_TOKEN (only matters for Auth0 sign-in on preview)"
      fi ;;
    expired) blocked "auth0 CLI session expired" "auth0 login --domain $AUTH0_TENANT  (as a user); lasting fix: favorchurch/rock-auth0#151" ;;
    none)    blocked "auth0 CLI is not logged in" "auth0 login --domain $AUTH0_TENANT  (as a user); lasting fix: favorchurch/rock-auth0#151" ;;
    *)       blocked "auth0 CLI could not read the Rock Post-Login Action" "auth0 login --domain $AUTH0_TENANT; check the account's tenant role" ;;
  esac
else blocked "auth0 CLI is missing" "brew install auth0/auth0-cli/auth0"; fi

if [ "$RUN_REMOTE" = 1 ]; then
  section "Auth0 CLI on $REMOTE_MACHINE (herdr)"
  if have herdr && herdr machine status 2>/dev/null | grep -q "$REMOTE_MACHINE.*reachable"; then
    note "$REMOTE_MACHINE is reachable; run this script there, or in a herdr pane: auth0 api get 'actions/actions?per_page=1' --no-input"
  else
    note "$REMOTE_MACHINE is not reachable through herdr"
  fi
fi

section "Rock (rock-favor)"
if [ -f "$ROCK_ENV_FILE" ]; then
  perm="$(stat -f '%Lp' "$ROCK_ENV_FILE" 2>/dev/null || stat -c '%a' "$ROCK_ENV_FILE")"
  [ "$perm" = 600 ] && ok "$ROCK_ENV_FILE is chmod 600" || blocked "$ROCK_ENV_FILE is chmod $perm" "chmod 600 $ROCK_ENV_FILE"
  for n in ROCK_PREVIEW_API_URL ROCK_PREVIEW_API_TOKEN; do
    grep -q "^$n=." "$ROCK_ENV_FILE" && ok "$n present" || blocked "$n missing" "install the rock-favor plugin and add the preview key to $ROCK_ENV_FILE"
  done
  if [ "$RUN_ROCK" = 1 ]; then
    whoami_py="$(ls "$HOME"/Git/rock-favor/tools/whoami.py 2>/dev/null || find "$HOME"/.claude* "$HOME"/.cswap -path '*rock-favor*' -name whoami.py 2>/dev/null | head -1)"
    if [ -n "$whoami_py" ]; then
      echo "  [rock-preview] read-only whoami (rock-preview.favor.church):"
      python3 "$whoami_py" --env preview 2>&1 | sed 's/^/           /' | tail -2
    else note "whoami.py not found (rock-favor plugin)"; fi
  fi
else blocked "$ROCK_ENV_FILE is missing" "install the rock-favor plugin and follow its environment setup"; fi

echo
if [ "$BLOCKED" = 0 ]; then echo "READY: nothing blocks dev work."; else echo "NOT READY: fix the BLOCKED lines above, then run this again."; fi
exit "$BLOCKED"
