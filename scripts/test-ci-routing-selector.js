#!/usr/bin/env node
/**
 * Exercise CI browser-suite routing against synthetic git diffs.
 * This catches regressions in the selector without requiring browser installs.
 */
const assert = require('node:assert/strict');
const cp = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const selector = path.join(__dirname, 'select-browser-specs.mjs');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'blb-ci-routing-'));
const run = (args, options = {}) => cp.execFileSync(args[0], args.slice(1), {
  cwd: options.cwd || temp,
  encoding: 'utf8',
  env: { ...process.env, ...(options.env || {}) },
  stdio: options.stdio || 'pipe'
});
const write = (relative, value = '// fixture\n') => {
  const file = path.join(temp, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, value);
};
const commit = (message) => {
  run(['git', 'add', '-A']);
  run(['git', '-c', 'user.name=CI Routing Test', '-c', 'user.email=ci-routing@example.invalid', 'commit', '-m', message]);
  return run(['git', 'rev-parse', 'HEAD']).trim();
};
const resetScenario = (base) => {
  run(['git', 'reset', '--hard', base]);
  run(['git', 'clean', '-fd']);
};
const selectorResult = (base, extraEnv = {}) => {
  const output = run([process.execPath, selector, base], {
    env: { GITHUB_EVENT_NAME: 'pull_request', GITHUB_REF: 'refs/pull/1/merge', ...extraEnv }
  });
  const values = Object.fromEntries(output.split(/\r?\n/).filter(line => /^[a-z_]+=/.test(line))
    .map(line => {
      const index = line.indexOf('=');
      return [line.slice(0, index), line.slice(index + 1)];
    }));
  return { output, values };
};
const referenceMatrixSelector = path.join(__dirname, 'select-reference-matrix.mjs');
const referenceMatrixResult = (extraEnv = {}) => {
  const output = run([process.execPath, referenceMatrixSelector], {
    cwd: root,
    env: {
      GITHUB_OUTPUT: '',
      FULL_BROWSER_SUITE: 'false',
      CHANGED_SPECS: '',
      CHANGED_BROWSER_SPECS: '',
      ...extraEnv
    }
  });
  const values = Object.fromEntries(output.split(/\r?\n/).filter(line => /^[a-z_]+=/.test(line))
    .map(line => {
      const index = line.indexOf('=');
      return [line.slice(0, index), line.slice(index + 1)];
    }));
  return { output, values, entries: JSON.parse(values.reference_matrix || '[]') };
};
const assertValue = (result, key, value, scenario) => {
  assert.equal(result.values[key], String(value), scenario + ': ' + key + ' expected ' + value + ', got ' + result.values[key] + '\n' + result.output);
};


