'use strict';

const fs = require('node:fs');
const path = require('node:path');
const input = process.argv[2] || path.join(process.env.RUNNER_TEMP || process.cwd(), 'blb-ci-checkpoints/holy-spirit-250-point-live/holy-spirit-250-point-live-results.jsonl');
const outputDir = process.argv[3] || 'artifacts';
fs.mkdirSync(outputDir, { recursive:true });
const latest = new Map();
if (fs.existsSync(input)) {
  for (const [index, line] of fs.readFileSync(input, 'utf8').split(/\r?\n/).entries()) {
    if (!line.trim()) continue;
    try { const row = JSON.parse(line); const n = Number(row.sourcePoint); if (Number.isInteger(n) && n >= 1 && n <= 250) latest.set(n, row); }
    catch (error) { process.stderr.write('Ignoring malformed checkpoint line ' + (index + 1) + ': ' + error.message + '\n'); }
  }
}
const csvCell = value => '"' + String(value ?? '').replace(/"/g, '""') + '"';
const rows = Array.from({length:250}, (_, index) => {
  const sourcePoint = index + 1; const record = latest.get(sourcePoint);
  const status = !record ? 'UNRESOLVED' : record.status === 'passed' ? 'PASS' : record.status === 'passed-no-searchable-KJV-residual' ? 'PASS — NO SEARCHABLE KJV RESIDUAL' : record.status === 'failed' ? 'FAIL' : 'UNRESOLVED';
  const error = record?.error || '';
  const outcome = !record ? 'No checkpoint result recorded' : /Non-KJV or non-verbatim/.test(error) ? 'KJV-only/verbatim validation rejected phrase' : /BLB Criteria Search navigations failed/.test(error) ? 'BLB navigation/result capture failure' : status.startsWith('PASS —') ? 'References extracted; no searchable KJV residual' : status === 'PASS' ? 'KJV phrase validation and live BLB search completed' : error || 'No terminal result recorded';
  const elapsedMs = !record ? null : Number.isFinite(record.elapsedMs) ? record.elapsedMs : Number.isFinite(record.elapsedSeconds) ? Math.round(record.elapsedSeconds * 1000) : null;
  return {sourcePoint,status,outcome,elapsedMs,elapsedSeconds:elapsedMs === null ? null : Number((elapsedMs / 1000).toFixed(3)),referenceCount:record?.referenceCount ?? null,candidateCount:record?.candidateCount ?? null,phraseCount:Array.isArray(record?.phrases) ? record.phrases.length : null,sourceText:record?.sourceText || '',error,completedAt:record?.completedAt || ''};
});
const counts = {total:250,pass:rows.filter(r=>r.status==='PASS').length,passNoSearchableResidual:rows.filter(r=>r.status.startsWith('PASS —')).length,fail:rows.filter(r=>r.status==='FAIL').length,unresolved:rows.filter(r=>r.status==='UNRESOLVED').length};
const headers = ['sourcePoint','status','outcome','elapsedMs','elapsedSeconds','referenceCount','candidateCount','phraseCount','sourceText','error','completedAt'];
const csv = [headers.map(csvCell).join(','), ...rows.map(row=>headers.map(key=>csvCell(row[key])).join(','))].join('\n') + '\n';
const md = ['# Holy Spirit 250-point live BLB validation','', '**Summary:** '+counts.pass+' PASS; '+counts.passNoSearchableResidual+' PASS — no searchable KJV residual; '+counts.fail+' FAIL; '+counts.unresolved+' UNRESOLVED.','', '| Point | Status | Outcome | Duration (ms) | Refs | Candidates | Phrases |','|---:|---|---|---:|---:|---:|---:|', ...rows.map(r=>'| '+String(r.sourcePoint).padStart(3,'0')+' | '+r.status+' | '+String(r.outcome).replace(/\|/g,'\\|')+' | '+(r.elapsedMs ?? '—')+' | '+(r.referenceCount ?? '—')+' | '+(r.candidateCount ?? '—')+' | '+(r.phraseCount ?? '—')+' |'),''].join('\n');
fs.writeFileSync(path.join(outputDir,'holy-spirit-250-point-live-summary.json'),JSON.stringify({counts,rows},null,2)+'\n');
fs.writeFileSync(path.join(outputDir,'holy-spirit-250-point-live-summary.csv'),csv);
fs.writeFileSync(path.join(outputDir,'holy-spirit-250-point-live-summary.md'),md);
process.stdout.write('\n'+md+'\nHOLY_SPIRIT_250_FINAL_COUNTS '+JSON.stringify(counts)+'\n');
if (counts.unresolved > 0 || counts.fail > 0) process.exitCode = 1;
