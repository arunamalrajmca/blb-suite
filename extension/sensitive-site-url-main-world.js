// Minimal MAIN-world URL safety gate for the persistent click guard.
// Policy inputs mirror regex-patterns.js; parity is covered by browser tests.
(() => {
  if (typeof globalThis.__blbIsSensitiveSiteUrlMainWorldV1 === 'function') return;
  const keywords = ["payments","hospital","healthcare","medical","mychart","clinic","pharmacy","prescription","diagnosis","treatment","medical-record","dental","surgery","therapy","laboratory","lab","insurance","insurer","insurance-claim","policies","claim","claims","premium","beneficiary","coverage","reimbursement","banking","banker","credit","credit-card","credit-union","mortgage","financial","finance","tax","investment","wallet","billing","invoice","transaction","transfer","deposit","withdrawal","confidential","personal-data","attorney","legal","lawsuit"];
  const domainSuffixes = new Set(["bank","bank.in","insurance","gov","gov.in","gov.scot","gov.wales","chase.com","citi.com","bankofamerica.com","wellsfargo.com","capitalone.com","discover.com","americanexpress.com","hdfcbank.com","icicibank.com","sbi.co.in","axisbank.com","kotak.com","mychart.com","mayoclinic.org","clevelandclinic.org","hopkinsmedicine.org","massgeneralbrigham.org","uclahealth.org","kp.org","apollohospitals.com","unitedhealthcare.com","uhc.com","aetna.com","cigna.com","humana.com","anthem.com","bcbs.com","geico.com","progressive.com","statefarm.com","allstate.com","licindia.in","policybazaar.com","healthcare.gov","accounts.google.com","chrome.google.com","chromewebstore.google.com","github.com","cameo.com","imdb.com","sensibull.com","zerodha.com","tradingview.com","services.google.com","myaccount.google.com","translate.google.com","maps.google.com","earth.google.com","photos.google.com","console.cloud.google.com","cloud.google.com","developers.google.com","ads.google.com","admin.google.com","workspace.google.com","support.google.com","tagmanager.google.com","payments.google.com","pay.google.com","wallet.google.com","passwords.google.com","families.google.com","amazon.com","amazon.in","paypal.com","flipkart.com","irctc.co.in","doubleclick.net","googlesyndication.com","googleadservices.com","googletagservices.com","adservice.google.com","amazon-adsystem.com","adnxs.com","adsrvr.org","criteo.com","taboola.com","outbrain.com"]);
  const keywordPattern = new RegExp('(?:^|[^a-z0-9])(?:' +
    keywords.map(keyword => keyword.replace(/-/g, '[- ]')).join('|') +
    ')(?:$|[^a-z0-9])', 'i');
  const isSensitiveHostname = value => {
    let host = String(value || '').trim().toLowerCase().replace(/\.$/, '');
    try {
      if (/^[a-z][a-z\d+.-]*:\/\//i.test(host)) host = new URL(host).hostname.toLowerCase().replace(/\.$/, '');
    } catch (_) {}
    if (host.startsWith('www.')) host = host.slice(4);
    if (!host || host === 'localhost' || /^127(?:\.\d{1,3}){3}$/.test(host)) return false;
    if (host === 'ru' || host.endsWith('.ru')) return true;
    if (domainSuffixes.has(host)) return true;
    let dot = -1;
    while ((dot = host.indexOf('.', dot + 1)) !== -1) {
      if (domainSuffixes.has(host.slice(dot + 1))) return true;
    }
    if (/(?:^|\.)gov(?:\.[a-z]{2})+$/i.test(host)) return true;
    return /(?:^|[.-])(?:bank|banking|banker|credit.?union|hospital|hospitals|health|healthcare|clinic|medical|patient|mychart|insurance|insurer|assurance|claims)(?:[.-]|$)/i.test(host);
  };
  const isSensitiveUrl = value => {
    const raw = String(value || '').trim();
    if (/tamil|tamizh/i.test(raw)) return true;
    if (/^(?:chrome|brave):\/\/extensions(?:[/?#]|$)/i.test(raw)) return false;
    if (/^(?:chrome|brave):\/\//i.test(raw)) return true;
    try {
      const url = new URL(raw);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return isSensitiveHostname(raw);
      const parts = [url.hostname, url.pathname, ...Array.from(url.searchParams.values())];
      return parts.some(part => keywordPattern.test(String(part || '').toLowerCase().replace(/%[0-9a-f]{2}/gi, ' '))) ||
        isSensitiveHostname(url.hostname);
    } catch (_) {
      return isSensitiveHostname(raw);
    }
  };
  Object.defineProperty(globalThis, '__blbIsSensitiveSiteUrlMainWorldV1', {
    configurable:false, enumerable:false, writable:false, value:isSensitiveUrl
  });
})();
