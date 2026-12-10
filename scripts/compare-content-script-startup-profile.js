#!/usr/bin/env node
/**
 * Summarize matched renderer CPU profiles for baseline/candidate.
 * Sampling is approximate; this reports evidence without hiding the raw data.
 */
const fs = require('node:fs');
const [baselinePath, candidatePath] = process.argv.slice(2);
if (!baselinePath || !candidatePath) {
  throw new Error('Usage: node scripts/compare-content-script-startup-profile.js <baseline.jsonl> <candidate.jsonl>');
}
function read(file) {
  const rows = fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).map(JSON.parse);
  if (rows.length < 11) throw new Error(`${file} must contain at least 11 samples; found ${rows.length}`);
  for (const [index, row] of rows.entries()) {
    if (row.sample !== index + 1 ||
        !Number.isFinite(row.sampledExtensionCpuMs) ||
        !Number.isFinite(row.elapsedMs)) {
      throw new Error(`${file} has an invalid sample at row ${index + 1}`);
    }
  }
  return rows;
}
const median = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const baseline = read(baselinePath);
const candidate = read(candidatePath);
if (baseline.length !== candidate.length) {
  throw new Error(`Matched profiles must have equal sample counts; baseline=${baseline.length}, candidate=${candidate.length}`);
}
const baselineMedian = median(baseline.map(row => row.sampledExtensionCpuMs));
const candidateMedian = median(candidate.map(row => row.sampledExtensionCpuMs));
const changePct = baselineMedian === 0 ? null : (candidateMedian - baselineMedian) / baselineMedian * 100;
const fmt = value => value.toFixed(3);
console.log('## Matched content-script startup CPU');
console.log('');
console.log(`Matched activations per variant: ${baseline.length}`);
console.log('');
console.log('| Measure | Exact PR-base baseline | Optimized candidate |');
console.log('|---|---:|---:|');
console.log(`| Median sampled extension CPU (ms) | ${fmt(baselineMedian)} | ${fmt(candidateMedian)} |`);
console.log(`| Median activation elapsed (ms) | ${fmt(median(baseline.map(row => row.elapsedMs)))} | ${fmt(median(candidate.map(row => row.elapsedMs)))} |`);
console.log('');
console.log(changePct === null
  ? 'Sampled CPU percentage change unavailable because the baseline median is zero.'
  : `Candidate sampled extension CPU change: ${changePct >= 0 ? '+' : ''}${changePct.toFixed(1)}% (${changePct < 0 ? 'lower is better' : 'higher is worse'}).`);
console.log('');
console.log('Per-file totals are available in the uploaded raw JSONL profiles. Sampling estimates are noisy and should be interpreted alongside the complete profile and behavior checks.');
