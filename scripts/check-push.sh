#!/usr/bin/env sh
# Everything a branch must pass. The pre-push hook runs this. So does the workflow that checks one pull request by hand.
# CHANGED_BASE: what the branch is compared with. Default: scripts/changed-base.mjs.
# NATIVE_BUILD_PENDING: codex, grok or codex,grok, while their binaries wait for a rebuild.
set -eu

base="$(node scripts/changed-base.mjs)"
pending=",${NATIVE_BUILD_PENDING:-},"
codex=pi/extensions/codex-conversion

case "$pending" in
  ,,|,codex,|,grok,|,codex,grok,) ;;
  *) echo "Expected NATIVE_BUILD_PENDING=codex, grok or codex,grok" >&2; exit 1 ;;
esac

if [ "${SKIP_CHANGESET_CHECK:-}" != "1" ]; then
  CHANGED_BASE="$base" bun run changeset:check
fi
if ! git diff --quiet "$base...HEAD" -- "$codex/src/tools/code-mode/host-assets.ts" "$codex/scripts/code-mode"; then
  bun run --cwd "$codex" verify:code-mode-host-assets
fi
case "$pending" in *,codex,*) ;; *) bun run --cwd "$codex" verify:codex-tool-binaries ;; esac
case "$pending" in *,grok,*) ;; *) node pi/extensions/live-voice/scripts/plan-grok-audio-binaries.mjs --check ;; esac
bun run scripts/check-changed.mjs --all

if [ "$pending" != ",," ]; then
  echo "Native build pending: run bun run check:all on the rebuilt binaries before merging." >&2
fi
if [ -n "$(git status --porcelain)" ]; then
  git status --short >&2
  echo "Checks changed the checkout. Commit or fix the files above." >&2
  exit 1
fi
