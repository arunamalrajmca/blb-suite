import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { selectReferenceMatrix } from "../../scripts/select-reference-matrix.mjs";
import { featureSpecs, referenceDelegatedSpecs, togglePermissionSpecs } from "../../scripts/ci-routing-registry.mjs";

const selectorSource = readFileSync(
  new URL("../../scripts/select-browser-specs.mjs", import.meta.url),
  "utf8"
);
const classifierSource = readFileSync(
  new URL("../../scripts/classify-ci-changes.mjs", import.meta.url),
  "utf8"
);
const registrySource = readFileSync(
  new URL("../../scripts/ci-routing-registry.mjs", import.meta.url),
  "utf8"
);
const policySource = readFileSync(
  new URL("../../scripts/ci-change-policy.mjs", import.meta.url),
  "utf8"
);
const referenceMatrixSource = readFileSync(
  new URL("../../scripts/reference-e2e-matrix.json", import.meta.url),
  "utf8"
);

function git(cwd, ...args) {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

function put(root, path, content = "// fixture\n") {
  const target = join(root, path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content);
}

function fixture(selector = selectorSource, registry = registrySource) {
  const root = mkdtempSync(join(tmpdir(), "blb-selector-test-"));
  git(root, "init", "-q");
  git(root, "config", "user.email", "selector-test@example.invalid");
  git(root, "config", "user.name", "Selector test");
  put(root, "scripts/select-browser-specs.mjs", selector);
  put(root, "scripts/classify-ci-changes.mjs", classifierSource);
  put(root, "scripts/ci-routing-registry.mjs", registry);
  put(root, "scripts/ci-change-policy.mjs", policySource);
  put(root, "scripts/reference-e2e-matrix.json", referenceMatrixSource);
  put(root, "package.json", JSON.stringify({ name: "fixture", version: "1.0.0", scripts: { test: "before" } }) + "\n");
  put(root, "extension/content.js");
  put(root, "extension/background.js");
  put(root, "tests/browser/kjv-residual-candidate-pruning.spec.js");
  put(root, "extension/generic-clause-discovery.js");
  put(root, "extension/study-session-service.js");
  put(root, "extension/popup.js");
  put(root, "extension/popup.html");
  put(root, "extension/redirect-scripttagger.js");
  put(root, "extension/omnibox-search-helpers.js");
  put(root, "extension/multiverse-copy.js");
  put(root, "extension/multiverse-handoff.js");
  put(root, "extension/multiverse-tool-view.js");
  put(root, "extension/blb-passive-new-tab-targets.js");
  put(root, "extension/blb-parse-popup.js");
  put(root, "extension/blb-verse-link-navigation.js");
  put(root, "extension/source-page-collector.js");
  put(root, "extension/blb-auto-hyperlinker.js");
  put(root, "extension/blb-draggable-button.js");
  put(root, "extension/study-reference-capture.js");
  put(root, "extension/study-session-export.js");
  put(root, "extension/criteria-search-navigation.js");
  put(root, "extension/webster-collector.js");
  put(root, "extension/kjv-case-sensitive-words.js");
  put(root, "tests/browser/webster-collector-behavior.spec.js", "import { test } from '@playwright/test';\n");
  put(root, "tests/browser/blb-auto-hyperlinker.spec.js", "import { test } from '@playwright/test';\n");
  put(root, "tests/browser/blb-draggable-button.spec.js", "import { test } from '@playwright/test';\n");
  put(root, "tests/browser/audit-defect-regressions.spec.js", "import { test } from '@playwright/test';\n");
  put(root, "tests/browser/study-reference-capture.spec.js", "import { test } from '@playwright/test';\n");
  put(root, "tests/browser/study-session-popup-ui-regression.spec.js", "import { test } from '@playwright/test';\n");
  put(root, "tests/browser/study-auto-stop-ui-state-regression.spec.js", "import { test } from '@playwright/test';\n");
  put(root, "tests/browser/study-session-concurrency.spec.js", "import { test } from '@playwright/test';\n");
  put(root, "tests/browser/case-sensitive-routing-behavior.spec.js", "import { test } from '@playwright/test';\n");
  put(root, "tests/browser/kjv-corpus-lazy-loading.spec.js", "import { test } from '@playwright/test';\n");
  put(root, "tests/browser/generic-selection-extraction.spec.js", "import { test } from '@playwright/test';\n");
  put(root, "tests/browser/arbitrary-webpage-selection-matrix.spec.js", "const { test, expect } = require('./fixtures');\n");
  put(root, "tests/browser/explicit-reference-phrase-index-guard.spec.js", "const { test, expect } = require('./fixtures');\n");
  put(root, "tests/browser/omnibox-boolean-operators.spec.js", "import { test } from '@playwright/test';\n");
  put(root, "tests/browser/e2e-core-user-actions.spec.js", "import { test } from '@playwright/test';\n");
  put(root, "tests/browser/multiverse-tab-reuse.spec.js", "import { test } from '@playwright/test';\n");
  put(root, "tests/browser/multiverse-tool-view.spec.js", "import { test } from '@playwright/test';\n");
  put(root, "tests/browser/multiverse-handoff.spec.js", "import { test } from '@playwright/test';\n");
  put(root, "tests/browser/blb-passive-new-tab-targets.spec.js", "import { test } from '@playwright/test';\n");
  put(root, "tests/browser/blb-parse-popup.spec.js", "import { test } from '@playwright/test';\n");
  put(root, "tests/browser/source-page-collector-behavior.spec.js", "import { test } from '@playwright/test';\n");
  put(root, "tests/browser/source-page-button-redirect-separation.spec.js", "import { test } from '@playwright/test';\n");
  put(root, "tests/browser/blb-verse-link-navigation.spec.js", "import { test } from '@playwright/test';\n");
  put(root, "tests/browser/criteria-search-navigation.spec.js", "import { test } from '@playwright/test';\n");
  put(root, "tests/browser/criteria-end-to-end-profile.spec.js", "const {test, expect} = require('./fixtures');\n");
  put(root, "tests/browser/feature-lifecycle-regressions.spec.js", "import { test } from '@playwright/test';\n");
  put(root, "tests/browser/extension-reference-actions.spec.js", "import { test } from '@playwright/test';\n");
  put(root, "tests/browser/extension-lifecycle.spec.js", "import { test } from '@playwright/test';\n");
  put(root, "tests/browser/content-feature-refresh-races.spec.js", "import { test } from '@playwright/test';\n");
  put(root, "tests/browser/site-registration-opt-out-race.spec.js", "import { test } from '@playwright/test';\n");
  put(root, "tests/browser/optional-host-permission-lifecycle.spec.js", "import { test } from '@playwright/test';\n");
  put(root, "tests/browser/selection-phase-performance.spec.js", "import { test } from '@playwright/test';\\n");
  put(root, "tests/browser/social-feed-selection-latency.spec.js", "import { test } from './fixtures';\\n");
  put(root, "tests/browser/service-worker-lifecycle.spec.js", "import { test } from '@playwright/test';\\n");
  put(root, "tests/browser/service-worker-shortcut-headed.spec.js", "const { test } = require('@playwright/test');\\n");
  put(root, "tests/browser/replaced-tab-lifecycle-races.spec.js", "import { test } from '@playwright/test';\\n");
  put(root, "tests/browser/redirect-toggle-isolation.spec.js", "import { test } from '@playwright/test';\n");
  put(root, "tests/browser/multiverse-clipboard-reference-pattern.spec.js", "import { test } from '@playwright/test';\n");
  put(root, "tests/browser/master-toggle-four-action-recovery.spec.js", "import { test } from './fixtures';\n");
  put(root, "tests/browser/popup-master-toggle-regression.spec.js", "import { test } from '@playwright/test';\n");
  put(root, "tests/browser/popup-site-toggle-independence.spec.js", "import { test } from '@playwright/test';\n");
  put(root, "tests/browser/popup-page-language-detection.spec.js", "const { test, expect } = require('./fixtures');\\n");
  put(root, "tests/browser/facebook-selection-parser.spec.js", "import { test } from '@playwright/test';\n");
  put(root, "tests/browser/substack-selection-parser.spec.js", "import { test } from '@playwright/test';\n");
  put(root, "tests/browser/omnibox-command-routing.spec.js", "import { test } from '@playwright/test';\n");
  put(root, "tests/browser/omnibox-dictionary-routing.spec.js", "import { test } from '@playwright/test';\n");
  put(root, "tests/browser/context-menu-visibility-event-lifecycle.spec.js", "import { test } from '@playwright/test';\n");
  put(root, "tests/browser/bibleref-range-redirect-lifecycle.spec.js", "import { test } from '@playwright/test';\n");
  put(root, "tests/browser/pdf-selection-regressions.spec.js", "import { test } from '@playwright/test';\n");
  put(root, "tests/browser/native-prerender-activation.spec.js", "const { test } = require('./fixtures');\\n");
  put(root, "tests/browser/native-pdf-context-menu-x11.spec.js", "const { test } = require('./fixtures');\\n");
  put(root, "tests/browser/message-port-forwarding.spec.js", "const { test, expect } = require('./fixtures');\\n");
  put(root, "tests/browser/conditional-content-script-registration.spec.js");
  put(root, "tests/browser/redirect-hostnames.spec.js", "import { test } from '@playwright/test';\n");
  put(root, "tests/browser/kings-bible-collector-behavior.spec.js", "import { test } from '@playwright/test';\n");
  put(root, "tests/browser/known-host-extension.spec.js", "import { test } from '@playwright/test';\n");
  put(root, "tests/browser/pr-422-feature-regressions.spec.js", "import { test } from '@playwright/test';\n");
  put(root, "tests/browser/tutorial-page-behavior.spec.js", "import { test } from '@playwright/test';\n");
  put(root, "tests/browser/redirect-hostnames.spec.js", "import { test } from '@playwright/test';\n");
  put(root, "tests/browser/blb-non-kjv-redirect.spec.js", "import { test } from '@playwright/test';\n");
  put(root, "tests/browser/shared-regex-patterns.spec.js", "import { test } from '@playwright/test';\n");
  put(root, "tests/browser/rediscover-sagacity-button.spec.js", "import { test } from '@playwright/test';\n");
  put(root, "tests/browser/research-dom-smoke.spec.js", "import { test } from '@playwright/test';\n");
  put(root, "tests/browser/right-panel-default-expanded.spec.js", "import { test } from '@playwright/test';\n");
  put(root, "tests/browser/multiverse-contiguous-range-routing.spec.js", "import { test } from '@playwright/test';\n");
  put(root, "tests/browser/multiverse-disjoint-chapter-post.spec.js", "import { test } from '@playwright/test';\n");
  put(root, "tests/browser/source-review-correction-validation.spec.js", "import { test } from '@playwright/test';\n");
  put(root, "tests/browser/multiverse-post-failure-regressions.spec.js", "import { test } from '@playwright/test';\n");
  put(root, "tests/browser/performance.spec.js", "import { test } from '@playwright/test';\n");
  put(root, "tests/browser/popup-startup-profile.spec.js", "import { test } from '@playwright/test';\\n");
  put(root, "tests/browser/study-history-startup-phase-profile.spec.js", "import { test } from '@playwright/test';\\n");
  put(root, "tests/browser/study-autostop-combined-read-profile.spec.js", "import { test } from '@playwright/test';\\n");
  put(root, "tests/browser/popup-study-history-profile.spec.js", "import { test } from '@playwright/test';\\n");
  put(root, "tests/browser/performance-batch.spec.js", "import { test } from '@playwright/test';\n");
  put(root, "tests/browser/content-script-startup-profile.spec.js", "import { test } from '@playwright/test';\\n");
  put(root, "tests/browser/content-script-startup-feature-profile.spec.js", "import { test } from '@playwright/test';\\n");
  put(root, "tests/browser/content-script-startup-doubleclick-profile.spec.js", "import { test } from '@playwright/test';\\n");
  put(root, "tests/browser/content-script-bundle-path-profile.spec.js", "const { test, expect } = require('./fixtures');\\n");
  put(root, "tests/browser/kjv-corpus-memory.spec.js", "import { test } from '@playwright/test';\n");
  put(root, "tests/browser/background-worker-startup-initializers.spec.js", "import { test } from '@playwright/test';\n");
  put(root, "tests/browser/background-book-alias-startup-ab.spec.js", "import { test } from '@playwright/test';\n");
  put(root, "tests/browser/double-click-reference-routing.spec.js", "const { test, expect } = require('./fixtures');\n");
  put(root, "tests/browser/criteria-validation-yield-policy.spec.js", "const {test, expect} = require('./fixtures');\n");
  put(root, "tests/browser/shared-kjv-relevance-context-profile.spec.js", "const { test, expect } = require('./fixtures');\n");
  put(root, "tests/browser/scripttagger-global-injection.spec.js", "import { test } from '@playwright/test';\n");
  put(root, "tests/browser/site-feature-defaults.spec.js", "import { test } from '@playwright/test';\n");
  put(root, "tests/browser/study-session-popup-ui-regression.spec.js", "import { test } from '@playwright/test';\n");
  put(root, "tests/browser/study-auto-stop-ui-state-regression.spec.js", "import { test } from '@playwright/test';\n");
  put(root, "tests/browser/study-backup-restore.spec.js", "import { test } from '@playwright/test';\n");
  put(root, "tests/browser/fixtures.js");
  git(root, "add", ".");
  git(root, "commit", "-qm", "baseline");
  return { root, base: git(root, "rev-parse", "HEAD") };
}

function commitChange(root, path, content) {
  put(root, path, content);
  git(root, "add", path);
  git(root, "commit", "-qm", "scenario change");
}

function select(root, base) {
  return execFileSync("node", ["scripts/select-browser-specs.mjs", base], {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, GITHUB_EVENT_NAME: "pull_request", GITHUB_REF: "refs/pull/1/merge" }
  });
}

