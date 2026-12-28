// Diagnostic counter in the isolated world: background activation uses this to avoid
// re-evaluating the classic-script bundle while a document's first injection is
// still initializing. A second evaluation would redeclare top-level lexical bindings.
globalThis.__blbSuiteContentBundleEvaluationCountV1 =
  Number(globalThis.__blbSuiteContentBundleEvaluationCountV1 || 0) + 1;

/* Shared, named patterns and constants for the BLB Suite extension.
 * Load this file before background.js, content.js, or popup.js.
 * Use factories for RegExp values so stateful flags never leak lastIndex
 * between independent operations.
 */
const BLB_SENSITIVE_SITE_URL_KEYWORDS = Object.freeze([
  'payments', 'hospital', 'healthcare', 'medical', 'mychart', 'clinic', 'pharmacy', 'prescription',
  'diagnosis', 'treatment', 'medical-record', 'dental', 'surgery', 'therapy',
  'laboratory', 'lab', 'insurance', 'insurer', 'insurance-claim', 'policies',
  'claim', 'claims', 'premium', 'beneficiary', 'coverage', 'reimbursement',
  'banking', 'banker', 'credit', 'credit-card', 'credit-union', 'mortgage',
  'financial', 'finance', 'tax', 'investment', 'wallet', 'billing', 'invoice',
  'transaction', 'transfer', 'deposit', 'withdrawal', 'confidential',
  'personal-data', 'attorney', 'legal', 'lawsuit'
]);
const BLB_SENSITIVE_SITE_URL_KEYWORD_PATTERNS = Object.freeze(
  BLB_SENSITIVE_SITE_URL_KEYWORDS.map(keyword => {
    const keywordPattern = keyword.replace(/-/g, '[- ]');
    return new RegExp('(?:^|[^a-z0-9])' + keywordPattern + '(?:$|[^a-z0-9])', 'i');
  })
);
const BLB_SENSITIVE_SITE_URL_KEYWORD_PATTERN = new RegExp(
  '(?:^|[^a-z0-9])(?:' +
    BLB_SENSITIVE_SITE_URL_KEYWORDS.map(keyword => keyword.replace(/-/g, '[- ]')).join('|') +
  ')(?:$|[^a-z0-9])',
  'i'
);
const BLB_SENSITIVE_SITE_DOMAIN_SUFFIXES = Object.freeze([
  'bank', 'bank.in', 'insurance', 'gov', 'gov.in', 'gov.scot', 'gov.wales',
  'chase.com', 'citi.com', 'bankofamerica.com', 'wellsfargo.com',
  'capitalone.com', 'discover.com', 'americanexpress.com',
  'hdfcbank.com', 'icicibank.com', 'sbi.co.in', 'axisbank.com', 'kotak.com',
  'mychart.com', 'mayoclinic.org', 'clevelandclinic.org', 'hopkinsmedicine.org',
  'massgeneralbrigham.org', 'uclahealth.org', 'kp.org', 'apollohospitals.com',
  'unitedhealthcare.com', 'uhc.com', 'aetna.com', 'cigna.com', 'humana.com',
  'anthem.com', 'bcbs.com', 'geico.com', 'progressive.com', 'statefarm.com',
  'allstate.com', 'licindia.in', 'policybazaar.com', 'healthcare.gov', 'accounts.google.com', 'chrome.google.com', 'chromewebstore.google.com', 'github.com',
  'cameo.com', 'imdb.com', 'sensibull.com', 'zerodha.com', 'tradingview.com',
  'services.google.com', 'myaccount.google.com',
  'translate.google.com', 'maps.google.com', 'earth.google.com', 'photos.google.com', 'console.cloud.google.com', 'cloud.google.com', 'developers.google.com', 'ads.google.com', 'admin.google.com', 'workspace.google.com', 'support.google.com', 'tagmanager.google.com', 'payments.google.com', 'pay.google.com', 'wallet.google.com', 'passwords.google.com', 'families.google.com',
  'amazon.com', 'amazon.in', 'paypal.com', 'flipkart.com',
  // Advertising and ad-delivery hosts are excluded from KJV Scripture Tools;
  // this is a feature/popup exclusion only and never blocks network requests.
  'irctc.co.in',
  'doubleclick.net', 'googlesyndication.com', 'googleadservices.com',
  'googletagservices.com', 'adservice.google.com', 'amazon-adsystem.com',
  'adnxs.com', 'adsrvr.org', 'criteo.com', 'taboola.com', 'outbrain.com'
]);
// Hostname suffix checks use a Set plus the hostname's dot boundaries rather
// than scanning every curated domain for every ordinary page activation.
const BLB_SENSITIVE_SITE_DOMAIN_SUFFIX_SET = new Set(BLB_SENSITIVE_SITE_DOMAIN_SUFFIXES);

