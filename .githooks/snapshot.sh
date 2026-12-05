#!/usr/bin/env bash
# Shell helpers shared by the repository hooks. Compatible with Bash 3.2.

hook_init() {
  HOOK_GIT_VARS="$(git rev-parse --local-env-vars)"
  HOOK_TMP="$(mktemp -d "${TMPDIR:-/tmp}/lucy-hook.XXXXXX")"
  trap 'rm -rf -- "$HOOK_TMP"' EXIT
  HOOK_PATHS="$HOOK_TMP/changed-paths"
}

hook_affects_spec_suite() {
  case "$1" in
    docs/README.md|docs/specs/*|docs/plans/*|docs/roadmap/*|docs/backlog/*|docs/governance/*|docs/reviews/*|docs/ui-ux-feedback/*|docs/qa/uat/*|docs/releases/*-scope.md|docs/webui/webui-impl-status.md|*/docs/*-spec.md)
      return 0 ;;
    webui/docs/*|webui/src/app/*|webui/server/index.ts|webui/server/semantic-batch-routes.ts|webui/server/admin/*|webui/server/eval/*|webui/server/ops/*|webui/server/proxy/*|webui/config/access.yaml.example|evals/*|skills/*|semantic-layer/*)
      return 0 ;;
    package.json|scripts/lint-spec*.mjs|scripts/gates/run-spec-suite.sh|scripts/lint/uat-verdict-gate*.mjs|scripts/uat/check-e2e-ledger.mjs)
      return 0 ;;
  esac
  return 1
}

hook_in_snapshot() (
  for git_var in $HOOK_GIT_VARS; do
    unset "$git_var"
  done
  cd "$HOOK_SNAPSHOT"
  "$@"
)

hook_make_snapshot() {
  local commit="$1"
  local tree="$1"
  local objects object_format shallow staged_index

  HOOK_SNAPSHOT="$(mktemp -d "$HOOK_TMP/tree.XXXXXX")"
  objects="$(git rev-parse --path-format=absolute --git-path objects)"
  object_format="$(git rev-parse --show-object-format)"
  hook_in_snapshot git init -q --template= --object-format="$object_format"
  printf '%s\n' "$objects" > "$HOOK_SNAPSHOT/.git/objects/info/alternates"
  mkdir -p "$HOOK_SNAPSHOT/.git/info"
  printf '%s\n' '/node_modules' '/webui/node_modules' >> "$HOOK_SNAPSHOT/.git/info/exclude"

  shallow="$(git rev-parse --path-format=absolute --git-path shallow)"
  if [ -f "$shallow" ]; then
    cp "$shallow" "$HOOK_SNAPSHOT/.git/shallow"
  fi
  # The release ledger resolves tags even when the hook's HEAD is detached.
  git for-each-ref --format='update %(refname) %(objectname)' refs/tags |
    hook_in_snapshot git update-ref --stdin

  if [ "$commit" = "staged" ]; then
    # write-tree may update its index cache. Use a copy and keep any new objects
    # in the temporary repository. Git still resolves a split index in the source repo.
    staged_index="$HOOK_TMP/staged-index"
    cp "$(git rev-parse --path-format=absolute --git-path index)" "$staged_index"
    tree="$(GIT_INDEX_FILE="$staged_index" GIT_OBJECT_DIRECTORY="$HOOK_SNAPSHOT/.git/objects" git write-tree)"
    if ! commit="$(git rev-parse --verify -q 'HEAD^{commit}')"; then
      commit=""
    fi
  fi
  if [ -n "$commit" ]; then
    hook_in_snapshot git update-ref --no-deref HEAD "$commit"
  fi
  hook_in_snapshot git read-tree "$tree"
  # These gates read code, manifests and UAT reports. Keep large media and
  # compressed UAT artifacts in the Git index without unpacking their blobs.
  hook_in_snapshot git ls-files -z -- \
    ':(glob)docs/qa/uat/**/*.gz' \
    ':(glob)docs/qa/uat/**/*.png' \
    ':(glob)docs/qa/uat/**/*.mp4' |
    hook_in_snapshot git update-index --skip-worktree -z --stdin
  hook_in_snapshot git checkout-index --all

  if [ -d "$REPO_ROOT/node_modules" ]; then
    ln -s "$REPO_ROOT/node_modules" "$HOOK_SNAPSHOT/node_modules"
  fi
  if [ -d "$REPO_ROOT/webui/node_modules" ] && [ -d "$HOOK_SNAPSHOT/webui" ]; then
    ln -s "$REPO_ROOT/webui/node_modules" "$HOOK_SNAPSHOT/webui/node_modules"
  fi
}

hook_run_spec_suite() {
  if [ -f "$HOOK_SNAPSHOT/scripts/gates/run-spec-suite.sh" ]; then
    hook_in_snapshot bash scripts/gates/run-spec-suite.sh
  else
    # Hooks installed in the current checkout can also validate an older ref.
    hook_in_snapshot bash "$REPO_ROOT/scripts/gates/run-spec-suite.sh"
  fi
}
