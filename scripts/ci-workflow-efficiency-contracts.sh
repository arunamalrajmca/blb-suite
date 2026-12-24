#!/usr/bin/env bash
set -euo pipefail

action=".github/actions/ci-section-checkpoint/action.yml"
focused=".github/workflows/ast-audit-regressions.yml"
hard_gate=".github/workflows/browser-tests.yml"
contract=".github/workflows/ci-checkpoint-contract-validation.yml"

! grep -Fq 'npx playwright --version' "$action"
grep -Fq "require.resolve('playwright')" "$action"
grep -Fq "process.stdout.write('not-installed')" "$action"

grep -Fq "scripts/ast-unified-dynamic-runtime-reachability-audit.js" "$focused"
grep -Fq "scripts/ast-unified-dynamic-runtime-reachability-audit.test.js" "$focused"
! grep -Fq 'scripts/ast-*-audit' "$focused"
! grep -Fq 'Run unified dynamic-runtime reachability analysis' "$focused"
grep -Fq 'cache: npm' "$focused"
grep -Fq 'cache-dependency-path: package.json' "$focused"
grep -Fq -- '--prefer-offline --no-audit --no-fund' "$focused"
grep -Fq 'cancel-in-progress: true' "$focused"

sed -n '/^  repository-ast-audits:/,/^  regression-package:/p' "$hard_gate" > "$RUNNER_TEMP/repository-ast-job.yml"
grep -Fq 'cache: npm' "$RUNNER_TEMP/repository-ast-job.yml"
grep -Fq 'cache-dependency-path: package.json' "$RUNNER_TEMP/repository-ast-job.yml"
grep -Fq -- '--prefer-offline --no-audit --no-fund' "$RUNNER_TEMP/repository-ast-job.yml"
grep -Fq "always_run: 'true'" "$RUNNER_TEMP/repository-ast-job.yml"
grep -Fq "github.event_name != 'push'" "$RUNNER_TEMP/repository-ast-job.yml"

grep -Fq 'cache: npm' "$contract"
grep -Fq 'cache-dependency-path: package.json' "$contract"
grep -Fq 'actions/cache@v6' "$contract"
grep -Fq 'actionlint-${{ runner.os }}-${{ runner.arch }}-v1.7.7' "$contract"
grep -Fq 'if [[ ! -x "$(go env GOPATH)/bin/actionlint" ]]' "$contract"
grep -Fq -- '--prefer-offline --no-audit --no-fund' "$contract"

# Non-runtime AST and CI classifier tooling must not start the post-merge References browser workflow.
reference_workflow=".github/workflows/browser-e2e-reference.yml"
for excluded in \
  "classify-ast-audit-scope.mjs" \
  "classify-ast-audit-scope.test.mjs" \
  "ast-audit-input-fingerprint.mjs" \
  "ast-audit-input-fingerprint.test.mjs" \
  "verify-ast-audit-concurrency-equivalence.mjs" \
  "ci-change-policy.mjs" \
  "ci-change-policy.test.mjs"; do
  grep -Fq "!scripts/$excluded" "$reference_workflow"
done
grep -Fq "!scripts/ast-*-audit.js" "$reference_workflow"
grep -Fq "!scripts/ast-*-audit.test.js" "$reference_workflow"

# Comparison-base resolution is shared by the two routine routing workflows.
base_resolver=".github/actions/resolve-ci-base/action.yml"
grep -Fq 'git fetch --no-tags origin "$BASE_REF"' "$base_resolver"
grep -Fq 'git merge-base FETCH_HEAD HEAD' "$base_resolver"
grep -Fq 'echo "sha=$FALLBACK_SHA"' "$base_resolver"
for workflow in "$hard_gate" "$reference_workflow"; do
  [[ $(grep -Fc 'uses: ./.github/actions/resolve-ci-base' "$workflow") -eq 2 ]]
  ! grep -Fq 'git fetch --no-tags origin "$BASE_REF"' "$workflow"
  ! grep -Fq 'git merge-base FETCH_HEAD HEAD' "$workflow"
done

echo "PASS: CI efficiency contracts."

# The AST job is intentionally skipped on main pushes; the regression gate must accept that one scoped skip.
grep -Fq "github.event_name == 'push' && needs.repository-ast-audits.result == 'skipped'" "$hard_gate"
grep -Fq '[ "${{ github.event_name }}" = "push" ] && [ "${{ needs.repository-ast-audits.result }}" = "skipped" ]' "$hard_gate"