// Trusted Bible-related hosts bypass URL-path/query keyword suppression.
// Curated sensitive-hostname rules remain intact.
const BLB_TRUSTED_HOSTNAME_PREFIX_KEYWORDS = Object.freeze(["bible","church","grace","faith","midacts","bapti","gospel","jesus","christ","lord","salvation","peace","apost","jehovah","scripture","biblical","ministry","disciple","messiah","calvary","chapel"]);
const BLB_TRUSTED_BOOK_HOSTNAME_KEYWORDS = Object.freeze(["1-chr","1-chronicles","1-co","1-cor","1-corinthians","1-jhn","1-jn","1-john","1-kgs","1-ki","1-kings","1-pet","1-peter","1-pt","1-sa","1-sam","1-samuel","1-th","1-thes","1-thess","1-thessalonians","1-ti","1-tim","1-timothy","1ch","1chr","1co","1cor","1jn","1jo","1kgs","1ki","1pe","1pet","1sa","1sam","1th","1thess","1ti","1tim","2-chr","2-chronicles","2-co","2-cor","2-corinthians","2-jhn","2-jn","2-john","2-kgs","2-ki","2-kings","2-pet","2-peter","2-pt","2-sa","2-sam","2-samuel","2-th","2-thes","2-thess","2-thessalonians","2-ti","2-tim","2-timothy","2ch","2chr","2co","2cor","2jn","2jo","2kgs","2ki","2pe","2pet","2sa","2sam","2th","2thess","2ti","2tim","3-jhn","3-jn","3-john","3jn","3jo","act","acts","amo","amos","col","colossians","dan","daniel","deu","deut","deuteronomy","ecc","eccl","ecclesiastes","eph","ephesians","est","esth","esther","exo","exod","exodus","eze","ezek","ezekiel","ezr","ezra","gal","galatians","gen","genesis","hab","habakkuk","hag","haggai","heb","hebrews","hos","hosea","isa","isaiah","james","jas","jde","jdg","jer","jeremiah","jhn","job","joe","joel","john","jon","jonah","jos","josh","joshua","jud","jude","judg","judges","lam","lamentations","lev","leviticus","luk","luke","mal","malachi","mar","mark","mat","matt","matthew","mic","micah","nah","nahum","neh","nehemiah","num","numbers","oba","obad","obadiah","phil","philemon","philippians","phl","phlm","phm","php","pro","prov","proverbs","psa","psalm","psalms","pss","rev","revelation","rom","romans","rth","rut","ruth","sng","sol","song","song-of-solomon","tit","titus","zec","zech","zechariah","zep","zeph","zephaniah"]);
const BLB_TRUSTED_HOSTNAME_KEYWORDS = Object.freeze([...BLB_TRUSTED_HOSTNAME_PREFIX_KEYWORDS, ...BLB_TRUSTED_BOOK_HOSTNAME_KEYWORDS]);
function isTrustedBibleRelatedHostname(value) {
  let host = String(value || '').trim().toLowerCase();

  // Match complete hostname tokens (including hyphenated aliases), never arbitrary substrings.
  // This prevents short book aliases such as `job` or `act` matching `jobs` or `contact`.
  // Preserve intentional broad matching for Christian/Bible-related terms such as
  // christ -> Christian and apost -> apostolic. Book names and aliases use
  // complete hostname tokens to avoid collisions with ordinary words.
  return BLB_TRUSTED_HOSTNAME_PREFIX_KEYWORDS.some(keyword => host.includes(keyword)) ||
    BLB_TRUSTED_BOOK_HOSTNAME_KEYWORDS.some(keyword =>
      new RegExp('(?:^|[.-])' + keyword + '(?:$|[.-])', 'i').test(host)
    );
}
// A one-entry cache avoids repeating URL parsing for the same document URL
// across independent startup feature gates. Exact-key comparison means a URL
// change is always reclassified; memory use remains constant.
let lastSensitiveSiteUrlInput = null;
let lastSensitiveSiteUrlResult = false;