function withFixture(run, selector = selectorSource, registry = registrySource) {
  const { root, base } = fixture(selector, registry);
  try { run(root, base); } finally { rmSync(root, { recursive: true, force: true }); }
}

test("mapped feature implementation selects its focused behavioral spec", () => {
  withFixture((root, base) => {
    commitChange(root, "extension/omnibox-search-helpers.js", "// changed\n");
    const output = select(root, base);
    assert.match(output, /full_browser_suite=false/);
    assert.match(output, /changed_specs=tests\/browser\/omnibox-boolean-operators\.spec\.js/);
    assert.match(output, /group_a_required=true/);
  });
});

test("arbitrary webpage selection browser tests are routed to their dedicated References matrix", () => {
  withFixture((root, base) => {
    commitChange(root, "tests/browser/arbitrary-webpage-selection-matrix.spec.js", "// changed arbitrary webpage selection coverage\n");
    const output = select(root, base);
    assert.match(output, /full_browser_suite=false/);
    assert.ok(output.includes("changed_specs=tests/browser/arbitrary-webpage-selection-matrix.spec.js"));
    assert.match(output, /reference_required=true/);
    assert.match(output, /group_a_required=false/);
  });
  const matrix = selectReferenceMatrix(JSON.parse(referenceMatrixSource), {
    changedSpecs: "tests/browser/arbitrary-webpage-selection-matrix.spec.js"
  });
  assert.equal(matrix.length, 1);
  assert.equal(matrix[0].group, "arbitrary-webpage-selection");
});

test("double-click reference routing browser tests are delegated to their dedicated References matrix", () => {
  withFixture((root, base) => {
    commitChange(root, "tests/browser/double-click-reference-routing.spec.js", "// changed double-click routing coverage\n");
    const output = select(root, base);
    assert.match(output, /full_browser_suite=false/);
    assert.ok(output.includes("changed_specs=tests/browser/double-click-reference-routing.spec.js"));
    assert.match(output, /reference_required=true/);
    assert.match(output, /group_a_required=false/);
  });
  const matrix = selectReferenceMatrix(JSON.parse(referenceMatrixSource), {
    changedSpecs: "tests/browser/double-click-reference-routing.spec.js"
  });
  assert.equal(matrix.length, 1);
  assert.equal(matrix[0].group, "double-click-reference-routing-regressions");
});

test("missing mapped behavioral spec falls back to the full browser suite", () => {
  const staleMapping = registrySource.replace(
    'specs: ["tests/browser/omnibox-boolean-operators.spec.js"]',
    'specs: ["tests/browser/missing-feature.spec.js"]'
  );
  assert.notEqual(staleMapping, registrySource, "fixture must replace the intended feature mapping");
  withFixture((root, base) => {
    commitChange(root, "extension/omnibox-search-helpers.js", "// changed\n");
    const output = select(root, base);
    assert.match(output, /full_browser_suite=true/);
    assert.match(output, /missing_mapped_specs:[\s\S]*missing-feature\.spec\.js/);
    assert.match(output, /group_a_required=true/);
    assert.match(output, /group_b_required=true/);
    assert.match(output, /reference_required=true/);
  }, selectorSource, staleMapping);
});

test("site-feature fail-closed behavior runs in the required gate for popup and shared-content changes", () => {
  withFixture((root, base) => {
    commitChange(root, "extension/popup.js", "// changed popup permissions\n");
    const popupOutput = select(root, base);
    assert.match(popupOutput, /full_browser_suite=false/);
    assert.match(popupOutput, /changed_specs=.*redirect-toggle-isolation\.spec\.js/);
    assert.match(popupOutput, /changed_specs=.*popup-master-toggle-regression\.spec\.js/);
    assert.match(popupOutput, /changed_specs=.*popup-site-toggle-independence\.spec\.js/);
    assert.match(popupOutput, /group_a_required=true/);
    assert.match(popupOutput, /group_b_required=false/);
    assert.match(popupOutput, /reference_required=true/);
  });
  withFixture((root, base) => {
    commitChange(root, "extension/background.js", "// changed shared background behavior\n");
    const backgroundOutput = select(root, base);
    assert.match(backgroundOutput, /full_browser_suite=true/);
    assert.match(backgroundOutput, /changed_specs=.*popup-master-toggle-regression\.spec\.js/);
    assert.match(backgroundOutput, /changed_specs=.*popup-site-toggle-independence\.spec\.js/);
    assert.match(backgroundOutput, /changed_specs=.*facebook-selection-parser\.spec\.js/);
    assert.match(backgroundOutput, /changed_specs=.*substack-selection-parser\.spec\.js/);
    assert.match(backgroundOutput, /changed_specs=.*omnibox-command-routing\.spec\.js/);
    assert.match(backgroundOutput, /changed_specs=.*pdf-selection-regressions\.spec\.js/);
    assert.match(backgroundOutput, /reference_required=true/);
  });
  withFixture((root, base) => {
    commitChange(root, "extension/content.js", "// changed shared content behavior\n");
    const contentOutput = select(root, base);
    assert.match(contentOutput, /full_browser_suite=true/);
    assert.match(contentOutput, /changed_specs=.*redirect-toggle-isolation\.spec\.js/);
    assert.match(contentOutput, /changed_specs=.*multiverse-clipboard-reference-pattern\.spec\.js/);
    assert.match(contentOutput, /group_b_required=true/);
    assert.match(contentOutput, /reference_required=true/);
  });
});

test("mixed Group B runtime and unrelated browser-spec edits still run the changed spec", () => {
  withFixture((root, base) => {
    commitChange(root, "extension/redirect-scripttagger.js", "// changed redirect injection\n");
    commitChange(root, "tests/browser/redirect-toggle-isolation.spec.js", "// changed unrelated browser test\n");
    const output = select(root, base);
    assert.match(output, /changed_specs=.*tests\/browser\/scripttagger-global-injection\.spec\.js/);
    assert.match(output, /changed_browser_specs=.*redirect-toggle-isolation\.spec\.js/);
    assert.ok(output.split(String.fromCharCode(10)).includes("group_a_changed_browser_specs="),
      "toggle matrix owns the changed toggle spec instead of running it a second time in Group A's generic changed-spec runner");
    assert.match(output, /reference_required=false/);
    assert.match(output, /group_a_required=true/);
    assert.match(output, /group_b_required=true/);
  });
});

test("mixed runtime and Study Sessions spec edits delegate the changed spec to its dedicated job", () => {
  withFixture((root, base) => {
    commitChange(root, "extension/blb-draggable-button.js", "// changed drag behavior\\n");
    commitChange(root, "tests/browser/study-session-popup-ui-regression.spec.js", "// adjusted Study export coverage\\n");
    const output = select(root, base);
    assert.match(output, /full_browser_suite=false/);
    assert.ok(output.includes("changed_browser_specs=tests/browser/study-session-popup-ui-regression.spec.js"));
    assert.match(output, /study_sessions_required=true/);
    assert.match(output, /group_a_required=true/);
  });
  const workflow = readFileSync(new URL("../../.github/workflows/browser-e2e-groups.yml", import.meta.url), "utf8");
  assert.ok(workflow.includes("Run selected Study Sessions regressions in one Playwright process"));
  assert.ok(workflow.includes("inputs.study_sessions_required == 'true'"));
});

test("BLB auto-hyperlinker source selects its rich-clipboard browser spec", () => {
  withFixture((root, base) => {
    commitChange(root, "extension/blb-auto-hyperlinker.js", "// changed clipboard handler\n");
    const output = select(root, base);
    assert.match(output, /full_browser_suite=false/);
    assert.match(output, /changed_specs=tests\/browser\/blb-auto-hyperlinker\.spec\.js/);
    assert.match(output, /group_a_required=true/);
    assert.match(output, /group_b_required=false/);
    assert.match(output, /reference_required=false/);
  });
});

