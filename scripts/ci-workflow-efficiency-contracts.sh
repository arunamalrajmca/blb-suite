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

echo "PASS: CI efficiency contracts."

# The AST job is intentionally skipped on main pushes; the regression gate must accept that one scoped skip.
grep -Fq "github.event_name == 'push' && needs.repository-ast-audits.result == 'skipped'" "$hard_gate"
grep -Fq '[ "${{ github.event_name }}" = "push" ] && [ "${{ needs.repository-ast-audits.result }}" = "skipped" ]' "$hard_gate"