globalThis.BLBShared = Object.freeze({
  hostnames: Object.freeze({
    blb: 'blueletterbible.org',
    blbWww: 'www.blueletterbible.org',
    blbCom: 'blueletterbible.com',
    blbWwwCom: 'www.blueletterbible.com'
  }),
  urls: Object.freeze({
    blbOrigin: 'https://www.blueletterbible.org',
    blbHome: 'https://www.blueletterbible.org/',
    blbSearch: 'https://www.blueletterbible.org/search/search.cfm'
  }),
  // URL keywords intentionally favor broad suppression on potentially sensitive pages.
  // Keep this list centralized so URL classification can be extended without
  // adding another inline regular expression.
  sensitiveSiteUrlKeywords: BLB_SENSITIVE_SITE_URL_KEYWORDS,
  trustedHostnameKeywords: BLB_TRUSTED_HOSTNAME_KEYWORDS,
  isTrustedBibleRelatedHostname,
  sensitiveSiteUrlKeywordPatterns: BLB_SENSITIVE_SITE_URL_KEYWORD_PATTERNS,
  sensitiveSiteUrlKeywordPattern: BLB_SENSITIVE_SITE_URL_KEYWORD_PATTERN,
  // Curated domain suffixes cover providers whose hostnames do not reveal
  // their category (for example chase.com). This reviewed seed list is not a
  // complete global directory; expand it only with targeted tests. It is static:
  // no browsing, network requests, or classification work occurs at runtime.
  sensitiveSiteDomainSuffixes: BLB_SENSITIVE_SITE_DOMAIN_SUFFIXES,
  isSensitiveSiteHostname(value) {
    let host = String(value || '').trim().toLowerCase().replace(/\.$/, '');
    try {
      if (/^[a-z][a-z\d+.-]*:\/\//i.test(host)) host = new URL(host).hostname.toLowerCase().replace(/\.$/, '');
    } catch (_) {}
    if (host.startsWith('www.')) host = host.slice(4);
    if (!host || host === 'localhost' || /^127(?:\.\d{1,3}){3}$/.test(host)) return false;
    // Russian country-code domains are treated as sensitive by policy.
    if (host === 'ru' || host.endsWith('.ru')) return true;
    if (BLB_SENSITIVE_SITE_DOMAIN_SUFFIX_SET.has(host)) return true;
    let dot = -1;
    while ((dot = host.indexOf('.', dot + 1)) !== -1) {
      if (BLB_SENSITIVE_SITE_DOMAIN_SUFFIX_SET.has(host.slice(dot + 1))) return true;
    }
    if (/(?:^|\.)gov(?:\.[a-z]{2})+$/i.test(host)) return true;
    return /(?:^|[.-])(?:bank|banking|banker|credit.?union|hospital|hospitals|health|healthcare|clinic|medical|patient|mychart|insurance|insurer|assurance|claims)(?:[.-]|$)/i.test(host);
  },
  isSensitiveSiteUrl(value) {
    const raw = String(value || '').trim();
    // Most startup callers classify the same document URL independently. Keep
    // only the last exact input/result so repeated checks avoid reparsing while
    // navigations and SPA URL changes are always reclassified.
    if (raw === lastSensitiveSiteUrlInput) return lastSensitiveSiteUrlResult;
    const result = (() => {
      // Parse a changed URL once, then reuse it for trusted-host and URL
      // classification. Startup feature gates commonly call this function
      // independently, so avoid duplicate URL construction on each new URL.
      let url = null;
      try { url = new URL(raw); } catch (_) {}
      // Trusted hosts bypass sensitive URL path/query keywords.
      const trustedHost = Boolean(url && isTrustedBibleRelatedHostname(url.hostname));
      if (!trustedHost && /tamil|tamizh/i.test(raw)) return true;
      // Browser extension-management pages are intentionally excluded from the sensitive-site list.
      // Other browser-internal pages remain restricted.
      if (/^(?:chrome|brave):\/\/extensions(?:[/?#]|$)/i.test(raw)) return false;
      if (/^(?:chrome|brave):\/\//i.test(raw)) return true;
      if (!url) return this.isSensitiveSiteHostname(raw);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        return this.isSensitiveSiteHostname(url.hostname);
      }
      // Classify only the host, path, and decoded query parameters. URL fragments
      // are client-side state and often contain opaque/base64 application payloads;
      // scanning them creates false positives on ordinary Google Search pages.
      const searchableParts = [url.hostname, url.pathname, ...Array.from(url.searchParams.values())];
      const containsSensitiveKeyword = !trustedHost && searchableParts.some(part => {
        const normalized = String(part || '').toLowerCase().replace(/%[0-9a-f]{2}/gi, ' ');
        return this.sensitiveSiteUrlKeywordPattern.test(normalized);
      });
      return containsSensitiveKeyword || this.isSensitiveSiteHostname(url.hostname);
    })();
    lastSensitiveSiteUrlInput = raw;
    lastSensitiveSiteUrlResult = result;
    return result;
  },
  regex: Object.freeze({
    // Shared text normalization and search syntax.
    whitespace: () => /\s+/g,
    booleanOperatorWords: () => /\b(?:and|or|not)\b/gi
  })
});