test("draggable-button source selects the focused spec that exercises drag, restore, clamp, and reset", () => {
  withFixture((root, base) => {
    commitChange(root, "extension/blb-draggable-button.js", "// changed drag behavior\n");
    const output = select(root, base);
    assert.match(output, /full_browser_suite=false/);
    assert.match(output, /changed_specs=tests\/browser\/blb-draggable-button\.spec\.js/);
    assert.match(output, /group_a_required=true/);
    assert.match(output, /group_b_required=false/);
  });
});

test("References-only changes do not schedule Study Sessions browser regressions", () => {
  withFixture((root, base) => {
    commitChange(root, "extension/redirect-bibleref-ranges.js", "// changed Bible reference redirect behavior\\n");
    const output = select(root, base);
    assert.match(output, /full_browser_suite=false/);
    assert.match(output, /group_a_required=true/);
    assert.match(output, /study_sessions_required=false/);
    assert.match(output, /reference_required=true/);
  });
});

test("MultiVerse copy changes select clipboard coverage without unrelated tab-reuse tests", () => {
  withFixture((root, base) => {
    commitChange(root, "extension/multiverse-copy.js", "// changed MultiVerse clipboard behavior\n");
    const output = select(root, base);
    assert.match(output, /full_browser_suite=false/);
    assert.match(output, /changed_specs=.*tests\/browser\/e2e-core-user-actions\.spec\.js/);
    assert.doesNotMatch(output, /multiverse-tab-reuse\.spec\.js/);
    assert.match(output, /group_a_required=true/);
    assert.match(output, /group_b_required=false/);
  });
});

test("parse-popup changes select popup-link coverage without unrelated tab-reuse tests", () => {
  withFixture((root, base) => {
    commitChange(root, "extension/blb-parse-popup.js", "// changed parse popup behavior\n");
    const output = select(root, base);
    assert.match(output, /full_browser_suite=false/);
    assert.match(output, /changed_specs=.*tests\/browser\/e2e-core-user-actions\.spec\.js/);
    assert.match(output, /changed_specs=.*tests\/browser\/blb-parse-popup\.spec\.js/);
    assert.doesNotMatch(output, /multiverse-tab-reuse\.spec\.js/);
    assert.match(output, /group_a_required=true/);
    assert.match(output, /group_b_required=false/);
  });
});

test("Study reference capture source selects its focused browser behavior spec", () => {
  withFixture((root, base) => {
    commitChange(root, "extension/study-reference-capture.js", "// changed Study reference capture\n");
    const output = select(root, base);
    assert.match(output, /full_browser_suite=false/);
    assert.match(output, /changed_specs=.*tests\/browser\/study-reference-capture\.spec\.js/);
    assert.match(output, /group_a_required=true/);
    assert.match(output, /study_sessions_required=true/);
    assert.match(output, /group_b_required=false/);
    assert.match(output, /reference_required=false/);
  });
});

test("passive new-tab target changes select direct target behavior coverage only", () => {
  withFixture((root, base) => {
    commitChange(root, "extension/blb-passive-new-tab-targets.js", "// changed passive new-tab target behavior\n");
    const output = select(root, base);
    assert.match(output, /full_browser_suite=false/);
    assert.match(output, /changed_specs=tests\/browser\/blb-passive-new-tab-targets\.spec\.js/);
    assert.doesNotMatch(output, /e2e-core-user-actions\.spec\.js/);
    assert.match(output, /group_a_required=true/);
    assert.match(output, /group_b_required=false/);
    assert.match(output, /reference_required=false/);
  });
});

test("MultiVerse tool-view changes select direct click-routing coverage only", () => {
  withFixture((root, base) => {
    commitChange(root, "extension/multiverse-tool-view.js", "// changed MultiVerse tool-view routing\n");
    const output = select(root, base);
    assert.match(output, /full_browser_suite=false/);
    assert.match(output, /changed_specs=tests\/browser\/multiverse-tool-view\.spec\.js/);
    assert.doesNotMatch(output, /e2e-core-user-actions\.spec\.js/);
    assert.doesNotMatch(output, /multiverse-tab-reuse\.spec\.js/);
    assert.match(output, /group_a_required=true/);
    assert.match(output, /group_b_required=false/);
    assert.match(output, /reference_required=false/);
  });
});

test("MultiVerse handoff selects direct visibility coverage without unrelated suites", () => {
  withFixture((root, base) => {
    commitChange(root, "extension/multiverse-handoff.js", "// changed MultiVerse handoff\n");
    const output = select(root, base);
    assert.match(output, /full_browser_suite=false/);
    assert.match(output, /changed_specs=tests\/browser\/multiverse-handoff\.spec\.js/);
    assert.doesNotMatch(output, /e2e-core-user-actions\.spec\.js/);
    assert.doesNotMatch(output, /multiverse-tab-reuse\.spec\.js/);
    assert.doesNotMatch(output, /feature-lifecycle-regressions\.spec\.js/);
    assert.match(output, /group_a_required=true/);
    assert.match(output, /group_b_required=false/);
    assert.match(output, /reference_required=false/);
  });
});

test("verse-link navigation selects direct link-target and click-routing behavior", () => {
  withFixture((root, base) => {
    commitChange(root, "extension/blb-verse-link-navigation.js", "// changed verse-link navigation\n");
    const output = select(root, base);
    assert.match(output, /full_browser_suite=false/);
    assert.match(output, /changed_specs=tests\/browser\/blb-verse-link-navigation\.spec\.js/);
    assert.doesNotMatch(output, /e2e-core-user-actions\.spec\.js/);
    assert.doesNotMatch(output, /feature-lifecycle-regressions\.spec\.js/);
    assert.match(output, /group_a_required=true/);
    assert.match(output, /group_b_required=false/);
    assert.match(output, /reference_required=false/);
  });
});

test("Study session export source selects its focused PDF download browser spec", () => {
  withFixture((root, base) => {
    commitChange(root, "extension/study-session-export.js", "// changed Study PDF export\n");
    commitChange(root, "tests/browser/study-session-popup-ui-regression.spec.js", "// updated Study export assertions\n");
    const output = select(root, base);
    assert.match(output, /full_browser_suite=false/);
    assert.match(output, /changed_specs=tests\/browser\/study-session-popup-ui-regression\.spec\.js/);
    assert.match(output, /changed_browser_specs=tests\/browser\/study-session-popup-ui-regression\.spec\.js/);
    assert.match(output, /group_a_required=false/);
    assert.match(output, /study_sessions_required=true/);
    assert.match(output, /group_b_required=false/);
    assert.match(output, /reference_required=false/);
  });
});

test("Webster collector source selects executable focused coverage in Group A", () => {
  withFixture((root, base) => {
    commitChange(root, "extension/webster-collector.js", "// changed Webster collector\n");
    const output = select(root, base);
    assert.match(output, /full_browser_suite=false/);
    assert.match(output, /changed_specs=.*tests\/browser\/webster-collector-behavior\.spec\.js/);
    assert.match(output, /group_a_required=true/);
    assert.match(output, /group_b_required=false/);
    assert.match(output, /reference_required=false/);
  });
});

test("KJV case-sensitive word-set source selects executable focused coverage in Group A", () => {
  withFixture((root, base) => {
    commitChange(root, "extension/kjv-case-sensitive-words.js", "// changed word set\n");
    const output = select(root, base);
    assert.match(output, /full_browser_suite=false/);
    assert.match(output, /changed_specs=tests\/browser\/case-sensitive-routing-behavior\.spec\.js/);
    assert.match(output, /group_a_required=true/);
    assert.match(output, /group_b_required=false/);
    assert.match(output, /reference_required=false/);
  });
});



test("source-page collector selects direct reference collection behavior coverage", () => {
  withFixture((root, base) => {
    commitChange(root, "extension/source-page-collector.js", "// changed collector\n");
    const output = select(root, base);
    assert.match(output, /full_browser_suite=false/);
    assert.match(output, /changed_specs=.*tests\/browser\/source-page-collector-behavior\.spec\.js/);
    assert.match(output, /changed_specs=.*tests\/browser\/source-page-button-redirect-separation\.spec\.js/);
    assert.doesNotMatch(output, /changed_specs=.*tests\/browser\/extension\.spec\.js/);
    assert.match(output, /group_a_required=true/);
    assert.match(output, /group_b_required=false/);
    assert.match(output, /reference_required=true/);
  });
});

test("Criteria Search navigation selects direct popup navigation behavior only", () => {
  withFixture((root, base) => {
    commitChange(root, "extension/criteria-search-navigation.js", "// changed navigation\n");
    const output = select(root, base);
    assert.match(output, /full_browser_suite=false/);
    assert.match(output, /changed_specs=tests\/browser\/criteria-search-navigation\.spec\.js/);
    assert.doesNotMatch(output, /e2e-core-user-actions\.spec\.js/);
    assert.match(output, /group_a_required=true/);
    assert.match(output, /group_b_required=false/);
    assert.match(output, /reference_required=false/);
  });
});

test("test-only browser edits reuse the required reference workflow classifier", () => {
  const workflow = readFileSync(
    new URL("../../.github/workflows/browser-e2e-reference.yml", import.meta.url),
    "utf8"
  );
  assert.match(workflow, /focused_specs: \$\{\{ steps\.focused\.outputs\.focused_specs \}\}/);
  assert.match(workflow, /tests\/browser\/\*\.spec\.js\)/);
  assert.match(workflow, /id: focused[\s\S]*?FOCUSED_SPECS=/);
  assert.match(workflow, /github\.event_name == 'pull_request'[\s\S]*?needs\.change-detection\.outputs\.runtime_changed == 'false'/);
  assert.match(workflow, /needs\.change-detection\.outputs\.focused_specs != ''/);
  assert.match(workflow, /--list.*"\$\{specs\[@\]\}"/);
  assert.match(workflow, /Playwright discovered no tests in the selected focused behavior specs/);
  assert.match(workflow, /npx playwright test --config=playwright\.config\.js "\$\{specs\[@\]\}"/);
});

test("test-only residual-quality audit edits select their dedicated reference matrix", () => {
  withFixture((root, base) => {
    commitChange(root, "tests/browser/multiverse-disjoint-chapter-post.spec.js", "test('updated residual audit');\\n");
    const output = select(root, base);
    assert.ok(output.includes("changed_specs=tests/browser/multiverse-disjoint-chapter-post.spec.js"));
    assert.match(output, /reference_required=true/);
    const selectedMatrix = selectReferenceMatrix(JSON.parse(referenceMatrixSource), {
      changedSpecs: "tests/browser/multiverse-disjoint-chapter-post.spec.js"
    });
    assert.deepEqual(selectedMatrix.map(entry => entry.group), ["multiverse-disjoint-chapter-post"]);
  });
});

