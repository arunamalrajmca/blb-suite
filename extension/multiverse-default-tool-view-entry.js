// Keep BLB's passive MultiVerse Tool View default available when the
// extension master switch is OFF without loading the full feature bundle.
// The full bundle may later initialize the same module; its initializer is
// idempotent and replaces this passive instance with the enabled handlers.
globalThis.BLBMultiVerseToolViewModule?.initialize({
  BLB_HOSTNAME: 'blueletterbible.org',
  isSuiteEnabledNow: () => false,
  isModifiedLinkActivation: () => true,
  safeRuntimeSendMessage: async () => undefined
});
