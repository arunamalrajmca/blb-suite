class ProgressReporter {
  // Playwright captures fixture stdout and only forwards it through reporter hooks.
  // Surface the guarded-entry diagnostics while keeping unrelated browser output quiet.
  onStdOut(chunk) {
    const output = chunk.toString();
    if (output.includes('BLB_CHROME_') || output.includes('BLB_FIXTURE_PROFILE') || output.includes('BLB_FRESH_TOGGLE_')) {
      process.stdout.write(output);
    }
  }

  onBegin(config, suite) {
    this.total = suite.allTests().length;
    this.aggregateProgress = process.env.BLB_PERF_AGGREGATE_PROGRESS === '1';
    this.started = 0;
    this.completed = 0;
    this.startedTestIds = new Set();
    this.completedTestIds = new Set();
    this.runningTestIds = new Set();
    this.testIndexes = new Map(suite.allTests().map((test, index) => [test.id, index + 1]));
    this.passed = 0;
    this.failed = 0;
    this.skipped = 0;
    this.other = 0;
    if (!this.aggregateProgress) console.log(`Running ${this.total} tests`);
  }

  onTestBegin(test) {
    this.startedTestIds.add(test.id);
    this.started = this.startedTestIds.size;
    this.runningTestIds.add(test.id);
    if (!this.aggregateProgress) {
      const title = test.titlePath().filter(Boolean).join(' › ');
      const testIndex = this.testIndexes.get(test.id) || 0;
      const serial = `${String(testIndex).padStart(String(this.total).length, '0')}/${this.total}`;
      const completed = `${String(this.completed).padStart(String(this.total).length, '0')}/${this.total}`;
      console.log(
        `\n… [${serial}] START ${title} | completed ${completed} | running ${this.runningTestIds.size} | passed ${this.passed} | failed ${this.failed} | skipped ${this.skipped}`
      );
    }
  }

  onTestEnd(test, result) {
    const status = result.status;
    const passed = status === 'passed';
    const failed = status === 'failed' || status === 'timedOut';
    const willRetry = failed && result.retry < test.retries;
    this.runningTestIds.delete(test.id);
    if (!willRetry && !this.completedTestIds.has(test.id)) {
      this.completedTestIds.add(test.id);
      this.completed += 1;
    }
    if (passed) this.passed += 1;
    else if (failed && !willRetry) this.failed += 1;
    else if (status === 'skipped') this.skipped += 1;
    else if (!willRetry) this.other += 1;
    const symbol = passed ? '✓' : failed ? (willRetry ? '↻' : '✘') : status === 'skipped' ? '－' : '•';
    const color = passed ? '\u001b[32m' : failed ? (willRetry ? '\u001b[33m' : '\u001b[31m') : '\u001b[90m';
    const reset = '\u001b[0m';
    const statusText = willRetry ? 'RETRY FAILED' : status.toUpperCase();
    // Resolve the test's stable suite index rather than using the number of
    // tests that have started: parallel workers complete out of order.
    const testIndex = this.testIndexes.get(test.id) || 0;
    if (!this.aggregateProgress) {
      const serial = `${String(testIndex).padStart(String(this.total).length, '0')}/${this.total}`;
      const completed = `${String(this.completed).padStart(String(this.total).length, '0')}/${this.total}`;
      console.log(
        `${color}${symbol} [${serial}] ${statusText} (attempt ${result.retry + 1}/${test.retries + 1}, ${(result.duration / 1000).toFixed(1)}s) | completed ${completed} | running ${this.runningTestIds.size} | passed ${this.passed} | failed ${this.failed} | skipped ${this.skipped}${reset}`
      );
    }

    if (!failed) {
      return;
    }

    const errors = Array.isArray(result.errors) ? result.errors : [];
    if (result.error && !errors.includes(result.error)) {
      errors.unshift(result.error);
    }

    if (errors.length === 0) {
      console.log('  Failure details unavailable in Playwright result.');
      return;
    }

    errors.forEach((error, index) => {
      console.log(`  Error ${index + 1}:`);
      if (error.message) {
        console.log(error.message.split('\n').map(line => `    ${line}`).join('\n'));
      }
      if (error.stack && error.stack !== error.message) {
        console.log(error.stack.split('\n').map(line => `    ${line}`).join('\n'));
      }
      if (error.snippet) {
        console.log(error.snippet.split('\n').map(line => `    ${line}`).join('\n'));
      }
      if (!error.message && !error.stack && !error.snippet) {
        console.log(`    ${JSON.stringify(error, null, 2)}`);
      }
    });
  }

  onEnd(result) {
    const hasFailures = this.failed > 0 || result.status !== 'passed';
    const color = hasFailures ? '\u001b[31m' : '\u001b[32m';
    const reset = '\u001b[0m';
    const summary = [
      `${this.passed} passed`,
      `${this.failed} failed`,
      `${this.skipped} skipped`,
      ...(this.other ? [`${this.other} other`] : [])
    ].join(', ');
    if (!this.aggregateProgress) console.log(`\n${color}Test summary: ${this.completed}/${this.total} completed — ${summary}${reset}`);
    if (!this.aggregateProgress && this.completed < this.total) {
      console.log(`Run ended before all tests completed (runner status: ${result.status.toUpperCase()}).`);
    }
  }
}

module.exports = ProgressReporter;