test("MultiVerse tab-reuse regressions share the Group A runner with conservative full-suite coverage", () => {
  const workflow = readFileSync(
    new URL("../../.github/workflows/browser-e2e-groups.yml", import.meta.url),
    "utf8"
  );
  assert.match(workflow, /Run MultiVerse tab reuse and 22-batch persistence regressions/);
  assert.match(workflow, /inputs\.full_browser_suite == 'true'[\s\S]*?contains\(inputs\.changed_specs, 'tests\/browser\/multiverse-tab-reuse\.spec\.js'\)/);
  assert.match(workflow, /!contains\(inputs\.changed_browser_specs, 'tests\/browser\/multiverse-tab-reuse\.spec\.js'\)/);
  assert.match(workflow, /npx playwright test tests\/browser\/multiverse-tab-reuse\.spec\.js --workers=1/);
});

test("required browser-e2e gate executes selected dedicated specs without duplicate Group A/B runs", () => {
  const referenceWorkflow = readFileSync(
    new URL("../../.github/workflows/browser-e2e-reference.yml", import.meta.url),
    "utf8"
  );
  const referenceMatrix = JSON.parse(readFileSync(
    new URL("../../scripts/reference-e2e-matrix.json", import.meta.url),
    "utf8"
  ));
  const groupA = readFileSync(
    new URL("../../.github/workflows/browser-e2e-groups.yml", import.meta.url),
    "utf8"
  );
  const groupB = groupA;
  for (const spec of [
    "redirect-hostnames",
    "redirect-hostnames",
    "blb-non-kjv-redirect",
    "multiverse-clipboard-reference-pattern",
    "facebook-selection-parser",
    "substack-selection-parser",
    "omnibox-command-routing",
    "pdf-selection-regressions",
    "shared-regex-patterns",
    "rediscover-sagacity-button",
    "research-dom-smoke"
  ]) {
    const file = "tests/browser/" + spec + ".spec.js";
    assert.ok(referenceMatrix.some(entry => entry.file === file || entry.files?.includes(file)),
      "reference matrix should include " + spec);
    assert.ok(referenceDelegatedSpecs.has(file),
      "delegated ownership must be explicit in the registry: " + spec);
  }
  assert.ok(referenceWorkflow.includes("select-reference-matrix.mjs"));
  for (const spec of togglePermissionSpecs) {
    assert.ok(groupA.includes(spec), "Group A owns toggle/permission coverage: " + spec);
    assert.ok(!referenceMatrix.some(entry => (entry.files || (entry.file ? [entry.file] : [])).includes(spec)),
      "toggle/permission spec must not be duplicated in References: " + spec);
  }

  assert.match(groupA, /GROUP_A_CHANGED_BROWSER_SPECS:/);
  assert.doesNotMatch(groupA, /case "\$spec" in/);
  assert.match(groupA, /browser_e2e_required:/);
  assert.ok(groupA.includes("BROWSER_E2E_REQUIRED: ${{ inputs.browser_e2e_required }}"));
  assert.ok(groupA.includes('"$BROWSER_E2E_REQUIRED" == "true"'));
  assert.ok(referenceWorkflow.includes("browser_e2e_required: ${{ needs.change-detection.outputs.browser_e2e_required }}"));
  assert.match(referenceWorkflow, /--list --reporter=list "\$\{runnable_specs\[@\]\}"/);
  assert.match(referenceWorkflow, /Playwright discovered no tests in the reference matrix group/);
  assert.match(referenceWorkflow, /npx playwright test --config=playwright\.config\.js "\$\{runnable_specs\[@\]\}"/);
  assert.match(groupA, /npx playwright test "\$\{specs\[@\]\}" --workers=1/);
  assert.match(groupA, /npx playwright test "\$\{specs\[@\]\}"/);
});

test("core user-action E2E stays scoped to core-mapped or full-suite changes", () => {
  const workflow = readFileSync(
    new URL("../../.github/workflows/browser-e2e-groups.yml", import.meta.url),
    "utf8"
  );
  assert.ok(workflow.includes("Run complete core user-action regressions"));
  assert.ok(workflow.includes("inputs.full_browser_suite == 'true'"));
  assert.ok(!workflow.includes("reference-plus-prose attempt 1/3"));

  withFixture((root, base) => {
    commitChange(root, "extension/blb-draggable-button.js", "// unrelated feature change\\n");
    const output = select(root, base);
    assert.ok(output.includes("full_browser_suite=false"));
    assert.ok(output.includes("tests/browser/blb-draggable-button.spec.js"));
    assert.ok(!output.includes("e2e-core-user-actions.spec.js"));
  });
  withFixture((root, base) => {
    commitChange(root, "extension/multiverse-copy.js", "// core user-action dependency change\\n");
    const output = select(root, base);
    assert.ok(output.includes("full_browser_suite=false"));
    assert.ok(output.includes("e2e-core-user-actions.spec.js"));
  });
});

test("extension reference-coverage matrix skips unrelated mapped features", () => {
  const entries = JSON.parse(readFileSync(
    new URL("../../scripts/reference-e2e-matrix.json", import.meta.url),
    "utf8"
  ));
  const unrelated = selectReferenceMatrix(entries, {
    full: false,
    changedSpecs: "tests/browser/blb-draggable-button.spec.js"
  });
  assert.ok(!unrelated.some(entry => entry.group === "extension-spec-reference-coverage"));

  const extensionSpec = selectReferenceMatrix(entries, {
    full: false,
    changedSpecs: "tests/browser/extension-reference-actions.spec.js"
  });
  assert.ok(extensionSpec.some(entry => entry.group === "extension-spec-reference-coverage"));

  const full = selectReferenceMatrix(entries, { full: true });
  assert.ok(full.some(entry => entry.group === "extension-spec-reference-coverage"));
  const recentlyMissedSpecs = [
    "tests/browser/kjv-corpus-lazy-loading.spec.js",
    "tests/browser/known-host-extension.spec.js",
    "tests/browser/multiverse-contiguous-range-routing.spec.js",
    "tests/browser/multiverse-disjoint-chapter-post.spec.js",
    "tests/browser/pr-422-feature-regressions.spec.js",
    "tests/browser/right-panel-default-expanded.spec.js",
    "tests/browser/site-registration-opt-out-race.spec.js"
  ];
  for (const spec of recentlyMissedSpecs) {
    assert.ok(entries.some(entry => entry.file === spec || entry.files?.includes(spec)),
      spec + " must have a dedicated reference-matrix entry");
    assert.ok(selectReferenceMatrix(entries, { changedSpecs: spec }).some(entry =>
      entry.file === spec || entry.files?.includes(spec)),
    spec + " must be selected when its feature changes");
    assert.ok(full.some(entry => entry.file === spec || entry.files?.includes(spec)),
      spec + " must run during a full browser regression");
  }
});

