'use strict';

const {test, expect} = require('./fixtures');
const {waitForBlbTabPath} = require('./extension-test-helpers');

// This spec is selected explicitly by --test-match in the dedicated workflow.

const scenarios = [
  // Use a known English Christian site: generic/demo hosts can be hidden by
  // the popup's language classifier, which is unrelated to fresh-toggle
  // activation and would make this harness assert the wrong behavior.
  {host:'gracelifebiblechurch.com', url:'https://gracelifebiblechurch.com/the-art-of-spiritual-bodybuilding-learning-to-be-kindly-affectionate/'},
  {host:'supplyofgrace.com', url:'https://www.supplyofgrace.com/'}
];

async function clearSiteChoices(extensionWorker, host) {
  await extensionWorker.evaluate(async ({host}) => {
    const data = await chrome.storage.local.get({
      pageSelectionButtonSites:{},
      doubleClickBlbSites:{}
    });
    const pageSites = {...data.pageSelectionButtonSites};