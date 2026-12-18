'use strict';

const path = require('node:path');
const {buildGuardedEntryExtension} = require('./build-guarded-content-entry-experiment');

const root = path.resolve(__dirname, '../experiments/guarded-content-entry-prototype');
const variants = [
  {name:'ablation-background-reverted', options:{revertBackgroundMainWorldBootstrap:true}},
  {name:'ablation-popup-reverted', options:{revertPopupLanguageClassification:true}},
  {name:'ablation-both-reverted', options:{revertBackgroundMainWorldBootstrap:true, revertPopupLanguageClassification:true}}
];

for (const variant of variants) {
  const output = path.join(root, variant.name);
  const result = buildGuardedEntryExtension(output, variant.options);
  console.log(JSON.stringify({variant:variant.name, output:result.output, options:variant.options}));
}