test("optional E2E workflows route performance only for production changes", () => {
  const reference = readFileSync(
    new URL("../../.github/workflows/browser-e2e-reference.yml", import.meta.url), "utf8"
  );
  const performance = readFileSync(
    new URL("../../.github/workflows/browser-e2e-performance.yml", import.meta.url), "utf8"
  );
  assert.match(reference, /^\s*-\s*['"]scripts\/\*\*['"]/m);
  for (const script of [
    "classify-ci-changes.mjs",
    "select-reference-matrix.mjs",
    "test-ci-routing-selector.js",
    "verify-store-assets.py",
    "verify-store-branding.py",
    "verify-store-package.py",
    "verify-store-submission-assets.py"
  ]) {
    assert.ok(reference.includes("- '!scripts/" + script + "'"), "References workflow must exclude " + script);
  }
  assert.ok(reference.includes("- '.github/workflows/browser-e2e-reference.yml'"));
  assert.ok(reference.includes("- '.github/workflows/browser-e2e-groups.yml'"));
  assert.ok(!reference.includes("- '!scripts/select-browser-specs.mjs'"),
    "References workflow must run when browser selector changes");
  assert.ok(!reference.includes("- '!scripts/reference-e2e-matrix.json'"),
    "reference matrix edits must trigger the References workflow so full coverage can be verified");
  assert.doesNotMatch(performance, /^\s*-\s*['"]scripts\/\*\*['"]/m,
    "performance workflow must not run for broad tooling changes");
  assert.doesNotMatch(performance, /^\s*-\s*['"]tests\/\*\*['"]/m,
    "performance workflow must not run for test-only changes");
});
test("reusable feature groups consume the caller's single browser classification", () => {
  const workflow = readFileSync(new URL("../../.github/workflows/browser-e2e-groups.yml", import.meta.url), "utf8");
  const caller = readFileSync(new URL("../../.github/workflows/browser-e2e-reference.yml", import.meta.url), "utf8");
  assert.ok(workflow.includes("  workflow_call:"), "feature groups must be invoked as a reusable workflow");
  assert.ok(workflow.includes("Run context-menu visibility and replacement lifecycle regressions"), "mapped context-menu lifecycle spec must have an explicit Group A runner");
  assert.ok(workflow.includes("Run replacement-tab lifecycle race regressions"), "replacement-tab lifecycle race spec must have an explicit Group A runner");
  assert.ok(caller.includes("extension/**"), "References caller must retain the broad runtime fallback");
  assert.doesNotMatch(workflow, /^  change-detection:/m, "reusable workflow must not classify the same diff again");
  assert.doesNotMatch(workflow, /needs\.change-detection\.outputs\./, "jobs must consume workflow inputs");
  assert.doesNotMatch(workflow, /node scripts\/select-browser-specs\.mjs/, "selector must run only in the caller");
  for (const input of ["full_browser_suite", "changed_specs", "changed_browser_specs", "unmapped_specs", "group_a_required", "study_sessions_required", "group_b_required", "browser_e2e_required"]) {
    assert.match(workflow, new RegExp("^      " + input + ":\\n        required: true\\n        type: string$", "m"));
    assert.ok(caller.includes(input + ": ${{ needs.change-detection.outputs." + input + " }}"), "caller must pass " + input);
  }
  assert.match(workflow, /inputs\.study_sessions_required == 'true'/);
  assert.ok(workflow.includes("name: BROWSER E2E — STUDY SESSIONS"));
  assert.match(workflow, /inputs\.group_a_required == 'true'/);
  assert.match(workflow, /inputs\.group_b_required == 'true'/);
  assert.match(workflow, /tests\/browser\/scripttagger-global-injection\.spec\.js/);
  assert.ok(workflow.includes("feature-groups-summary:"), "reusable workflow needs an always-run aggregate");
  assert.ok(workflow.includes("- core-group-a") && workflow.includes("- core-study-sessions") && workflow.includes("- core-group-b"));
  assert.ok(workflow.includes('check_group "Study Sessions" "$STUDY_REQUIRED" "$STUDY_RESULT"'));
});
test("References caller triggers reusable Group A/B for shared fixtures without a broad tests trigger", () => {
  const workflow = readFileSync(new URL("../../.github/workflows/browser-e2e-reference.yml", import.meta.url), "utf8");
  const groups = readFileSync(new URL("../../.github/workflows/browser-e2e-groups.yml", import.meta.url), "utf8");
  assert.ok(workflow.includes("      - 'tests/**'"), "caller must notice shared browser fixtures and let classification decide coverage");
  assert.ok(workflow.includes("- '!tests/selector/**'"), "selector-only edits must remain excluded from browser E2E triggers");
  assert.ok(!groups.includes("      - 'tests/**'"), "reusable workflow must not define independent path triggers");
  assert.ok(groups.includes("  workflow_call:"), "Group A/B must be reusable");
});

test("browser-spec-only edit does not launch feature E2E", () => {
  withFixture((root, base) => {
    commitChange(root, "tests/browser/omnibox-boolean-operators.spec.js", "// test-only edit\n");
    const output = select(root, base);
    assert.match(output, /full_browser_suite=false/);
    assert.match(output, /changed_specs=\n/);
    assert.match(output, /changed_browser_specs=\n/);
    assert.match(output, /group_a_required=false/);
  });
});

test("isolated generic clause extraction selects only its References coverage, not Study Sessions", () => {
  withFixture((root, base) => {
    commitChange(root, "extension/background.js", "// generic clause integration\\n");
    commitChange(root, "extension/generic-clause-discovery.js", "// generic clause discovery\\n");
    commitChange(root, "tests/browser/generic-selection-extraction.spec.js", "// generic clause regression\\n");
    commitChange(root, "scripts/ci-routing-registry.mjs", registrySource + "\n// registry mapping change\n");
    commitChange(root, "scripts/test-suite-inventory.json", "{}\\n");
    const output = select(root, base);
    assert.match(output, /full_browser_suite=false/);
    assert.match(output, /reference_required=true/);
    assert.match(output, /study_sessions_required=false/);
    assert.match(output, /group_a_required=false/);
    assert.match(output, /group_b_required=false/);
    assert.ok(output.includes("changed_specs=tests/browser/generic-selection-extraction.spec.js"), "only the generic clause regression is selected");
    assert.doesNotMatch(output, /study-session-concurrency|study-backup-restore|study_sessions_required=true/);
  });
});

test("isolated Study service extraction selects only Study Sessions coverage", () => {
  withFixture((root, base) => {
    commitChange(root, "extension/background.js", "// Study service bootstrap extraction\\n");
    commitChange(root, "extension/study-session-service.js", "// extracted Study service\\n");
    commitChange(root, "tests/browser/study-session-concurrency.spec.js", "// service module contract\\n");
    commitChange(root, "scripts/test-suite-inventory.json", "{}\\n");
    commitChange(root, "scripts/test-module-loading-contracts.js", "// module loading contract\\n");
    commitChange(root, "scripts/test-cross-feature-contracts.js", "// cross-feature contract\\n");
    commitChange(root, "scripts/classify-ast-audit-scope.mjs", "// AST scope selector\\n");
    commitChange(root, "scripts/classify-ast-audit-scope.test.mjs", "// AST scope selector test\\n");
    const output = select(root, base);
    assert.match(output, /full_browser_suite=false/);
    assert.match(output, /study_sessions_required=true/);
    assert.match(output, /group_a_required=false/);
    assert.match(output, /group_b_required=false/);
    assert.match(output, /reference_required=false/);
    for (const spec of [
      "study-session-popup-ui-regression.spec.js",
      "study-auto-stop-ui-state-regression.spec.js",
      "study-session-concurrency.spec.js",
      "study-backup-restore.spec.js",
      "study-reference-capture.spec.js",
      "feature-lifecycle-regressions.spec.js"
    ]) {
      assert.ok(output.includes(spec), "Study extraction must select " + spec + "\\n" + output);
    }
    assert.ok(!output.includes("facebook-selection-parser.spec.js"),
      "Study extraction must not select unrelated shared-background regressions");
  });
});

test("shared background changes keep the site-registration race in its isolated spec", () => {
  withFixture((root, base) => {
    commitChange(root, "extension/background.js", "// shared background change\\n");
    commitChange(root, "tests/browser/site-registration-opt-out-race.spec.js", "// focused race regression\\n");
    const output = select(root, base);
    assert.ok(output.includes("full_browser_suite=true"));
    assert.ok(output.includes("changed_browser_specs=tests/browser/site-registration-opt-out-race.spec.js"));
    assert.ok(output.includes("tests/browser/optional-host-permission-lifecycle.spec.js"));
    assert.ok(!output.includes("changed_browser_specs=tests/browser/extension-reference-actions.spec.js"));
    assert.ok(output.includes("group_a_required=true"));
  });
});

test("deletion-only changes to a large browser spec do not rerun the removed spec", () => {
  withFixture((root, base) => {
    commitChange(root, "extension/background.js", "// shared background change\\n");
    commitChange(root, "tests/browser/extension-reference-actions.spec.js", "");
    const output = select(root, base);
    assert.ok(output.includes("full_browser_suite=true"));
    assert.ok(!output.includes("changed_browser_specs=tests/browser/extension-reference-actions.spec.js"));
    assert.ok(output.includes("changed_browser_specs=\n"));
  });
});

test("mixed runtime and browser-spec change selects the whole changed spec", () => {
  withFixture((root, base) => {
    commitChange(root, "extension/omnibox-search-helpers.js", "// changed\n");
    commitChange(root, "tests/browser/omnibox-boolean-operators.spec.js", "// changed with runtime\n");
    const output = select(root, base);
    assert.match(output, /changed_browser_specs=tests\/browser\/omnibox-boolean-operators\.spec\.js/);
    assert.match(output, /group_a_required=true/);
  });
});

test("performance benchmark specs stay in the dedicated interleaved runner", () => {
  withFixture((root, base) => {
    commitChange(root, "extension/background.js", "// shared runtime change\\n");
    commitChange(root, "tests/browser/performance.spec.js", "// benchmark regression change\\n");
    commitChange(root, "tests/browser/performance-batch.spec.js", "// batched benchmark regression change\\n");
    commitChange(root, "tests/browser/kjv-corpus-memory.spec.js", "// memory benchmark regression change\\n");
    const output = select(root, base);
    assert.match(output, /full_browser_suite=true/);
    assert.match(output, /changed_browser_specs=\n/);
    assert.match(output, /group_a_changed_browser_specs=\n/);
    assert.match(output, /group_a_required=true/);
  });
});

test("unknown runtime file conservatively selects broad browser coverage", () => {
  withFixture((root, base) => {
    commitChange(root, "extension/new-runtime-module.js", "// unknown runtime module\n");
    const output = select(root, base);
    assert.match(output, /full_browser_suite=true/);
    assert.match(output, /group_a_required=true/);
    assert.match(output, /group_b_required=true/);
    assert.match(output, /reference_required=true/);
    assert.match(output, /study_sessions_required=true/);
  });
});

test("browser fixture changes select broad coverage", () => {
  withFixture((root, base) => {
    commitChange(root, "tests/browser/fixtures.js", "// fixture changed\n");
    const output = select(root, base);
    assert.match(output, /full_browser_suite=true/);
    assert.match(output, /group_a_required=true/);
    assert.match(output, /group_b_required=true/);
    assert.match(output, /reference_required=true/);
  });
});

test("CI selector and selector-test changes do not force browser E2E", () => {
  withFixture((root, base) => {
    commitChange(root, "scripts/select-browser-specs.mjs", selectorSource + "\n// CI-only edit\n");
    commitChange(root, "scripts/test-ci-routing-selector.js", "// CI routing test edit\n");
    commitChange(root, "tests/selector/another-selector-test.test.mjs", "// selector-only edit\n");
    const output = select(root, base);
    assert.match(output, /full_browser_suite=false/);
    assert.match(output, /group_a_required=false/);
    assert.match(output, /group_b_required=false/);
    assert.match(output, /reference_required=false/);
  });
});

test("non-version package.json edits classify as runtime without crashing", () => {
  withFixture((root, base) => {
    commitChange(root, "package.json", JSON.stringify({
      name: "fixture",
      version: "1.0.0",
      scripts: { test: "after" }
    }) + "\n");
    const output = execFileSync("node", ["scripts/classify-ci-changes.mjs", base], {
      cwd: root,
      encoding: "utf8"
    });
    assert.match(output, /runtime_changed=true/);
    assert.match(output, /runtime_or_unknown_paths:/);
    assert.match(output, /package\.json/);
  });
});

test("stale omnibox module paths remain unknown runtime changes", () => {
  for (const path of [
    "extension/omnibox-boolean-operators.js",
    "extension/omnibox-search-normalization.js"
  ]) {
    withFixture((root, base) => {
      commitChange(root, path, "// newly added path with no current feature mapping\\n");
      const output = select(root, base);
      assert.match(output, /full_browser_suite=true/);
      assert.match(output, /group_a_required=true/);
      assert.match(output, /group_b_required=true/);
      assert.match(output, /reference_required=true/);
    });
  }
});


function classify(root, base) {
  return execFileSync("node", ["scripts/classify-ci-changes.mjs", base], {
    cwd: root,
    encoding: "utf8"
  });
}

test("documentation-only changes can skip package validation", () => {
  withFixture((root, base) => {
    commitChange(root, "docs/ci-policy.md", "Documentation only.\n");
    const output = classify(root, base);
    assert.match(output, /runtime_changed=false/);
    assert.match(output, /package_validation_required=false/);
  });
});

test("browser-spec-only changes can skip package validation", () => {
  withFixture((root, base) => {
    commitChange(root, "tests/browser/omnibox-boolean-operators.spec.js", "// spec-only change\n");
    const output = classify(root, base);
    assert.match(output, /runtime_changed=false/);
    assert.match(output, /package_validation_required=false/);
  });
});

test("dedicated store-only verifiers and tests skip HARD-GATE runtime/package suites", () => {
  for (const path of [
    "scripts/verify-store-assets.py",
    "scripts/verify-store-branding.py",
    "scripts/verify-store-package.py",
    "scripts/verify-store-submission-assets.py",
    "tests/test_verify_store_package.py",
    "tests/test_verify_store_submission_assets.py"
  ]) {
    withFixture((root, base) => {
      commitChange(root, path, "# dedicated store verification change\\n");
      const output = classify(root, base);
      assert.match(output, /runtime_changed=false/, path + " must not trigger browser regression matrices");
      assert.match(output, /package_validation_required=false/, path + " is validated by its dedicated workflow");
    });
  }
});

test("shared runtime changes retain broad HARD-GATE coverage", () => {
  for (const path of [
    "extension/background.js",
    "extension/pdf-background-helpers.js",
    "extension/content.js",
    "extension/reference-core.js"
  ]) {
    withFixture((root, base) => {
      commitChange(root, path, "// shared runtime change\\n");
      const output = classify(root, base);
      assert.match(output, /runtime_changed=true/, path + " must trigger behavioral regression coverage");
      assert.match(output, /package_validation_required=true/, path + " must retain package validation");
    });
  }
});

test("workflow-only changes skip package regressions and are validated by workflow contracts", () => {
  withFixture((root, base) => {
    commitChange(root, ".github/workflows/browser-tests.yml", "name: changed workflow\n");
    const output = classify(root, base);
    assert.match(output, /runtime_changed=false/);
    assert.match(output, /package_validation_required=false/);
    assert.match(output, /package_regression_required=false/);
  });
});

test("workflow-only edits skip browser E2E while reference-matrix data edits retain full coverage", () => {
  for (const path of [
    ".github/workflows/browser-e2e-groups.yml",
    ".github/workflows/browser-e2e-reference.yml"
  ]) {
    withFixture((root, base) => {
      commitChange(root, path, "name: edited browser workflow\n");
      const output = select(root, base);
      assert.match(output, /full_browser_suite=false/, path);
      assert.match(output, /group_a_required=false/, path);
      assert.match(output, /group_b_required=false/, path);
      assert.match(output, /reference_required=false/, path);
      assert.match(output, /study_sessions_required=false/, path);
    });
  }

  withFixture((root, base) => {
    commitChange(root, "scripts/reference-e2e-matrix.json", '{"group":"test"}\n');
    const output = select(root, base);
    assert.match(output, /full_browser_suite=true/, "reference-matrix data");
    assert.match(output, /group_a_required=true/, "reference-matrix data");
    assert.match(output, /group_b_required=true/, "reference-matrix data");
    assert.match(output, /reference_required=true/, "reference-matrix data");
    assert.match(output, /study_sessions_required=true/, "reference-matrix data");
  });
});

test("selector policy tests always require package validation", () => {
  withFixture((root, base) => {
    commitChange(root, "tests/selector/new-policy.test.mjs", "// selector policy test\n");
    const output = classify(root, base);
    assert.match(output, /runtime_changed=false/);
    assert.match(output, /package_validation_required=true/);
  });
});

test("unknown runtime changes require package validation and behavioral coverage", () => {
  withFixture((root, base) => {
    commitChange(root, "extension/new-runtime-module.js", "// runtime change\n");
    const output = classify(root, base);
    assert.match(output, /runtime_changed=true/);
    assert.match(output, /package_validation_required=true/);
  });
});

test("same-condition extension reference regressions share one Playwright invocation without losing grep coverage", () => {
  const referenceWorkflow = readFileSync(
    new URL("../../.github/workflows/browser-e2e-reference.yml", import.meta.url),
    "utf8"
  );
  const groupsWorkflow = readFileSync(
    new URL("../../.github/workflows/browser-e2e-groups.yml", import.meta.url),
    "utf8"
  );

  assert.match(referenceWorkflow, /Run both verse-context regressions in one Playwright invocation/);
  assert.ok(referenceWorkflow.includes("Generic article verse cues follow the latest explicit chapter context|Article verse cues resolve context outside Facebook"));
  assert.doesNotMatch(referenceWorkflow, /Run generic verse-context regression first|Run real Supply of Grace cross-site regression/);

  assert.match(groupsWorkflow, /Run extension source-page and reference-context regressions/);
  assert.ok(groupsWorkflow.includes("source-page collector initializes on|Facebook nested dir-auto reference resolves from book, chapter, and verse-range gestures|Supply of Grace Substack Ephesians chapter context does not fall back to Ephesians 1:1"));
  assert.doesNotMatch(groupsWorkflow, /Run source-page collector initialization regressions|Run Facebook and Supply of Grace reference-context regressions|Run Facebook nested reference token regression|Run Supply of Grace Ephesians chapter-context regression/);
});


test("popup Chrome-Brave diagnostic harness does not trigger unrelated browser regressions", () => {
  withFixture((root, base) => {
    commitChange(root, "scripts/test-popup-cross-browser-rendering.js", "// diagnostic-only browser harness\\n");
    const output = select(root, base);
    assert.match(output, /full_browser_suite=false/);
    assert.match(output, /changed_specs=\n/);
    assert.match(output, /group_a_required=false/);
    assert.match(output, /group_b_required=false/);
    assert.match(output, /reference_required=false/);
    const classification = execFileSync("node", ["scripts/classify-ci-changes.mjs", base], { cwd: root, encoding: "utf8" });
    assert.match(classification, /runtime_changed=false/);
    assert.match(classification, /package_validation_required=true/);
  });
});


test("source-page registry changes select only the registry-driven site and click-guard regressions", () => {
  withFixture((root, base) => {
    commitChange(root, "extension/source-page-collector-sites.js", "// source-page registry changed\\n");
    const output = select(root, base);
    assert.match(output, /full_browser_suite=false/);
    assert.ok(output.includes("tests/browser/source-page-collector-behavior.spec.js"));
    assert.ok(output.includes("tests/browser/source-page-button-redirect-separation.spec.js"));
    assert.ok(output.includes("tests/browser/redirect-hostnames.spec.js"));
    assert.match(output, /group_a_required=true/);
    assert.match(output, /group_b_required=true/);
    assert.match(output, /reference_required=true/);
    assert.match(output, /study_sessions_required=false/);
  });
});


test("feature-only ownership selects only its execution gate", () => {
  withFixture((root, base) => {
    commitChange(root, "extension/blb-auto-hyperlinker.js", "// rich clipboard behavior changed\\n");
    const output = select(root, base);
    assert.match(output, /full_browser_suite=false/);
    assert.match(output, /group_a_required=true/);
    assert.match(output, /group_b_required=false/);
    assert.match(output, /reference_required=false/);
    assert.match(output, /study_sessions_required=false/);
  });
  withFixture((root, base) => {
    commitChange(root, "extension/redirect-scripttagger.js", "// ScriptTagger injection changed\\n");
    const output = select(root, base);
    assert.match(output, /full_browser_suite=false/);
    assert.match(output, /group_a_required=true/);
    assert.match(output, /group_b_required=true/);
    assert.match(output, /reference_required=false/);
    assert.match(output, /study_sessions_required=false/);
  });
  withFixture((root, base) => {
    commitChange(root, "extension/study-session-export.js", "// Study export changed\\n");
    const output = select(root, base);
    assert.match(output, /full_browser_suite=false/);
    assert.match(output, /group_a_required=false/);
    assert.match(output, /group_b_required=false/);
    assert.match(output, /reference_required=false/);
    assert.match(output, /study_sessions_required=true/);
  });
});

test("reference-delegated redirect regressions retain every explicitly required gate", () => {
  withFixture((root, base) => {
    commitChange(root, "extension/redirect-bibleref-ranges.js", "// redirect parser feature changed\\n");
    const output = select(root, base);
    assert.match(output, /full_browser_suite=false/);
    assert.match(output, /group_a_required=true/);
    assert.match(output, /group_b_required=true/);
    assert.match(output, /reference_required=true/);
    assert.ok(output.includes("group_a_changed_browser_specs=" + "\n"));
  });
});

test("changed browser specs delegated to References are removed from Group A execution list", () => {
  withFixture((root, base) => {
    commitChange(root, "extension/redirect-bibleref-ranges.js", "// redirect parser feature changed\\n");
    commitChange(root, "tests/browser/redirect-hostnames.spec.js", "// changed reference matrix regression\\n");
    const output = select(root, base);
    assert.match(output, /reference_required=true/);
    assert.ok(output.includes("changed_browser_specs=tests/browser/redirect-hostnames.spec.js"));
    assert.ok(output.includes("group_a_changed_browser_specs=" + "\n"));
    assert.match(output, /group_a_required=true/);
  });
});

test("every protected shared-core path retains full browser coverage and all applicable gates", () => {
  const sharedCorePaths = [
    "extension/background.js",
    "extension/content.js",
    "extension/reference-core.js",
    "extension/regex-patterns.js",
    "extension/books.js",
    "extension/book-aliases.js",
    "extension/kjv-corpus-original-case.js",
    "extension/manifest.json",
    "extension/multiverse-default-tool-view-entry.js",
    "extension/case-sensitive-search-core.js",
    "extension/case-sensitive-routing.js",
    "tests/browser/fixtures.js"
  ];
  const corpusPaths = readdirSync(new URL("../../extension", import.meta.url))
    .filter(file => /^kjv-corpus-.*\.js$/.test(file))
    .map(file => "extension/" + file);
  const featureOwnedPaths = new Set(featureSpecs.flatMap(group => group.paths));
  const explicitlySharedCorePaths = new Set([...sharedCorePaths, ...corpusPaths]);
  const extensionRuntimePaths = readdirSync(new URL("../../extension", import.meta.url))
    .filter(file => /\.(?:js|html|json)$/.test(file))
    .map(file => "extension/" + file);
  const unclassifiedRuntimePaths = extensionRuntimePaths.filter(path =>
    !featureOwnedPaths.has(path) && !explicitlySharedCorePaths.has(path)
  );
  assert.deepEqual(unclassifiedRuntimePaths, [],
    "every extension runtime file must be feature-mapped or explicitly covered by shared-core fallback");
  for (const path of new Set([...sharedCorePaths, ...corpusPaths])) {
    withFixture((root, base) => {
      commitChange(root, path, "// shared-core change\\n");
      const output = select(root, base);
      assert.match(output, /full_browser_suite=true/, path);
      assert.match(output, /group_a_required=true/, path);
      assert.match(output, /group_b_required=true/, path);
      assert.match(output, /reference_required=true/, path);
      assert.match(output, /study_sessions_required=true/, path);
    });
  }
});


test("reference-only feature ownership does not allocate Group A", () => {
  const referenceOnlyRegistry = registrySource.replace(
    `paths: ["extension/multiverse-handoff.js"],
    specs: ["tests/browser/multiverse-handoff.spec.js"]`,
    `paths: ["extension/new-reference-only.js"],
    specs: ["tests/browser/shared-regex-patterns.spec.js"]`
  );
  assert.notEqual(referenceOnlyRegistry, registrySource, "fixture must add an isolated reference-owned feature mapping");
  withFixture((root, base) => {
    commitChange(root, "extension/new-reference-only.js", "// isolated reference feature changed\\n");
    const output = select(root, base);
    assert.match(output, /full_browser_suite=false/);
    assert.match(output, /group_a_required=false/);
    assert.match(output, /group_b_required=false/);
    assert.match(output, /reference_required=true/);
  }, selectorSource, referenceOnlyRegistry);
});


test("User Guide changes select dedicated theme and Run-command browser coverage", () => {
  withFixture((root, base) => {
    commitChange(root, "extension/Tutorial.js", "// changed User Guide behavior\\n");
    const output = select(root, base);
    assert.match(output, /full_browser_suite=false/);
    assert.ok(output.includes("tests/browser/tutorial-page-behavior.spec.js"));
    assert.match(output, /group_a_required=true/);
    assert.match(output, /group_b_required=false/);
    assert.match(output, /reference_required=true/);
  });
});

test("split extension suites retain complete CI discovery and helper routing", () => {
  const referenceWorkflow = readFileSync(
    new URL("../../.github/workflows/browser-e2e-reference.yml", import.meta.url),
    "utf8"
  );
  const registry = readFileSync(
    new URL("../../scripts/ci-routing-registry.mjs", import.meta.url),
    "utf8"
  );
  assert.ok(registry.includes("tests/browser/extension-reference-actions.spec.js"));
  assert.ok(registry.includes("tests/browser/extension-lifecycle.spec.js"));
  assert.ok(referenceWorkflow.includes("tests/browser/extension-test-helpers.js)"));
  assert.ok(referenceWorkflow.includes("FOCUSED+=(tests/browser/extension-reference-actions.spec.js tests/browser/extension-lifecycle.spec.js)"));
  assert.ok(referenceWorkflow.includes("Verify split preserves every original test registration"));
  assert.ok(referenceWorkflow.includes("npx playwright test --config=playwright.config.js --list"));
});

test("selection text helper changes select both split extension suites", () => {
  withFixture((root, base) => {
    commitChange(root, "extension/selection-text-helpers.js", "// shared selection helper change\\n");
    const output = select(root, base);
    assert.ok(output.includes("full_browser_suite=false"));
    assert.ok(output.includes("tests/browser/extension-reference-actions.spec.js"));
    assert.ok(output.includes("tests/browser/extension-lifecycle.spec.js"));
    assert.ok(output.includes("reference_required=true"));
    assert.ok(output.includes("group_a_required=true"));
  });
});




test("four-worker lifecycle contention stress schedules four independent browser spec files", () => {
  const workflow = readFileSync(
    new URL("../../.github/workflows/browser-e2e-focused-regressions.yml", import.meta.url),
    "utf8"
  );
  const start = workflow.indexOf("Stress four independent lifecycle specs across all four Playwright workers");
  assert.notEqual(start, -1, "focused regression workflow must retain the four-worker contention scenario");
  const block = workflow.slice(start, workflow.indexOf("      - name:", start + 20));
  for (const spec of [
    "tests/browser/service-worker-lifecycle.spec.js",
    "tests/browser/source-page-button-redirect-separation.spec.js",
    "tests/browser/content-feature-refresh-races.spec.js",
    "tests/browser/extension-lifecycle.spec.js"
  ]) assert.ok(block.includes(spec), "concurrency stress must include " + spec);
  assert.match(block, /for round in 1 2/);
  assert.match(block, /round-\$round\.complete/);
  assert.match(block, /Reusing passed four-worker lifecycle contention round/);
  assert.match(block, /--workers=4 --max-failures=0 --reporter=line/);
});

test("performance batching retains interleaved paired samples with a fresh Chromium profile per sample", () => {
  const workflow = readFileSync(
    new URL("../../.github/workflows/browser-e2e-performance.yml", import.meta.url),
    "utf8"
  );
  const batch = readFileSync(
    new URL("../browser/performance-batch.spec.js", import.meta.url),
    "utf8"
  );
  assert.ok(workflow.includes("tests/browser/performance-batch.spec.js --workers=1"));
  assert.ok(workflow.includes("contains(github.event.pull_request.labels.*.name, 'ci-run-performance')"),
    "the ci-run-performance label must run the measured interleaved benchmark");
  assert.ok(workflow.includes("export BLB_PERF_SAMPLES=11"));
  assert.ok(workflow.includes('BLB_PERF_SAMPLE="$sample"'));
  assert.ok(workflow.includes("sample_exists"));
  assert.ok(workflow.includes("Reusing passed performance sample"));
  assert.ok(batch.includes("record.sample"));
  assert.ok(batch.includes("record.variant"));
  assert.ok(batch.includes("const samples = Number(process.env.BLB_PERF_SAMPLES || 11)"));
  assert.ok(batch.includes("const total = scenarios.length * samples * 2"));
  assert.ok(batch.includes("sample % 2 === 1 ? ['baseline', 'candidate'] : ['candidate', 'baseline']"));
  assert.ok(batch.includes("chromium.launchPersistentContext('',"));
  assert.ok(batch.includes("await context.close()"));
  assert.ok(batch.includes("BLB_PERF_BATCH_SAMPLE"));
  assert.ok(batch.includes("paragraph-classify', 'paragraph-two-tab', 'selection', 'fresh', 'reuse"));
});

test("full audit compares legacy per-test process isolation with four-worker scheduling", () => {
  const audit = readFileSync(
    new URL("../../.github/workflows/manual-full-test-audit.yml", import.meta.url),
    "utf8"
  );
  const runner = readFileSync(
    new URL("../../scripts/run-checkpointed-playwright-audit.mjs", import.meta.url),
    "utf8"
  );
  assert.ok(audit.includes('npx playwright test --test-list "$current_test" --max-failures=0'),
    "legacy compatibility cases must complete their one-test Playwright process");
  assert.ok(audit.includes('npx playwright test --test-list "$compatibility_list" --workers=4 --max-failures=0'),
    "the same compatibility cases must all complete together with four workers");
  assert.doesNotMatch(audit, /--max-failures=1/,
    "the full audit must never stop a test batch after its first failure");
  assert.ok(audit.includes('node scripts/run-checkpointed-playwright-audit.mjs "$RUNNER_TEMP/blb-playwright-test-list.txt" 1'),
    "the complete browser inventory must use the resumable shard runner after comparison");
  assert.ok(runner.includes("shardCount = 8") && runner.includes("workers = 4"),
    "the complete browser inventory must use eight four-worker shards");
  assert.ok(runner.includes("'--max-failures=0'"),
    "each browser shard must complete every selected test after failures");
  assert.doesNotMatch(runner, /--max-failures=1/,
    "the resumable browser runner must never stop a shard after its first failure");
  for (const title of [
    "a real MV3 service-worker termination is recovered by the Alt+B command message",
    "Suite master opt-out removes both registered worlds for guarded source hosts and re-enable restores them",
    "repeated global master toggles disable and restore exactly one double-click listener",
    "reinjecting the current content bundle replaces a stale Show on BLB control and restores messaging"
  ]) {
    assert.ok(audit.includes(title), "serial/parallel comparison must include " + title);
  }
});

test("full audit label suppresses the separate focused-regressions workflow to prevent duplicate test ownership", () => {
  const workflow = readFileSync(
    new URL("../../.github/workflows/browser-e2e-focused-regressions.yml", import.meta.url),
    "utf8"
  );
  const hardGate = readFileSync(
    new URL("../../.github/workflows/browser-tests.yml", import.meta.url),
    "utf8"
  );
  assert.ok(
    workflow.includes("contains(github.event.pull_request.labels.*.name, 'ci-run-focused-regressions') && !contains(github.event.pull_request.labels.*.name, 'ci-full-test-audit')"),
    "the full audit must own focused regression cases when both labels are present"
  );
  assert.ok(
    hardGate.includes("github.event_name != 'pull_request' || !contains(github.event.pull_request.labels.*.name, 'ci-full-test-audit')"),
    "the full audit must suppress the separate HARD-GATE regression workflow"
  );
  assert.ok(
    hardGate.includes("always() && !(github.event_name == 'pull_request' && contains(github.event.pull_request.labels.*.name, 'ci-full-test-audit'))"),
    "the HARD-GATE must not publish a duplicate regression-gate status while the full audit owns it"
  );
});

test("repository-wide full audit remains opt-in and does not run for ordinary PR synchronization", () => {
  const audit = readFileSync(
    new URL("../../.github/workflows/manual-full-test-audit.yml", import.meta.url),
    "utf8"
  );
  assert.ok(audit.includes("types: [labeled]"),
    "the full audit must start only on an explicit label event after prerequisite qualification");
  assert.ok(!audit.includes("types: [labeled, synchronize]"),
    "ordinary PR synchronization must not launch a full audit before prerequisites are requalified");
  assert.ok(
    audit.includes("github.event_name == 'workflow_dispatch'") &&
      audit.includes("contains(github.event.pull_request.labels.*.name, 'ci-full-test-audit')") &&
      audit.includes("inputs.browser_shard8_remainder_only != true"),
    "the repository-wide audit must execute only on a full manual dispatch or its explicit opt-in label"
  );
  assert.ok(
    audit.includes("github.event_name == 'workflow_dispatch' && inputs.browser_shard8_remainder_only == true"),
    "the shard-8 remainder dispatch must run separately without starting the repository-wide audit"
  );
});

test("full audit delegates performance and physical-input tests to workflows triggered by audit changes", () => {
  const audit = readFileSync(
    new URL("../../.github/workflows/manual-full-test-audit.yml", import.meta.url),
    "utf8"
  );
  const native = readFileSync(
    new URL("../../.github/workflows/browser-native-shortcut.yml", import.meta.url),
    "utf8"
  );
  const nativePdf = readFileSync(
    new URL("../../.github/workflows/browser-native-pdf-x11.yml", import.meta.url),
    "utf8"
  );
  const performance = readFileSync(
    new URL("../../.github/workflows/browser-e2e-performance.yml", import.meta.url),
    "utf8"
  );
  const reference = readFileSync(
    new URL("../../.github/workflows/browser-e2e-reference.yml", import.meta.url),
    "utf8"
  );

  const priorFailureSectionStart = audit.indexOf("Re-run prior full-audit failures independently");
  const priorFailureCommandStart = audit.indexOf("npx playwright test", priorFailureSectionStart);
  const priorFailureCommandEnd = audit.indexOf("--grep", priorFailureCommandStart);
  const priorFailureCommand = audit.slice(priorFailureCommandStart, priorFailureCommandEnd);
  assert.ok(
    priorFailureCommand.includes("tests/browser/extension-reference-actions.spec.js") &&
    priorFailureCommand.includes("tests/browser/service-worker-lifecycle.spec.js"),
    "both prior failures must run in one Playwright invocation"
  );
  assert.ok(
    audit.includes('--grep "Article verse cues resolve context outside Facebook|persistent registration failure keeps current and subsequent same-tab documents independently activatable"'),
    "the combined rerun must select exactly the two historical failures"
  );
  assert.ok(audit.includes("--workers=2 --max-failures=0 --reporter=line"),
    "the combined rerun must preserve isolated workers and complete both cases after a failure");
  assert.ok(
    audit.includes("rerun_status=0") &&
    audit.includes('if [[ "$rerun_status" -ne 0 || -z "$summary" || "$article_count" -ne 1 || "$lifecycle_count" -ne 1 ]]'),
    "the audit must fail unless both expected tests pass exactly once"
  );

  assert.ok(
    audit.includes('export BLB_PERF_OUTPUT="$BLB_CI_CHECKPOINT_DIR/blb-performance.jsonl"') &&
    audit.includes('echo "BLB_PERF_OUTPUT=$BLB_PERF_OUTPUT" >> "$GITHUB_ENV"') &&
    audit.includes('touch "$BLB_PERF_OUTPUT"') &&
    !audit.includes(': > "$BLB_PERF_OUTPUT"'),
    "full-audit corpus A/B samples must survive browser-shard retries without truncation"
  );
  const shardRestoreIndex = audit.indexOf("Restore dedicated browser-shard checkpoint");
  const prepareIndex = audit.indexOf("Prepare complete browser test list and concurrency compatibility");
  assert.ok(shardRestoreIndex > prepareIndex,
    "browser-shard cache restore must wait until the runner environment fingerprint is known");
  assert.ok(audit.includes("steps.browser_prepare.outputs.environment_fingerprint") &&
    audit.includes("node22-${{ steps.browser_prepare.outputs.environment_fingerprint }}-"),
    "browser-shard restore keys must be scoped to the exact runner/toolchain environment");
  const preflight = readFileSync(
    new URL("../../.github/workflows/ci-checkpoint-contract-validation.yml", import.meta.url),
    "utf8"
  );
  assert.ok(preflight.includes("'scripts/ci-checkpoint-fingerprints.*'"),
    "fingerprint implementation and tests must trigger the short checkpoint contract preflight");
  for (let shard = 1; shard <= 8; shard++) {
    const suffix = String(shard).padStart(2, "0");
    const command = 'run: node scripts/run-checkpointed-playwright-audit.mjs "$RUNNER_TEMP/blb-playwright-test-list.txt" ' + shard;
    assert.equal(audit.split(command).length - 1, 1,
      "browser shard " + shard + " must be invoked exactly once with its matching index");
    assert.ok(audit.includes("shard-" + suffix),
      "browser shard " + shard + " must have its own immutable checkpoint key");
  }
  assert.ok(audit.includes("path: ${{ runner.temp }}/blb-ci-checkpoints/browser-matrix/blb-performance.jsonl"),
    "the reusable performance checkpoint artifact must upload the JSONL file, not treat it as a directory");
  assert.ok(!audit.includes("blb-performance.jsonl/blb-performance.jsonl") &&
    !/blb-performance\.jsonl\/\s*\n/.test(audit),
    "corpus performance artifact paths must not append a directory suffix to the output file");

  assert.ok(audit.includes("name: Restore browser-matrix performance checkpoint"),
    "full-audit corpus A/B samples must be restored before browser shards");
  assert.ok(audit.includes("steps.browser_prepare.outputs.environment_fingerprint"),
    "corpus A/B checkpoints must match the exact runner and toolchain environment");
  assert.ok(audit.indexOf("Restore browser-matrix performance checkpoint") > audit.indexOf("Prepare complete browser test list"),
    "corpus A/B checkpoints must be restored after the runner environment is fingerprinted");
  assert.equal((audit.match(/name: Save browser-matrix performance checkpoint after shard/g) || []).length, 8,
    "full-audit corpus A/B samples must be checkpointed after every browser shard");
  const guardedShardCondition = "if: ${{ success() && !cancelled() && steps.browser_prepare.outcome == 'success' }}";
  assert.equal(audit.split(guardedShardCondition).length - 1, 9,
    "browser shard progression must stop after a failed durable checkpoint upload");
  const cancellationSafeSaveConditions = audit.split("\n").filter(line =>
    line.includes("if: ${{ always() && steps.browser_prepare.outcome == 'success' && steps.browser_shard_")
  );
  assert.equal(cancellationSafeSaveConditions.length, 16,
    "each completed or cancelled shard must have two checkpoint uploads");
  assert.equal(new Set(cancellationSafeSaveConditions).size, 8,
    "checkpoint uploads must be tied to their own shard and skip shards that never started");
  const manifestSaveBlocks = audit.split("- name: Save browser-shard checkpoint after shard ").slice(1)
    .map(block => block.split("\n      - name:")[0]);
  assert.equal(manifestSaveBlocks.length, 8, "every browser shard must have its own durable checkpoint save");
  assert.ok(manifestSaveBlocks.every(block => !block.includes("continue-on-error: true")),
    "durable browser-shard checkpoint uploads must not be silently ignored");
  assert.ok(manifestSaveBlocks.every(block => block.includes("steps.browser_prepare.outputs.environment_fingerprint")),
    "all eight saved shard checkpoints must use the environment-scoped cache key scheme");
  for (const title of [
    "a real MV3 service-worker termination is recovered by the physical Alt+B browser shortcut",
    "native Chromium _self prerender activation initializes the activated document without tab replacement",
    "native Chromium _blank prerender activation initializes the activated document without tab replacement",
    "native Chromium PDF viewer selection invokes the real extension context-menu item under X11",
    "native Chromium optional-host permission prompt accepts a real grant under X11",
    "Show on BLB performance benchmark"
  ]) {
    assert.ok(audit.includes(title), "full audit must explicitly identify delegated test: " + title);
  }
  assert.ok(!audit.includes("physical right-click BLB context-menu action"),
    "the headless full audit must retain the right-click lifecycle regression");
  assert.ok(audit.includes("Expected to delegate exactly 7 tests"), "full audit must fail if delegated test coverage changes unexpectedly");
  assert.ok(audit.includes("Interleaved baseline/candidate performance batch preserves isolated samples"),
    "the batched performance benchmark must remain delegated to its dedicated workflow");
  assert.ok(native.includes("tests/browser/service-worker-shortcut-headed.spec.js"),
    "the physical Alt+B test must have a dedicated native-browser owner");
  assert.ok(native.includes("tests/browser/native-prerender-activation.spec.js"),
    "both native prerender tests must execute in the Xvfb-backed browser workflow");
  assert.ok(native.includes("tests/browser/native-pdf-context-menu-x11.spec.js") &&
    native.includes("native Chromium optional-host permission prompt accepts a real grant under X11"),
    "the native shortcut workflow must retain the separate optional-host permission prompt regression");
  assert.ok(!native.includes("native Chromium PDF viewer selection invokes the real extension context-menu item under X11"),
    "the flaky native PDF viewer interaction must remain isolated from the shortcut workflow");
  assert.ok(nativePdf.includes("tests/browser/native-pdf-context-menu-x11.spec.js") &&
    nativePdf.includes("xvfb-run -a") &&
    nativePdf.includes("BLB_HEADFUL_EXTENSION_TESTS: '1'"),
    "native PDF context-menu interaction must execute in its dedicated Xvfb-backed browser workflow");
  assert.ok(native.includes(".github/workflows/manual-full-test-audit.yml"),
    "full-audit changes must trigger the native shortcut workflow");
  assert.ok(performance.includes("tests/browser/performance-batch.spec.js --workers=1"),
    "the batched benchmark must have a dedicated performance-workflow owner");
  const performancePathFilters = performance.split("    paths:\n")[1]?.split("\n  workflow_dispatch:")[0] || "";
  assert.ok(performancePathFilters.includes("'extension/**'") &&
    performancePathFilters.includes("'package.json'") &&
    performancePathFilters.includes("'package-lock.json'"),
    "measured performance must run for shipped extension or production dependency changes");
  assert.ok(!performancePathFilters.includes("'tests/**'") &&
    !performancePathFilters.includes("'scripts/**'") &&
    !performancePathFilters.includes(".github/workflows/") &&
    !performancePathFilters.includes(".github/actions/"),
    "test, CI, workflow, and developer-tooling changes alone must not trigger end-user performance runs");
  assert.ok(!performancePathFilters.includes(".github/workflows/manual-full-test-audit.yml"),
    "full-audit workflow changes alone must not trigger measured performance");
  const productionImpact = readFileSync(
    new URL("../../scripts/detect-end-user-production-changes.mjs", import.meta.url),
    "utf8"
  );
  assert.ok(audit.includes("Detect end-user production changes for performance qualification") &&
    audit.includes('node scripts/detect-end-user-production-changes.mjs "$base_ref"') &&
    productionImpact.includes("has_production_changes=${result.hasProductionChanges}") &&
    audit.includes("SKIPPED — no relevant production changes"),
    "the full-audit summary must use the tested production-impact detector and explicitly skip Performance when shipped production code is unchanged");
  assert.ok(reference.includes("!contains(github.event.pull_request.labels.*.name, 'ci-full-test-audit')"),
    "the References workflow must suppress its browser matrix when the full audit owns the suite");
  assert.ok(performance.includes("'ci-full-test-audit'"),
    "the opt-in full-audit label must run the delegated performance benchmark");
});
test("registration diagnostics cancel older runs for the same PR without cancelling sibling workflows", () => {
  const workflow = readFileSync(
    new URL("../../.github/workflows/experimental-master-toggle-registration-diagnostics.yml", import.meta.url),
    "utf8"
  );
  assert.ok(workflow.includes("group: master-toggle-registration-diagnostics-${{ github.event.pull_request.number || github.ref }}"));
  assert.ok(workflow.includes("cancel-in-progress: true"));
});

test("routine References checks exclude the fixed 250-point live BLB audit unless explicitly requested", () => {
  const workflow = readFileSync(
    new URL("../../.github/workflows/browser-e2e-reference.yml", import.meta.url),
    "utf8"
  );
  assert.ok(
    workflow.includes("run_holy_spirit_250_point_audit") &&
    workflow.includes("run_holy_spirit_31_point_followup") &&
    workflow.includes("type: boolean") &&
    workflow.includes("default: false"),
    "both fixed-source live BLB audits must be explicit opt-ins"
  );
  const routineExclusion = '--grep-invert "250-point|builds a live Criteria Search review report|source point [0-9]+ — KJV-only residual validation|targeted exact KJV follow-up clauses resolve to their expected live BLB results"';
  assert.equal(
    workflow.split(routineExclusion).length - 1,
    2,
    "both matrix and focused routine test paths must exclude fixed-source audit cases"
  );
  assert.ok(
    workflow.includes('if [[ "${{ inputs.run_holy_spirit_250_point_audit }}" == "true" ]]') &&
    workflow.includes("Running the explicitly requested 250-point live BLB source audit serially."),
    "only an explicit workflow-dispatch input may run the serial 250-point live BLB audit"
  );
  assert.ok(
    !workflow.includes("Running the complete 139-candidate context-preserving quality comparison.") &&
    !workflow.includes('--grep "250-point selection compares production baseline with context-preserving and conjunction-split experiments"'),
    "the source-specific 139-candidate comparison must remain outside routine References checks"
  );
  assert.ok(
    workflow.includes('elif [[ "${{ inputs.run_holy_spirit_31_point_followup }}" == "true" ]]') &&
    workflow.includes('--grep "targeted exact KJV follow-up clauses resolve to their expected live BLB results"') &&
    workflow.includes("Running the explicitly requested nine-phrase live BLB follow-up serially."),
    "only an explicit workflow-dispatch input may run the nine-phrase live BLB follow-up"
  );
});


test("References cancellation tolerates stale runs that disappear before cancellation", () => {
  const workflow = readFileSync(
    new URL("../../.github/workflows/browser-e2e-reference.yml", import.meta.url),
    "utf8"
  );
  assert.ok(workflow.includes("HTTP 404"));
  assert.ok(workflow.includes("already stopped or no longer exists"));
});