function auditRepositoryTestInventory() {
  const registrySource = fs.readFileSync(path.join(__dirname, 'ci-routing-registry.mjs'), 'utf8');
  const mappedBlock = registrySource.match(/export const mappedSpecs = new Set\(\[([\s\S]*?)\]\);/);
  assert.ok(mappedBlock, 'routing registry must expose its complete mappedSpecs inventory');
  const mappedSpecs = new Set([...mappedBlock[1].matchAll(/["'](tests\/browser\/[^"']+\.spec\.js)["']/g)]
    .map(match => match[1]));
  const browserSpecs = fs.readdirSync(path.join(root, 'tests/browser'))
    .filter(file => file.endsWith('.spec.js'))
    .map(file => 'tests/browser/' + file);
  const missingMappings = browserSpecs.filter(file => !mappedSpecs.has(file));
  const staleMappings = [...mappedSpecs].filter(file => !fs.existsSync(path.join(root, file)));
  assert.deepEqual(missingMappings, [], 'every browser spec must be mapped to focused CI coverage');
  assert.deepEqual(staleMappings, [], 'focused CI mappings must not point at deleted browser specs');

  const browserDecisionFixture = fs.readFileSync(
    path.join(root, 'tests/selector/browser-selector-decisions.test.mjs'), 'utf8'
  );
  const browserDecisionSpecs = new Set([...browserDecisionFixture.matchAll(/put\(root, "(tests\/browser\/[^"]+\.spec\.js)"/g)]
    .map(match => match[1]));
  assert.deepEqual([...mappedSpecs].filter(file => !browserDecisionSpecs.has(file)), [],
    'browser-selector decision fixtures must include every mapped browser spec');
  assert.deepEqual([...browserDecisionSpecs].filter(file => !mappedSpecs.has(file)), [],
    'browser-selector decision fixtures must not reference retired specs');

  const routingFixture = fs.readFileSync(path.join(root, 'scripts/test-ci-routing-selector.js'), 'utf8');
  const routingSpecs = new Set([...routingFixture.matchAll(/'((?:tests\/browser\/)[^']+\.spec\.js)'/g)]
    .map(match => match[1]));
  assert.deepEqual([...mappedSpecs].filter(file => !routingSpecs.has(file)), [],
    'CI routing selector fixtures must include every mapped browser spec');
  assert.deepEqual([...routingSpecs].filter(file => !mappedSpecs.has(file)), [],
    'CI routing selector fixtures must not reference retired browser specs');


  const workflowPath = path.join(root, '.github/workflows/manual-full-test-audit.yml');
  const workflow = fs.readFileSync(workflowPath, 'utf8');
  assert.ok(workflow.includes(String.raw`\[[^]]+\] › [^[:space:]]+\.spec\.js:[0-9]+:[0-9]+ ›`), 'isolated test-list entries must preserve project, file location, and full title');
  const auditCoverage = [
    ['all browser test cases are collected with Playwright list output', /npx playwright test --list --reporter=list/],
    ['full audit starts only on an explicit label event after prerequisite qualification', /types: \[labeled\]/],
    ['all remaining browser test cases run through the resumable browser shard runner', /node scripts\/run-checkpointed-playwright-audit\.mjs "\$RUNNER_TEMP\/blb-playwright-test-list\.txt" [1-8]/],
    ['every browser spec file is represented in the collected list', /find tests\/browser -maxdepth 1 -type f -name '\*\.spec\.js'/],
    ['all standalone JavaScript tests', /for test_file in scripts\/test-\*\.js/],
    ['all selector tests', /node --test tests\/selector\/\*\.test\.mjs/],
    ['all Python unittest files', /python -m unittest discover -s tests -p 'test_\*\.py'/],
    ['KJV corpus integrity', /node regression-suite\/tests\/kjv-corpus-integrity\.mjs extension/],
    ['package regression group', /--group=package/],
    ['resolver regression group', /--group=resolver/],
    ['selection regression group', /--group=selection/],
    ['features regression group', /--group=features/]
  ];
  for (const [label, pattern] of auditCoverage) {
    assert.match(workflow, pattern, 'full-test audit must execute ' + label);
  }
  assert.doesNotMatch(workflow, /types: \[labeled, synchronize\]/,
    'full-test audit must not restart automatically on every commit before prerequisites are requalified');
  const browserAuditRunner = fs.readFileSync(path.join(root, 'scripts/run-checkpointed-playwright-audit.mjs'), 'utf8');
  assert.match(browserAuditRunner, /shardCount = 8/, 'full-test audit must use eight resumable shards');
  assert.match(browserAuditRunner, /workers = 4/, 'each full-audit shard must retain four workers');
  assert.match(browserAuditRunner, /--max-failures=1/, 'each full-audit shard must fail fast after one failure');
  assert.match(workflow, /export BLB_PERF_OUTPUT="\$BLB_CI_CHECKPOINT_DIR\/blb-performance\.jsonl"/);
  assert.match(workflow, /touch "\$BLB_PERF_OUTPUT"/);
  assert.doesNotMatch(workflow, /: > "\$BLB_PERF_OUTPUT"/,
    'full-audit corpus A/B samples must not be truncated on retry');
  for (const file of [
    '.github/workflows/browser-e2e-reference.yml',
    '.github/workflows/browser-e2e-groups.yml',
    '.github/workflows/browser-e2e-focused-regressions.yml'
  ]) {
    const source = fs.readFileSync(path.join(root, file), 'utf8');
    assert.match(source, /uses: \.\/\.github\/actions\/ci-section-checkpoint/,
      file + ' must checkpoint independent browser-test sections');
  }

  const testFiles = [
    ...browserSpecs,
    ...fs.readdirSync(path.join(root, 'tests/selector'))
      .filter(file => file.endsWith('.test.mjs'))
      .map(file => 'tests/selector/' + file),
    ...fs.readdirSync(path.join(root, 'scripts'))
      .filter(file => /^test-.*\.js$/.test(file))
      .map(file => 'scripts/' + file),
    ...fs.readdirSync(path.join(root, 'tests'))
      .filter(file => /^test_.*\.py$/.test(file))
      .map(file => 'tests/' + file)
  ];
  const focusedTests = [];
  const obsoleteLocalhostTests = [];
  for (const file of testFiles) {
    const source = fs.readFileSync(path.join(root, file), 'utf8');
    if (file !== 'scripts/test-ci-routing-selector.js') {
      if (/\btest\.(?:only|describe\.only)|\bdescribe\.only/.test(source)) focusedTests.push(file);
      if (/localhost:8000|127\.0\.0\.1:8000/.test(source)) obsoleteLocalhostTests.push(file);
    }
  }
  assert.deepEqual(focusedTests, [], 'no committed test may use test.only/describe.only');
  assert.deepEqual(obsoleteLocalhostTests, [], 'removed localhost:8000 behavior must not retain obsolete tests');
  console.log('PASS: inventory covers ' + browserSpecs.length + ' browser specs and every full-audit test category');
}


try {
  auditRepositoryTestInventory();

  // Browser-only edits delegated to the reference matrix must select the
  // corresponding matrix batch, even when no production-mapped changedSpecs
  // entry exists. Otherwise the selector can report the spec as mapped while
  // allocating no runner for it.
  let matrix = referenceMatrixResult({
    CHANGED_BROWSER_SPECS: 'tests/browser/multiverse-clipboard-reference-pattern.spec.js'
  });
  assertValue(matrix, 'reference_matrix_required', true, 'clipboard browser-spec edit');
  assert.ok(matrix.entries.some(entry => entry.group === 'selection-parser-batch' &&
    entry.files?.includes('tests/browser/multiverse-clipboard-reference-pattern.spec.js')),
  'clipboard browser-spec edits must select the delegated selection-parser matrix batch: ' + matrix.output);

  // Generic selection extraction is delegated to its own References matrix job.
  matrix = referenceMatrixResult({
    CHANGED_SPECS: 'tests/browser/generic-selection-extraction.spec.js'
  });
  assertValue(matrix, 'reference_matrix_required', true, 'generic selection extraction spec');
  assert.ok(matrix.entries.some(entry => entry.group === 'generic-selection-extraction' &&
    entry.file === 'tests/browser/generic-selection-extraction.spec.js'),
  'generic selection extraction changes must allocate their dedicated References matrix job: ' + matrix.output);

  // Keep fixed-source BLB diagnostics out of routine generic regression jobs.
  matrix = referenceMatrixResult({
    CHANGED_SPECS: 'tests/browser/multiverse-contiguous-range-routing.spec.js'
  });
  const contiguousRange = matrix.entries.find(entry => entry.group === 'multiverse-contiguous-range-routing');
  assert.ok(contiguousRange, 'generic MultiVerse range regressions must retain their References matrix job');
  assert.equal(contiguousRange.grep,
    'MultiVerse redirects adjacent same-chapter ranges to the normal chapter range view|MultiVerse redirects overlapping same-chapter ranges after deduplication',
    'routine MultiVerse range coverage must exclude the fixed-source live BLB probe');
  const referenceWorkflow = fs.readFileSync(path.join(root, '.github/workflows/browser-e2e-reference.yml'), 'utf8');
  assert.doesNotMatch(referenceWorkflow, /Running the complete 139-candidate context-preserving quality comparison/,
    'the source-specific 139-candidate research comparison must not run in routine References CI');

  // Arbitrary webpage selection is a distinct end-to-end path through the
  // injected Show on BLB control and belongs to the References matrix.
  matrix = referenceMatrixResult({
    CHANGED_SPECS: 'tests/browser/arbitrary-webpage-selection-matrix.spec.js'
  });
  assertValue(matrix, 'reference_matrix_required', true, 'arbitrary webpage selection spec');
  assert.ok(matrix.entries.some(entry => entry.group === 'arbitrary-webpage-selection' &&
    entry.file === 'tests/browser/arbitrary-webpage-selection-matrix.spec.js'),
  'arbitrary webpage selection changes must allocate their dedicated References matrix job: ' + matrix.output);

  // The new double-click resolver suite must be selected by its own
  // References matrix entry when the browser spec itself changes.
  matrix = referenceMatrixResult({
    CHANGED_SPECS: 'tests/browser/double-click-reference-routing.spec.js'
  });
  assertValue(matrix, 'reference_matrix_required', true, 'double-click reference routing spec');
  assert.ok(matrix.entries.some(entry =>
    entry.group === 'double-click-reference-routing-regressions' &&
    entry.file === 'tests/browser/double-click-reference-routing.spec.js'),
  'double-click reference routing changes must allocate their dedicated References matrix job: ' + matrix.output);

  // The generic extension-reference-actions matrix remains excluded when that
  // exact file is already delegated to the direct changed-browser runner.
  matrix = referenceMatrixResult({
    CHANGED_BROWSER_SPECS: 'tests/browser/extension-reference-actions.spec.js'
  });
  assertValue(matrix, 'reference_matrix_required', false, 'generic changed browser spec');
  console.log('PASS: changed browser-only specs select their delegated reference-matrix batch');

  run(['git', 'init', '-q']);
  run(['git', 'config', 'user.name', 'CI Routing Test']);
  run(['git', 'config', 'user.email', 'ci-routing@example.invalid']);
  const fixtures = [
    'tests/browser/conditional-content-script-registration.spec.js',
    'tests/browser/redirect-hostnames.spec.js',
    
    'tests/browser/blb-non-kjv-redirect.spec.js',
    'tests/browser/scripttagger-global-injection.spec.js',
    'tests/browser/e2e-core-user-actions.spec.js',
    'tests/browser/multiverse-tab-reuse.spec.js',
    'tests/browser/multiverse-contiguous-range-routing.spec.js',
    'tests/browser/multiverse-disjoint-chapter-post.spec.js',
    'tests/browser/multiverse-post-failure-regressions.spec.js',
    'tests/browser/multiverse-tool-view.spec.js',
    'tests/browser/multiverse-handoff.spec.js',
    'tests/browser/blb-passive-new-tab-targets.spec.js',
    'tests/browser/blb-parse-popup.spec.js',
    'tests/browser/source-page-collector-behavior.spec.js',
    'tests/browser/source-page-button-redirect-separation.spec.js',
    'tests/browser/source-review-correction-validation.spec.js',
    'tests/browser/blb-verse-link-navigation.spec.js',
    'tests/browser/criteria-search-navigation.spec.js',
    'tests/browser/site-feature-defaults.spec.js',
    'tests/browser/redirect-toggle-isolation.spec.js',
    'tests/browser/multiverse-clipboard-reference-pattern.spec.js',
    'tests/browser/popup-master-toggle-regression.spec.js',
    'tests/browser/master-toggle-four-action-recovery.spec.js',
    'tests/browser/popup-site-toggle-independence.spec.js',
    'tests/browser/popup-page-language-detection.spec.js',
    'tests/browser/facebook-selection-parser.spec.js',
    'tests/browser/substack-selection-parser.spec.js',
    'tests/browser/omnibox-command-routing.spec.js',
    'tests/browser/omnibox-dictionary-routing.spec.js',
    'tests/browser/context-menu-visibility-event-lifecycle.spec.js',
    'tests/browser/bibleref-range-redirect-lifecycle.spec.js',
    'tests/browser/pdf-selection-regressions.spec.js',
    'tests/browser/native-prerender-activation.spec.js',
    'tests/browser/native-pdf-context-menu-x11.spec.js',
    'tests/browser/message-port-forwarding.spec.js',
    'tests/browser/study-session-popup-ui-regression.spec.js',
    'tests/browser/study-auto-stop-ui-state-regression.spec.js',
    'tests/browser/study-session-concurrency.spec.js',
    'tests/browser/study-backup-restore.spec.js',
    'tests/browser/feature-lifecycle-regressions.spec.js',
    'tests/browser/extension-reference-actions.spec.js',
    'tests/browser/extension-lifecycle.spec.js',
    'tests/browser/content-feature-refresh-races.spec.js',
    'tests/browser/selection-phase-performance.spec.js',
    'tests/browser/social-feed-selection-latency.spec.js',
    'tests/browser/service-worker-lifecycle.spec.js',
    'tests/browser/service-worker-shortcut-headed.spec.js',
    'tests/browser/replaced-tab-lifecycle-races.spec.js',
    'tests/browser/site-registration-opt-out-race.spec.js',
    'tests/browser/optional-host-permission-lifecycle.spec.js',
    'tests/browser/shared-regex-patterns.spec.js',
    'tests/browser/rediscover-sagacity-button.spec.js',
    'tests/browser/research-dom-smoke.spec.js',
    'tests/browser/right-panel-default-expanded.spec.js',
    'tests/browser/known-host-extension.spec.js',
    'tests/browser/pr-422-feature-regressions.spec.js',
    'tests/browser/tutorial-page-behavior.spec.js',
    'tests/browser/omnibox-boolean-operators.spec.js',
    'tests/browser/kings-bible-collector-behavior.spec.js',
    'tests/browser/webster-collector-behavior.spec.js',
    'tests/browser/blb-auto-hyperlinker.spec.js',
    'tests/browser/blb-draggable-button.spec.js',
    'tests/browser/audit-defect-regressions.spec.js',
    'tests/browser/study-reference-capture.spec.js',
    'tests/browser/case-sensitive-routing-behavior.spec.js',
    'tests/browser/kjv-corpus-lazy-loading.spec.js',
    'tests/browser/kjv-residual-candidate-pruning.spec.js',
    'tests/browser/generic-selection-extraction.spec.js',
    'tests/browser/arbitrary-webpage-selection-matrix.spec.js',
    'tests/browser/explicit-reference-phrase-index-guard.spec.js',
    'tests/browser/performance.spec.js',
    'tests/browser/performance-batch.spec.js',
    'tests/browser/popup-startup-profile.spec.js',
    'tests/browser/study-history-startup-phase-profile.spec.js',
    'tests/browser/study-autostop-combined-read-profile.spec.js',
    'tests/browser/popup-study-history-profile.spec.js',
    'tests/browser/content-script-startup-profile.spec.js',
    'tests/browser/content-script-startup-feature-profile.spec.js',
    'tests/browser/content-script-startup-doubleclick-profile.spec.js',
    'tests/browser/content-script-bundle-path-profile.spec.js',
    'tests/browser/kjv-corpus-memory.spec.js',
    'tests/browser/background-worker-startup-initializers.spec.js',
    'tests/browser/background-book-alias-startup-ab.spec.js',
    'tests/browser/double-click-reference-routing.spec.js',
    'tests/browser/criteria-validation-yield-policy.spec.js',
    'tests/browser/shared-kjv-relevance-context-profile.spec.js',
    'tests/browser/criteria-end-to-end-profile.spec.js',
    'tests/browser/test-' + 'only.spec.js'
  ];
  for (const file of fixtures) write(file);
  write('extension/kjv-case-sensitive-words.js');
  write('extension/kings-bible-collector.js');
  write('extension/webster-collector.js');
  write('extension/blb-auto-hyperlinker.js');
  write('extension/blb-draggable-button.js');
  write('extension/multiverse-tool-view.js');
  write('extension/multiverse-reference-helpers.js');
  write('extension/multiverse-post.js');
  write('extension/multiverse-post.html');
  write('extension/blb-page-selection-button.js');
  write('extension/Tutorial.html');
  write('extension/Tutorial.js');
  write('extension/blb-passive-new-tab-targets.js');
  write('extension/blb-parse-popup.js');
  write('extension/blb-verse-link-navigation.js');
  write('extension/redirect-bibleref-ranges.js');
  write('extension/redirect-christianity-main-world.js');
  write('extension/redirect-scripttagger.js');
  write('extension/popup.html');
  write('extension/popup.js');
  write('extension/background.js');
  write('extension/generic-clause-discovery.js');
  write('extension/study-session-service.js');
  write('extension/content.js');
  write('extension/reference-core.js');
  write('extension/book-aliases.js');
  write('extension/unmapped-feature.js');

  const base = commit('base fixture');

  // This narrowly scoped Facebook verse-cue fix changes the shared content
  // listener but has a dedicated regression. Do not expand it into the full
  // browser matrix or the entire 47-test lifecycle file.
  resetScenario(base);
  write('extension/content.js', '// focused Facebook verse-cue runtime change\n');
  write('tests/browser/extension-lifecycle.spec.js', '// focused Facebook verse-cue browser regression\n');
  commit('change Facebook verse-cue resolver and regression');
  const facebookCue = selectorResult(base);
  assertValue(facebookCue, 'full_browser_suite', false, 'focused Facebook verse-cue fix');
  assertValue(facebookCue, 'extension_spec_required', false, 'focused Facebook verse-cue fix');
  assertValue(facebookCue, 'changed_browser_specs', '', 'focused Facebook verse-cue fix');
  assertValue(facebookCue, 'group_a_changed_browser_specs', '', 'focused Facebook verse-cue fix');
  assertValue(facebookCue, 'group_a_required', false, 'focused Facebook verse-cue fix');
  assertValue(facebookCue, 'group_b_required', false, 'focused Facebook verse-cue fix');
  assertValue(facebookCue, 'study_sessions_required', false, 'focused Facebook verse-cue fix');
  assert.ok(facebookCue.values.changed_specs.includes('tests/browser/extension-lifecycle.spec.js'),
    'focused Facebook verse-cue fix must retain its dedicated regression spec');
  const facebookCueMatrix = referenceMatrixResult({
    CHANGED_SPECS: facebookCue.values.changed_specs,
    CHANGED_BROWSER_SPECS: facebookCue.values.changed_browser_specs
  });
  assert.equal(facebookCueMatrix.entries.length, 1,
    'focused Facebook verse-cue fix must allocate exactly one References job');
  assert.equal(facebookCueMatrix.entries[0].group, 'facebook-verse-cue-context',
    'focused Facebook verse-cue fix must allocate its dedicated matrix group');
  assert.match(facebookCueMatrix.entries[0].grep, /Facebook verse cues resolve complete ranges/);
  assert.match(facebookCueMatrix.entries[0].grep, /Facebook nested dir-auto reference resolves/);
  assert.match(facebookCueMatrix.entries[0].grep, /Supply of Grace Substack Ephesians chapter context/);
  assert.match(facebookCueMatrix.entries[0].grep, /Facebook directional-format Revelation 20:1-10/);
  assert.match(facebookCueMatrix.entries[0].grep, /Double-clicking the Mt abbreviation/);
  console.log('PASS: Facebook verse-cue fix selects only its dedicated browser regressions');

  // Generic clause grammar checks live in the existing generic-selection
  // browser spec and must select only its established References matrix job.
  resetScenario(base);
  write('tests/browser/generic-selection-extraction.spec.js', '// changed generic selection research coverage\n');
  commit('change generic selection research spec');
  let genericResult = selectorResult(base);
  assert.ok(genericResult.values.changed_specs.includes('generic-selection-extraction.spec.js'),
    'generic selection research spec edits must be selected for focused execution: ' + genericResult.output);
  const genericMatrix = referenceMatrixResult({
    CHANGED_SPECS: genericResult.values.changed_specs
  });
  assert.ok(genericMatrix.entries.some(entry => entry.group === 'generic-selection-extraction' &&
    entry.file === 'tests/browser/generic-selection-extraction.spec.js'),
  'generic selection research changes must allocate their existing References matrix job: ' + genericMatrix.output);
  resetScenario(base);
  write('extension/generic-clause-discovery.js', '// KJV clause extraction runtime change\n');
  write('tests/browser/kjv-residual-candidate-pruning.spec.js', '// focused KJV clause regression\n');
  commit('change KJV clause extraction with focused regression');
  const kjvClauseResult = selectorResult(base);
  assertValue(kjvClauseResult, 'full_browser_suite', false, 'focused KJV clause extraction');
  assertValue(kjvClauseResult, 'group_a_required', false, 'focused KJV clause extraction');
  assertValue(kjvClauseResult, 'group_b_required', false, 'focused KJV clause extraction');
  assertValue(kjvClauseResult, 'study_sessions_required', false, 'focused KJV clause extraction');
  assertValue(kjvClauseResult, 'reference_required', true, 'focused KJV clause extraction');
  assert.equal(kjvClauseResult.values.group_a_changed_browser_specs,
    'tests/browser/kjv-residual-candidate-pruning.spec.js',
    'focused KJV clause extraction must run only its changed browser spec, not the broad Group A suite');
  assert.ok(kjvClauseResult.values.changed_specs.includes('tests/browser/generic-selection-extraction.spec.js'),
    'the related generic-selection extraction matrix remains required for shared production code');
  const kjvClauseMatrix = referenceMatrixResult({
    CHANGED_SPECS: kjvClauseResult.values.changed_specs,
    CHANGED_BROWSER_SPECS: kjvClauseResult.values.changed_browser_specs
  });
  assert.equal(kjvClauseMatrix.entries.length, 1,
    'focused KJV clause extraction must select exactly one related References matrix job');
  assert.equal(kjvClauseMatrix.entries[0].group, 'generic-selection-extraction',
    'focused KJV clause extraction must retain the related generic extraction regression');
  console.log('PASS: KJV clause extraction selects only related References and changed-spec jobs');

  resetScenario(base);

  // A mapped production feature should select only its declared E2E specs.
  resetScenario(base);
  write('extension/redirect-bibleref-ranges.js', '// changed redirect adapter\n');
  commit('change mapped redirect feature');
  let result = selectorResult(base);
  assertValue(result, 'full_browser_suite', false, 'mapped feature');
  assert(result.values.changed_specs.includes('redirect-hostnames.spec.js'));
  assert(!result.values.changed_specs.includes('popup'), 'mapped feature should not pull in unrelated popup tests');
  console.log('PASS: mapped feature selects focused browser coverage');

  // The extracted Kings Bible collector should select its existing behavior suite only.
  resetScenario(base);
  write('extension/kings-bible-collector.js', '// changed Kings Bible feature\n');
  commit('change Kings Bible collector feature');
  result = selectorResult(base);
  assertValue(result, 'full_browser_suite', false, 'Kings Bible feature');
  assert(result.values.changed_specs.includes('kings-bible-collector-behavior.spec.js'));
  assert(!result.values.changed_specs.includes('popup'), 'Kings feature should not pull in unrelated popup tests');
  console.log('PASS: Kings Bible collector selects focused browser coverage');

  // Webster's collector has dedicated behavior coverage and should not trigger unrelated suites.
  resetScenario(base);
  write('extension/webster-collector.js', '// changed Webster collector\n');
  commit('change Webster collector');
  result = selectorResult(base);
  assertValue(result, 'full_browser_suite', false, 'Webster collector');
  assert(result.values.changed_specs.includes('webster-collector-behavior.spec.js'));
  assert(!result.values.changed_specs.includes('popup'), 'Webster collector should not pull in unrelated popup tests');
  assertValue(result, 'group_a_required', true, 'Webster collector');
  assertValue(result, 'group_b_required', false, 'Webster collector');
  assertValue(result, 'reference_required', false, 'Webster collector');
  console.log('PASS: Webster collector selects focused browser coverage');


  // The generated case-sensitive word set now has live MV3 routing coverage.
  // Its edits should run the focused case-sensitive browser spec, not the full suite.
  resetScenario(base);
  write('extension/kjv-case-sensitive-words.js', '// changed generated KJV case-sensitive word set\n');
  commit('change generated KJV case-sensitive word set');
  result = selectorResult(base);
  assertValue(result, 'full_browser_suite', false, 'KJV case-sensitive word set');
  assert(result.values.changed_specs.includes('tests/browser/case-sensitive-routing-behavior.spec.js'),
    'KJV word-set changes must select the live browser routing regression');
  assertValue(result, 'group_a_required', true, 'KJV case-sensitive word set');
  assertValue(result, 'group_b_required', false, 'KJV case-sensitive word set');
  assertValue(result, 'reference_required', false, 'KJV case-sensitive word set');
  console.log('PASS: KJV case-sensitive word set selects focused browser routing coverage');

  // Criteria Search navigation has a dedicated browser spec for its page-specific handlers.
  resetScenario(base);
  write('extension/criteria-search-navigation.js', '// changed Criteria Search navigation\n');
  commit('change Criteria Search navigation');
  result = selectorResult(base);
  assertValue(result, 'full_browser_suite', false, 'Criteria Search navigation');
  assert(result.values.changed_specs.includes('tests/browser/criteria-search-navigation.spec.js'));
  assert(!result.values.changed_specs.includes('tests/browser/e2e-core-user-actions.spec.js'));
  assertValue(result, 'group_a_required', true, 'Criteria Search navigation');
  assertValue(result, 'group_b_required', false, 'Criteria Search navigation');
  assertValue(result, 'reference_required', false, 'Criteria Search navigation');
  console.log('PASS: Criteria Search navigation selects direct browser coverage');

  // Background changes have an explicit behavior map; do not override it with the full-suite fallback.
  resetScenario(base);
  write('extension/background.js', '// isolated omnibox routing change\n');
  write('tests/browser/omnibox-command-routing.spec.js', '// matching omnibox regression\n');
  commit('change background omnibox routing with its focused regression');
  result = selectorResult(base);
  assertValue(result, 'full_browser_suite', false, 'isolated background omnibox behavior');
  assert(result.values.changed_specs.includes('tests/browser/omnibox-command-routing.spec.js'),
    'background changes must select focused omnibox routing coverage');
  assert(result.values.changed_specs.includes('tests/browser/service-worker-lifecycle.spec.js'),
    'background changes must select real service-worker lifecycle coverage');
  assert(result.values.changed_specs.includes('tests/browser/omnibox-command-routing.spec.js'),
    'the matrix-managed omnibox regression must execute through its focused reference batch');
  assertValue(result, 'reference_required', true, 'isolated background omnibox behavior');
  assert(!result.values.changed_specs.includes('tests/browser/e2e-core-user-actions.spec.js'),
    'isolated omnibox changes must not pull in unrelated core user-action regressions');
  console.log('PASS: isolated background omnibox changes honor focused browser coverage');

  // A complete Study service extraction is the one paired background change
  // allowed to use the Study-only browser gate; arbitrary background edits remain broad.
  resetScenario(base);
  write('extension/background.js', '// Study service bootstrap extraction\\n');
  write('extension/study-session-service.js', '// extracted Study service\\n');
  write('tests/browser/study-session-concurrency.spec.js', '// Study service module contract\\n');
  write('scripts/test-suite-inventory.json', '{}\\n');
  write('scripts/test-module-loading-contracts.js', '// module loading contract\\n');
  write('scripts/test-cross-feature-contracts.js', '// cross-feature contract\\n');
  write('scripts/classify-ast-audit-scope.mjs', '// AST scope selector\\n');
  write('scripts/classify-ast-audit-scope.test.mjs', '// AST scope selector test\\n');
  commit('extract Study service with focused regression and scoped AST coverage');
  result = selectorResult(base);
  assertValue(result, 'full_browser_suite', false, 'Study service extraction');
  assertValue(result, 'study_sessions_required', true, 'Study service extraction');
  assertValue(result, 'group_a_required', false, 'Study service extraction');
  assertValue(result, 'group_b_required', false, 'Study service extraction');
  assertValue(result, 'reference_required', false, 'Study service extraction');
  for (const spec of [
    'tests/browser/study-session-popup-ui-regression.spec.js',
    'tests/browser/study-auto-stop-ui-state-regression.spec.js',
    'tests/browser/study-session-concurrency.spec.js',
    'tests/browser/study-backup-restore.spec.js',
    'tests/browser/study-reference-capture.spec.js',
    'tests/browser/feature-lifecycle-regressions.spec.js'
  ]) {
    assert(result.values.changed_specs.includes(spec), 'Study extraction must select ' + spec);
  }
  assert(!result.values.changed_specs.includes('tests/browser/facebook-selection-parser.spec.js'),
    'Study extraction must not select unrelated shared-background regressions');
  console.log('PASS: Study service extraction selects only the Study Sessions gate');

  // Source-page runtime registration changes have a narrow paired regression set.
  resetScenario(base);
  write('extension/background.js', '// source-page runtime registration change\n');
  write('tests/browser/source-page-button-redirect-separation.spec.js', '// source-page refresh regression\n');
  write('tests/browser/scripttagger-global-injection.spec.js', '// stable collector redirect bundle regression\n');
  commit('change source-page runtime registration with focused regressions');
  result = selectorResult(base);
  assertValue(result, 'full_browser_suite', false, 'source-page runtime registration');
  assert(result.values.changed_specs.includes('tests/browser/source-page-button-redirect-separation.spec.js'));
  assert(result.values.changed_specs.includes('tests/browser/scripttagger-global-injection.spec.js'));
  assert(!result.values.changed_browser_specs.includes('tests/browser/source-page-button-redirect-separation.spec.js'),
    'matrix-managed source-page refresh coverage must be delegated to the reference matrix');
  assert(!result.values.changed_browser_specs.includes('tests/browser/scripttagger-global-injection.spec.js'),
    'ScriptTagger regression must use its dedicated Group B step, not the generic changed-spec runner');
  assertValue(result, 'group_a_required', false, 'source-page runtime registration');
  assertValue(result, 'group_b_required', true, 'source-page runtime registration');
  assertValue(result, 'reference_required', true, 'source-page runtime registration');
  assert.equal(result.values.unmapped_specs, '', 'source-page focused coverage must remain fully mapped');
  console.log('PASS: source-page runtime registration selects only its focused browser coverage');

  // A popup-only feature stays focused as well.
  resetScenario(base);
  write('extension/popup.js', '// changed popup feature\n');
  commit('change popup feature');
  result = selectorResult(base);
  assertValue(result, 'full_browser_suite', false, 'popup feature');
  assert(result.values.changed_specs.includes('site-feature-defaults.spec.js'));
  console.log('PASS: popup feature selects its mapped regression coverage');

  // Newly extracted feature modules select their established focused browser coverage.
  const extractedFeatureCases = [
    ['extension/multiverse-copy.js', 'e2e-core-user-actions.spec.js'],
    ['extension/multiverse-reference-helpers.js', 'multiverse-contiguous-range-routing.spec.js'],
    ['extension/multiverse-post.js', 'multiverse-disjoint-chapter-post.spec.js'],
    ['extension/blb-page-selection-button.js', 'research-dom-smoke.spec.js'],
    ['extension/Tutorial.html', 'pr-422-feature-regressions.spec.js'],
    ['extension/multiverse-handoff.js', 'multiverse-handoff.spec.js'],
    ['extension/multiverse-tool-view.js', 'multiverse-tool-view.spec.js'],
    ['extension/blb-parse-popup.js', 'e2e-core-user-actions.spec.js'],
    ['extension/blb-parse-popup.js', 'blb-parse-popup.spec.js'],
    ['extension/blb-verse-link-navigation.js', 'blb-verse-link-navigation.spec.js'],
    ['extension/study-reference-capture.js', 'study-reference-capture.spec.js'],
    ['extension/criteria-search-navigation.js', 'criteria-search-navigation.spec.js'],
    ['extension/blb-auto-hyperlinker.js', 'blb-auto-hyperlinker.spec.js'],
    ['extension/blb-passive-new-tab-targets.js', 'blb-passive-new-tab-targets.spec.js'],
    ['extension/source-page-collector.js', 'source-page-collector-behavior.spec.js'],
    ['extension/blb-draggable-button.js', 'blb-draggable-button.spec.js']
  ];
  for (const [file, expectedSpec] of extractedFeatureCases) {
    resetScenario(base);
    write(file, '// changed extracted feature module\n');
    commit('change extracted feature module ' + path.basename(file));
    result = selectorResult(base);
    assertValue(result, 'full_browser_suite', false, file);
    assert(result.values.changed_specs.includes(expectedSpec),
      file + ' should select ' + expectedSpec + ', got ' + result.values.changed_specs);
    if (['extension/multiverse-copy.js', 'extension/blb-parse-popup.js', 'extension/multiverse-tool-view.js', 'extension/multiverse-handoff.js'].includes(file)) {
      assert(!result.values.changed_specs.includes('tests/browser/multiverse-tab-reuse.spec.js'),
        file + ' must not select unrelated MultiVerse tab-reuse tests');
    }
    if (file === 'extension/blb-verse-link-navigation.js' || file === 'extension/multiverse-handoff.js') {
      assert(!result.values.changed_specs.includes('tests/browser/feature-lifecycle-regressions.spec.js'),
        file + ' must not select unrelated Study lifecycle tests');
    }
    if (file === 'extension/blb-verse-link-navigation.js') {
      assert(!result.values.changed_specs.includes('tests/browser/e2e-core-user-actions.spec.js'),
        file + ' must select direct target and click-routing behavior coverage');
    }
    if (file === 'extension/criteria-search-navigation.js') {
      assert(!result.values.changed_specs.includes('tests/browser/e2e-core-user-actions.spec.js'),
        file + ' must select direct Criteria Search navigation behavior coverage');
    }
    if (file === 'extension/multiverse-handoff.js') {
      assert(result.values.changed_specs.includes('tests/browser/multiverse-handoff.spec.js'),
        file + ' must select direct visibility behavior coverage');
      assert(!result.values.changed_specs.includes('tests/browser/e2e-core-user-actions.spec.js'),
        file + ' must not select unrelated generic core coverage');
    }
    if (file === 'extension/multiverse-reference-helpers.js' || file === 'extension/multiverse-post.js' || file === 'extension/Tutorial.html') {
      assertValue(result, 'group_a_required', true, file);
      assertValue(result, 'reference_required', true, file);
    }
    if (file === 'extension/blb-page-selection-button.js') {
      assert(result.values.changed_specs.includes('tests/browser/known-host-extension.spec.js'),
        'page-selection changes must select the explicit Bible.com opt-in regression');
      assert(result.values.changed_specs.includes('tests/browser/research-dom-smoke.spec.js'),
        'page-selection changes must select the expanded DOM-selection regression matrix');
      assertValue(result, 'group_a_required', true, file);
      assertValue(result, 'reference_required', true, file);
    }
    if (file === 'extension/blb-passive-new-tab-targets.js') {
      assert(!result.values.changed_specs.includes('tests/browser/e2e-core-user-actions.spec.js'),
        file + ' must select direct passive-target behavior coverage');
    }
    if (file === 'extension/source-page-collector.js') {
      assert(!result.values.changed_specs.includes('tests/browser/extension-reference-actions.spec.js') && !result.values.changed_specs.includes('tests/browser/extension-lifecycle.spec.js'),
        file + ' must select direct source-page collection behavior coverage');
    }
    console.log('PASS: ' + path.basename(file) + ' selects focused browser coverage');
  }

  // Shared runtime/bootstrap changes must force the full applicable suite.
  resetScenario(base);
  write('extension/reference-core.js', '// shared-core change\n');
  commit('change shared core');
  result = selectorResult(base);
  assertValue(result, 'full_browser_suite', true, 'shared core');
  console.log('PASS: shared-core changes force broad browser coverage');

  // Unknown runtime files must not silently receive narrow coverage.
  resetScenario(base);
  write('extension/unmapped-feature.js', '// new unknown runtime feature\n');
  commit('change unmapped runtime');
  result = selectorResult(base);
  assertValue(result, 'full_browser_suite', true, 'unknown runtime');
  console.log('PASS: unknown runtime changes force broad browser coverage');

  // Mixed mapped and shared changes remain broad.
  resetScenario(base);
  write('extension/redirect-bibleref-ranges.js', '// mapped change\n');
  write('extension/content.js', '// shared content change\n');
  commit('mixed mapped and shared change');
  result = selectorResult(base);
  assertValue(result, 'full_browser_suite', true, 'mixed changes');
  assert(result.values.changed_specs.includes('tests/browser/selection-phase-performance.spec.js'),
    'content-script changes must select the measured selection-pipeline regression');
  console.log('PASS: mixed feature/shared changes force broad browser coverage');

  // Deleting a mapped feature still selects that feature's tests.
  resetScenario(base);
  fs.unlinkSync(path.join(temp, 'extension/redirect-bibleref-ranges.js'));
  commit('delete mapped feature file');
  result = selectorResult(base);
  assertValue(result, 'full_browser_suite', false, 'deleted mapped feature');
  assert(result.values.changed_specs.includes('redirect-hostnames.spec.js'));
  console.log('PASS: deleted mapped files retain feature coverage');

  // Browser-spec-only edits must not trigger the browser suite by themselves.
  resetScenario(base);
  write('tests/browser/test-' + 'only.spec.js', '// test-only edit\n');
  commit('change browser test only');
  result = selectorResult(base);
  assertValue(result, 'full_browser_suite', false, 'browser test only');
  assert.equal(result.values.changed_specs, '', 'browser test-only changes should not select production E2E');
  console.log('PASS: browser-spec-only edits do not trigger feature E2E');

  // Focused behavior spec-only edits are handled by their dedicated workflow, not broad E2E groups.
  resetScenario(base);
  write('tests/browser/case-sensitive-routing-behavior.spec.js', '// focused test edit\n');
  commit('change focused case-sensitive behavior test');
  result = selectorResult(base);
  assertValue(result, 'full_browser_suite', false, 'focused behavior spec only');
  assertValue(result, 'group_a_required', false, 'focused behavior spec only');
  assertValue(result, 'group_b_required', false, 'focused behavior spec only');
  assertValue(result, 'reference_required', false, 'focused behavior spec only');
  assert.equal(result.values.changed_specs, '', 'focused test-only changes should not select broad E2E specs');
  console.log('PASS: focused behavior spec edits avoid broad E2E groups');

  // The source-page refresh regression is matrix-managed, but changes to this
  // test alone must rerun its focused matrix job rather than silently skip it.
  resetScenario(base);
  write('tests/browser/source-page-button-redirect-separation.spec.js', '// source-page regression test-only edit\n');
  commit('change source-page refresh regression only');
  result = selectorResult(base);
  assertValue(result, 'full_browser_suite', false, 'source-page focused spec only');
  assert(result.values.changed_specs.includes('tests/browser/source-page-button-redirect-separation.spec.js'),
    'source-page test-only edits must select the focused reference-matrix job');
  assertValue(result, 'reference_required', true, 'source-page focused spec only');
  assertValue(result, 'group_a_required', false, 'source-page focused spec only');
  assertValue(result, 'group_b_required', false, 'source-page focused spec only');
  assertValue(result, 'study_sessions_required', false, 'source-page focused spec only');
  console.log('PASS: source-page regression edits rerun only their focused matrix coverage');

  // The source-context correction suite is handled by the focused changed-spec runner.
  // Its test-only edit must not trigger production E2E groups or the full reference matrix.
  resetScenario(base);
  write('tests/browser/source-review-correction-validation.spec.js', '// source review validation regression test-only edit\\n');
  commit('change source review validation regression only');
  result = selectorResult(base);
  assertValue(result, 'full_browser_suite', false, 'source-review focused spec only');
  assert.equal(result.values.changed_specs, '', 'source-review test-only edits must not select production specs');
  assertValue(result, 'reference_required', false, 'source-review focused spec only');
  assertValue(result, 'group_a_required', false, 'source-review focused spec only');
  assertValue(result, 'group_b_required', false, 'source-review focused spec only');
  assertValue(result, 'study_sessions_required', false, 'source-review focused spec only');
  console.log('PASS: source-review test-only edits avoid broad E2E and reference-matrix suites');

  // Mixed production + browser-spec edits must run the edited spec too.
  // Test-only edits stay skipped, but a runtime change must not silently skip
  // the regression test added alongside that runtime change.
  resetScenario(base);
  write('extension/book-aliases.js', '// runtime alias change\n');
  write('tests/browser/extension-reference-actions.spec.js', '// runtime regression test\n');
  commit('change runtime and related browser spec');
  result = selectorResult(base);
  assertValue(result, 'full_browser_suite', true, 'runtime plus browser spec');
  assert(result.values.changed_browser_specs.includes('tests/browser/extension-reference-actions.spec.js'),
    'mixed runtime change must include its changed browser regression spec');
  console.log('PASS: mixed runtime and browser-spec changes run the edited regression spec');

  // Shared background changes must retain the dedicated site-registration race regression,
  // without pulling either split extension suite into the focused race run.
  resetScenario(base);
  write('extension/background.js', '// shared background registration change\n');
  write('tests/browser/site-registration-opt-out-race.spec.js', '// focused registration race regression\n');
  commit('change background and focused registration regression');
  result = selectorResult(base);
  assertValue(result, 'full_browser_suite', true, 'background plus focused registration spec');
  assert(!result.values.changed_browser_specs.includes('tests/browser/extension-reference-actions.spec.js') && !result.values.changed_browser_specs.includes('tests/browser/extension-lifecycle.spec.js'),
    'the broad extension spec must not be selected for this isolated regression');
  assert(result.values.changed_specs.includes('tests/browser/site-registration-opt-out-race.spec.js'),
    'background changes must select the dedicated registration race coverage');
  console.log('PASS: background registration changes use isolated race coverage');

  // Selector implementation edits remain package-validated without broad browser runs.
  resetScenario(base);
  write('scripts/select-browser-specs.mjs', '// selector infrastructure change\n');
  write('scripts/select-reference-matrix.mjs', '// matrix selector infrastructure change\n');
  commit('change selector implementation');
  result = selectorResult(base);
  assertValue(result, 'full_browser_suite', false, 'selector implementation');
  console.log('PASS: selector implementation changes do not launch browser E2E');

  // Repository AST audit tooling is package-validated but does not execute in the extension runtime.
  resetScenario(base);
  write('scripts/ast-runtime-flow-reachability-audit.js', '// static analyzer tooling\n');
  write('scripts/ast-runtime-flow-reachability-audit.test.js', '// static analyzer tests\n');
  write('scripts/ast-cross-module-dynamic-reachability-audit.js', '// current cross-module audit tooling\n');
  write('scripts/ast-cross-module-dynamic-reachability-audit.test.js', '// current cross-module audit tests\n');
  write('scripts/ast-executable-source-coverage-audit.js', '// executable-source audit tooling\n');
  write('scripts/ast-executable-source-coverage-audit.test.js', '// executable-source audit tests\n');
  write('scripts/verify-ast-audit-concurrency-equivalence.mjs', '// audit concurrency verifier\n');
  write('AUDIT-CARRYFORWARD-1107.md', '# Audit carry-forward checklist\n');
  commit('change repository AST audit tooling');
  result = selectorResult(base);
  assertValue(result, 'full_browser_suite', false, 'AST audit tooling');
  assertValue(result, 'extension_spec_required', false, 'AST audit tooling');
  assertValue(result, 'group_a_required', false, 'AST audit tooling');
  assertValue(result, 'group_b_required', false, 'AST audit tooling');
  assertValue(result, 'reference_required', false, 'AST audit tooling');
  console.log('PASS: AST audit tooling skips unrelated browser E2E');

  // Matrix data changes test allocation and retain full browser validation.
  resetScenario(base);
  write('scripts/reference-e2e-matrix.json', '{"group":"test"}\n');
  commit('change reference matrix definition');
  result = selectorResult(base);
  assertValue(result, 'full_browser_suite', true, 'reference matrix definition');
  assertValue(result, 'reference_required', true, 'reference matrix definition');
  assertValue(result, 'group_a_required', true, 'reference matrix definition');
  console.log('PASS: reference matrix edits force complete browser validation');

  // Keep the manual CI command router's command-line parsing and release-tag grammar covered.
  {
    const router = fs.readFileSync(path.join(root, '.github/workflows/ci-command-router.yml'), 'utf8');
    assert.ok(router.includes('COMMENT_AUTHOR_ASSOCIATION: ${{ github.event.comment.author_association }}'),
      'CI command router must inspect the comment author association');
    assert.ok(router.includes('OWNER|MEMBER|COLLABORATOR'),
      'CI command router must restrict commands to trusted repository collaborators');
    assert.ok(router.includes('COMMAND%%'), 'CI command router must isolate the first command line');
    assert.ok(router.includes('grep -Eq'), 'CI release router must validate release tags');
    const releaseTagPattern = /^v[0-9]+[.][0-9]+[.][0-9]+[.][0-9]+$/;
    assert.match('v5.2.51.110', releaseTagPattern);
    assert.doesNotMatch('v5.2.51', releaseTagPattern);
    assert.doesNotMatch('v5.2.51.110x', releaseTagPattern);
    console.log('PASS: CI command router release-tag contract');
  }

  // Keep workflow token permissions limited to the operations each job performs.
  {
    const releaseWorkflow = fs.readFileSync(path.join(root, '.github/workflows/release.yml'), 'utf8');
    const validateStart = releaseWorkflow.indexOf('  validate:');
    const packageStart = releaseWorkflow.indexOf('  package-and-release:', validateStart);
    assert(validateStart >= 0 && packageStart > validateStart, 'release workflow jobs must remain identifiable');
    const validateJob = releaseWorkflow.slice(validateStart, packageStart);
    const packageJob = releaseWorkflow.slice(packageStart);
    assert.match(validateJob, /permissions:\s*contents: read/,
      'release validation must have read-only repository access');
    assert.match(packageJob, /permissions:\s*contents: write/,
      'only release publication may write repository contents');
    assert.match(releaseWorkflow, /permissions:\s*\{\}/,
      'release workflow must not grant write permissions globally');

    const commandRouter = fs.readFileSync(path.join(root, '.github/workflows/ci-command-router.yml'), 'utf8');
    const permissionBlock = commandRouter.match(/permissions:\n((?:\s+[^\n]+\n)+)/);
    assert.ok(permissionBlock, 'CI command router must declare explicit permissions');
    assert.match(permissionBlock[1], /issues: write/,
      'CI command router needs issue-label write access');
    assert.match(permissionBlock[1], /pull-requests: read/,
      'CI command router only needs read access to inspect PR metadata');
    assert.match(permissionBlock[1], /actions: write/,
      'CI command router needs workflow-dispatch access');
    assert.doesNotMatch(permissionBlock[1], /contents:|pull-requests: write/,
      'CI command router must not have unnecessary repository-content or PR-write access');
    console.log('PASS: release and CI-router token permissions follow least privilege');
  }

  // Workflow dispatch refs originate from PR branch names and must be JSON-encoded.
  {
    const router = fs.readFileSync(path.join(root, '.github/workflows/ci-command-router.yml'), 'utf8');
    assert.ok(router.includes('jq -n --arg ref "$BUILD_REF"'),
      'build dispatch must encode arbitrary branch refs as JSON data');
    assert.ok(router.includes('jq -n --arg ref "$release_tag"'),
      'release dispatch must encode its ref as JSON data');
    assert.doesNotMatch(router, /-d .*\\$BUILD_REF| -d .*\\$release_tag/,
      'workflow dispatch must not interpolate refs into JSON source');
    const encoded = cp.execFileSync('jq', ['-n', '--arg', 'ref', 'feature/quote"and\\slash', '{ref: $ref}'], { encoding: 'utf8' });
    assert.deepEqual(JSON.parse(encoded), { ref: 'feature/quote"and\\slash' });
    console.log('PASS: CI command router safely JSON-encodes workflow dispatch refs');
  }

  // The command router must not advertise CI label options that no workflow consumes.
  {
    const router = fs.readFileSync(path.join(root, '.github/workflows/ci-command-router.yml'), 'utf8');
    for (const unsupported of ['e2e-a', 'e2e-b', 'references']) {
      assert.ok(!router.includes('"' + unsupported + '")'),
        'CI command router must not advertise unsupported /ci ' + unsupported + '');
    }
    assert.ok(router.includes('ci-run-performance'), 'performance command remains wired to its workflow');
    assert.ok(router.includes('ci-run-hard-gate'), 'hard-gate command remains wired to HARD-GATE');
    assert.ok(!router.includes('ci-run-build') && !router.includes('ci-run-release'),
      'direct build and release dispatches must not add inert PR labels');
    assert.ok(router.includes('build=true') && router.includes('release_tag='),
      'build and release commands must continue to dispatch their workflows directly');
    console.log('PASS: CI command router exposes only implemented suite selectors');
  }

  // The first-push classifier fallback must opt into every conservative validation output.
  {
    const workflow = fs.readFileSync(path.join(root, '.github/workflows/browser-tests.yml'), 'utf8');
    const fallbackStart = workflow.indexOf('if [[ -z "$BASE" || "$BASE" =~ ^0+$ ]]; then');
    const fallbackEnd = workflow.indexOf('\n          else', fallbackStart);
    assert(fallbackStart >= 0 && fallbackEnd > fallbackStart, 'first-push classifier fallback must exist');
    const fallback = workflow.slice(fallbackStart, fallbackEnd);
    for (const output of [
      'runtime_changed=true',
      'behavioral_validation_required=true',
      'package_validation_required=true',
      'package_regression_required=true'
    ]) {
      assert(fallback.includes(output), 'first-push fallback must set ' + output);
    }
    console.log('PASS: first-push fallback enables package and behavioral regression validation');
  }

  // Routine PR routing jobs use the shared comparison-base action. The
  // action retains the explicit target-branch fetch and merge-base calculation,
  // while the workflows keep shallow checkouts of the synthetic merge commit.
  const baseResolver = fs.readFileSync(path.join(root, '.github/actions/resolve-ci-base/action.yml'), 'utf8');
  assert.ok(baseResolver.includes('git fetch --no-tags origin "$BASE_REF"'),
    'shared comparison-base action must fetch the current target branch');
  assert.ok(baseResolver.includes('git merge-base FETCH_HEAD HEAD'),
    'shared comparison-base action must resolve the current target-branch merge base');
  assert.ok(baseResolver.includes('echo "sha=$FALLBACK_SHA"'),
    'shared comparison-base action must preserve the push-event fallback SHA');
  for (const [file, expectedShallowCheckouts] of [
    ['.github/workflows/browser-tests.yml', 2],
    ['.github/workflows/browser-e2e-reference.yml', 2]
  ]) {
    const workflow = fs.readFileSync(path.join(root, file), 'utf8');
    const shallowCheckouts = workflow.match(/fetch-depth: 2/g) || [];
    const resolverCalls = workflow.match(/uses: \.\/\.github\/actions\/resolve-ci-base/g) || [];
    assert.equal(shallowCheckouts.length, expectedShallowCheckouts,
      file + ' must use shallow merge checkouts for routine base-diff jobs');
    assert.equal(resolverCalls.length, expectedShallowCheckouts,
      file + ' must use the shared comparison-base action for every base-diff job');
    assert.ok(!workflow.includes('git fetch --no-tags origin "$BASE_REF"') &&
      !workflow.includes('git merge-base FETCH_HEAD HEAD'),
      file + ' must not duplicate comparison-base shell logic');
    assert.doesNotMatch(workflow, /fetch-depth: 0/,
      file + ' must not fetch complete repository history for routine routing');
  }
  console.log('PASS: routine CI uses shallow checkouts and the shared comparison-base action');

  // Workflow-only edits are covered by workflow linting and routing contracts,
  // not by rerunning extension behavior suites unrelated to the workflow change.
  for (const workflow of [
    '.github/workflows/browser-e2e-reference.yml',
    '.github/workflows/browser-e2e-groups.yml'
  ]) {
    resetScenario(base);
    write(workflow, 'name: edited browser workflow\n');
    commit('edit workflow definition ' + path.basename(workflow));
    result = selectorResult(base);
    assertValue(result, 'full_browser_suite', false, workflow);
    assertValue(result, 'reference_required', false, workflow);
    assertValue(result, 'group_a_required', false, workflow);
    assertValue(result, 'group_b_required', false, workflow);
    assertValue(result, 'study_sessions_required', false, workflow);
    console.log('PASS: workflow-only edit skips unrelated browser E2E: ' + path.basename(workflow));
  }

  // Matched startup CPU profiling requires a pull-request base SHA; manual dispatch has none.
  {
    const workflow = fs.readFileSync(path.join(root, '.github/workflows/browser-e2e-performance.yml'), 'utf8');
    const jobStart = workflow.indexOf('  content-script-startup-cpu-profile:');
    const jobEnd = workflow.indexOf('  corpus-lazy-load-ab:', jobStart);
    assert(jobStart >= 0 && jobEnd > jobStart, 'content-script startup CPU profile job must exist');
    const job = workflow.slice(jobStart, jobEnd);
    assert(job.includes("github.event_name == 'pull_request'"),
      'matched startup CPU profiling must remain available for PR comparisons');
    assert(!job.includes("github.event_name == 'workflow_dispatch'"),
      'manual dispatch must not run a matched PR-base profile without PR_BASE_SHA');
    assert(job.includes('github.event.pull_request.base.sha'),
      'matched startup CPU profiling must use the exact PR base SHA');
    console.log('PASS: matched startup CPU profiling is gated to PRs with a base SHA');
  }

  // Popup phase attribution and cold-document timing are separate profiles; run only their owned test.
  {
    const workflow = fs.readFileSync(path.join(root, '.github/workflows/browser-e2e-performance.yml'), 'utf8');
    const phaseStart = workflow.indexOf('  popup-startup-phase-profile:');
    const coldStart = workflow.indexOf('  popup-startup-profile:', phaseStart);
    const featureStart = workflow.indexOf('  feature-specific-content-bundle-profile:', coldStart);
    assert(phaseStart >= 0 && coldStart > phaseStart && featureStart > coldStart,
      'popup startup profile jobs must remain separately identifiable');
    const phaseJob = workflow.slice(phaseStart, coldStart);
    const coldJob = workflow.slice(coldStart, featureStart);
    assert(phaseJob.includes('--grep "profile popup startup phases"'),
      'phase attribution job must run only its phase-profile test');
    assert(coldJob.includes('--grep "profile popup cold-document startup and primary UI readiness"'),
      'cold-document job must run only its cold-document timing test');
    console.log('PASS: popup startup jobs run disjoint profile tests');
  }


  // Interleaved partial samples must be tied to the exact baseline and candidate commits.
  {
    const workflow = fs.readFileSync(path.join(root, '.github/workflows/browser-e2e-performance.yml'), 'utf8');
    const performanceSpec = fs.readFileSync(path.join(root, 'tests/browser/performance.spec.js'), 'utf8');
    const performanceBatchSpec = fs.readFileSync(path.join(root, 'tests/browser/performance-batch.spec.js'), 'utf8');
    const focusedRegressionWorkflow = fs.readFileSync(path.join(root, '.github/workflows/browser-e2e-focused-regressions.yml'), 'utf8');
    assert(workflow.includes('BLB_PERF_BASELINE_SHA="$(git -C "$RUNNER_TEMP/blb-baseline" rev-parse HEAD)"'),
      'performance checkpoint must capture the exact baseline commit');
    assert(workflow.includes('BLB_PERF_CANDIDATE_SHA="$GITHUB_SHA"'),
      'performance checkpoint must capture the exact candidate commit');
    assert(workflow.includes('record.baselineSha === baselineSha && record.candidateSha === candidateSha'),
      'partial performance samples must match both expected commit SHAs before reuse');
    assert(performanceSpec.includes('baselineSha:process.env.BLB_PERF_BASELINE_SHA') &&
      performanceSpec.includes('candidateSha:process.env.BLB_PERF_CANDIDATE_SHA'),
      'interleaved performance samples must persist their baseline and candidate commit identities');
    assert(performanceBatchSpec.includes('record.baselineSha !== baselineSha || record.candidateSha !== candidateSha') &&
      performanceBatchSpec.includes('baselineSha, candidateSha, handoffMs: result.handoffMs'),
      'batched performance samples must discard stale commit pairs and persist exact baseline/candidate SHAs');
    assert(performanceBatchSpec.includes('test.skip(true, \'Performance comparison requires the dedicated benchmark workflow\')'),
      'the performance-only test must remain discoverable but skip outside its dedicated workflow');
    assert(focusedRegressionWorkflow.includes('BLB_PERF_BASELINE_SHA="$(git -C "$RUNNER_TEMP/blb-baseline" rev-parse HEAD)"') &&
      focusedRegressionWorkflow.includes('BLB_PERF_CANDIDATE_SHA="$(git rev-parse HEAD)"') &&
      focusedRegressionWorkflow.includes('record.baselineSha !== baselineSha || record.candidateSha !== candidateSha'),
      'focused selection samples must be filtered to the exact baseline/candidate commit pair');
    console.log('PASS: all resumable performance samples are scoped to exact baseline/candidate SHAs');
  }

  console.log('All CI routing selector contract checks passed.');
} catch (error) {
  console.error('FAIL: CI routing selector contract checks:', error.stack || error.message);
  process.exitCode = 1;
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}
