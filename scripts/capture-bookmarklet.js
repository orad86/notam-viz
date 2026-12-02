// Bookmarklet source: run it on https://aeroinfo.iaa.gov.il/Notams in your
// own browser, after the page has loaded. It expands every entry and downloads
// the page text as iaa-notams-YYYYMMDD-HHMM.txt, which
// `npm run import:manual` (no argument) picks up from ~/Downloads.
//
// It keys on the page text, not on DOM selectors: a collapsed entry shows a
// "▼" toggle and the list ends with "Total number of Notams: N", the same
// contract src/lib/server/manual-import.ts validates.
//
// `npm run bookmarklet` prints the javascript: URL to paste as a bookmark.
// Keep comments on their own lines and end statements with semicolons.
(async () => {
  const COLLAPSED = '▼';
  const TOTAL = 'Total number of Notams:';
  const TIMEOUT_MS = 30000;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  const collapsedToggles = () => {
    const out = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (n.nodeValue.trim() === COLLAPSED && n.parentElement) out.push(n.parentElement);
    }
    return out;
  };

  if (!document.body.innerText.includes(TOTAL)) {
    alert('NOTAM capture: this does not look like the loaded Notams page (no "' + TOTAL + '"). Wait for it to load and try again.');
    return;
  }

  const deadline = Date.now() + TIMEOUT_MS;
  let toggles = collapsedToggles();
  while (toggles.length > 0 && Date.now() < deadline) {
    for (const el of toggles) {
      el.click();
      await sleep(50);
    }
    await sleep(500);
    toggles = collapsedToggles();
  }
  if (toggles.length > 0) {
    alert('NOTAM capture: ' + toggles.length + ' entries would not expand. Nothing saved.');
    return;
  }

  const text = document.body.innerText;
  const pad = (v) => String(v).padStart(2, '0');
  const d = new Date();
  const stamp = '' + d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + '-' + pad(d.getHours()) + pad(d.getMinutes());
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
  a.download = 'iaa-notams-' + stamp + '.txt';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
})();
