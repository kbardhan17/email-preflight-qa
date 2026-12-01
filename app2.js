/* ==========================================================================
   app.js - the UI. Reads the inputs, calls PreFlight.run(), draws results,
   the spam-risk card and the email preview.
   All user-supplied text (including code snippets) is inserted with
   textContent, never innerHTML, so pasted HTML can never run in this page.
   The preview uses a sandboxed iframe with scripts disabled.
   ========================================================================== */

(function () {
  'use strict';

  /* ---------- Sample emails ----------
     These are JS template literals, so the literal text ${offer} is written
     as \${offer}, otherwise JavaScript would try to interpolate it.
     Images are tiny inline SVGs so the samples work offline and preview nicely. */

  function placeholderImage(w, h, fill, label) {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + w + ' ' + h + '">' +
      '<rect width="' + w + '" height="' + h + '" fill="' + fill + '"/>' +
      '<text x="' + (w / 2) + '" y="' + (h / 2) + '" font-family="Arial" font-size="' + Math.round(h / 9) +
      '" fill="#6b7a99" text-anchor="middle">' + label + '</text></svg>';
    return 'data:image/svg+xml,' + encodeURIComponent(svg);
  }

  const IMG_HERO = placeholderImage(600, 300, '#cfd8e8', 'Hero image');
  const IMG_PRODUCT = placeholderImage(280, 280, '#e6dccb', 'Product image');
  const IMG_SPACER = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

  const SAMPLES = {
    broken: {
      subject: 'FLASH SALE!!! OPEN NOW FOR YOUR FREE GIFT - LIMITED TIME ONLY, ACT TODAY',
      html: `<html>
<head>
  <meta charset="utf-8">
  <title>Spring Sale</title>
</head>
<body style="margin:0;padding:0;background:#f4f4f4;">
<table width="600" align="center" cellpadding="0" cellspacing="0" style="background:#ffffff;">
  <tr>
    <td>
      <img src="https://cdn.example.com/spring/hero.jpg" width="600" height="300">
    </td>
  </tr>
  <tr>
    <td style="padding:24px;font-family:Arial,sans-serif;font-size:16px;color:#222;">
      <p>Hi {{Name}},</p>
      <p>FREE SHIPPING!!! Act now, {{ first_name }}. You are a winner and this is a limited time offer, 100% guaranteed with no obligation.</p>
      <p>Your %%company%% account in [[city]] has \${offer} off waiting. Use code *|COUPON|* at checkout.</p>
      <p>This one is fine, it has a fallback: Hi {{ nickname | default: "there" }}.</p>

      <p><a href="#">Click here</a> to claim your gift.</p>
      <p><a href="">Shop the sale</a></p>
      <p><a href="javascript:void(0)">See the collection</a></p>
      <p><a href="https://exa mple.com/deals">Read more</a></p>
      <p><a href="http://www.example.com/sale">Visit our store</a></p>
      <p><a href="https://www.example.com/shop/dresses?utm_source=newsletter&amp;utm_medium=email&amp;utm_campaign=spring_sale">Shop dresses</a></p>
      <p><a href="https://www.example.com/shop/shoes?utm_source=Newsletter&amp;utm_medium=email&amp;utm_campaign=springsale2026">Shop shoes</a></p>
      <p><a href="https://www.example.com/shop/bags">Shop bags</a></p>

      <img src="${IMG_PRODUCT}" width="280" height="280" alt="">
      <img src="${IMG_SPACER}" width="1" height="1" alt="">
      <img src="images/banner.png" width="600" alt="Spring banner">
      <img src="" width="120" alt="Brand logo">
    </td>
  </tr>
  <tr>
    <td style="padding:16px 24px;font-family:Arial,sans-serif;font-size:12px;color:#777;">
      Example Co., 123 Main Street, Springfield. Sent to {{ email | default: "you" }}.
    </td>
  </tr>
</table>
</body>
</html>`
    },

    clean: {
      subject: 'Your spring picks are ready',
      html: `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Your spring picks are ready</title>
</head>
<body style="margin:0;padding:0;background:#f4f4f4;">
<div style="display:none;max-height:0;overflow:hidden;">Fresh styles, handpicked for you.</div>
<table role="presentation" width="600" align="center" cellpadding="0" cellspacing="0" style="background:#ffffff;">
  <tr>
    <td>
      <img src="${IMG_HERO}" width="600" height="300" alt="Model wearing a light spring jacket in a sunlit park">
    </td>
  </tr>
  <tr>
    <td style="padding:24px;font-family:Arial,sans-serif;font-size:16px;color:#222;">
      <h1 style="font-size:24px;margin:0 0 12px;">Hi {{ first_name | default: "there" }},</h1>
      <p>We pulled together a few spring favorites we think you'll like. Take a look at the new jackets and sneakers.</p>

      <p><a href="https://www.example.com/shop/jackets?utm_source=newsletter&amp;utm_medium=email&amp;utm_campaign=spring_sale">Shop spring jackets</a></p>
      <p><a href="https://www.example.com/shop/sneakers?utm_source=newsletter&amp;utm_medium=email&amp;utm_campaign=spring_sale">Browse new sneakers</a></p>

      <img src="${IMG_PRODUCT}" width="280" height="280" alt="White leather sneaker with navy trim">
      <img src="${IMG_SPACER}" width="1" height="1" alt="">
    </td>
  </tr>
  <tr>
    <td style="padding:16px 24px;font-family:Arial,sans-serif;font-size:12px;color:#666;">
      Example Co., 123 Main Street, Springfield. You are receiving this because you subscribed.<br>
      <a href="https://www.example.com/preferences/unsubscribe">Unsubscribe</a> |
      <a href="https://www.example.com/privacy?utm_source=newsletter&amp;utm_medium=email&amp;utm_campaign=spring_sale">Privacy policy</a>
    </td>
  </tr>
</table>
</body>
</html>`
    }
  };

  /* ---------- Elements ---------- */

  const $ = function (id) { return document.getElementById(id); };

  const els = {
    subject: $('subject'),
    subjectCount: $('subject-count'),
    html: $('html-input'),
    results: $('results'),
    runBtn: $('run-btn'),
    loadBroken: $('load-broken'),
    loadClean: $('load-clean'),
    uploadBtn: $('upload-btn'),
    fileInput: $('file-input'),
    fileName: $('file-name'),
    tabResults: $('tab-results'),
    tabPreview: $('tab-preview'),
    paneResults: $('pane-results'),
    panePreview: $('pane-preview'),
    previewEmpty: $('preview-empty'),
    previewContent: $('preview-content'),
    pvSubject: $('pv-subject'),
    pvCount: $('pv-count'),
    pvInboxSubject: $('pv-inbox-subject'),
    pvInboxPre: $('pv-inbox-pre'),
    frame: $('pv-frame'),
    device: $('device'),
    devDesktop: $('dev-desktop'),
    devMobile: $('dev-mobile')
  };

  const MAX_FILE_BYTES = 5 * 1024 * 1024;

  /* ---------- Small DOM helper ---------- */

  function h(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  /* ---------- Tabs ---------- */

  function setTab(name) {
    const isResults = name === 'results';
    els.tabResults.setAttribute('aria-selected', String(isResults));
    els.tabPreview.setAttribute('aria-selected', String(!isResults));
    els.tabResults.tabIndex = isResults ? 0 : -1;
    els.tabPreview.tabIndex = isResults ? -1 : 0;
    els.paneResults.hidden = !isResults;
    els.panePreview.hidden = isResults;
    if (!isResults) fitFrame();
  }

  /* ---------- Rendering: verdict, spam, issues ---------- */

  // Static, trusted SVG strings (not user content).
  const ICONS = {
    'no-go':   '<svg viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="29" fill="none" stroke="currentColor" stroke-width="5"/><path d="M21 21l22 22M43 21L21 43" stroke="currentColor" stroke-width="5" stroke-linecap="round"/></svg>',
    'caution': '<svg viewBox="0 0 64 64" aria-hidden="true"><path d="M32 6L60 55H4z" fill="none" stroke="currentColor" stroke-width="5" stroke-linejoin="round"/><path d="M32 24v15" stroke="currentColor" stroke-width="5" stroke-linecap="round"/><circle cx="32" cy="46.5" r="3.2" fill="currentColor"/></svg>',
    'go':      '<svg viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="29" fill="none" stroke="currentColor" stroke-width="5"/><path d="M19 33l9 9 18-20" fill="none" stroke="currentColor" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/></svg>'
  };

  const BADGE_LABEL = { blocker: 'Error', warning: 'Warning', info: 'Recommendation' };

  const GROUPS = [
    { key: 'blocker', title: 'Errors',          note: 'Fix these before sending. Any error means NO-GO.' },
    { key: 'warning', title: 'Warnings',        note: 'Worth fixing. They do not block the send on their own.' },
    { key: 'info',    title: 'Recommendations', note: 'Make these changes to avoid being tagged as spam.' }
  ];

  function renderBanner(report, animate) {
    const v = report.verdict;
    const banner = h('div', 'verdict verdict--' + v.code + (animate ? ' is-new' : ''));

    const icon = h('div', 'verdict__icon');
    icon.innerHTML = ICONS[v.code];

    const body = h('div', 'verdict__body');
    body.append(
      h('h3', 'verdict__label', v.label),
      h('p', 'verdict__headline', v.headline),
      h('p', 'verdict__summary', report.summary)
    );

    banner.append(icon, body);
    return banner;
  }

  function renderSpam(spam) {
    const card = h('section', 'spam spam--' + spam.level);

    const head = h('div', 'spam__head');
    head.append(
      h('h3', 'section-title', 'Spam risk: ' + spam.label),
      h('span', 'spam__score', spam.score + ' / 100')
    );

    const meter = h('div', 'meter');
    meter.setAttribute('role', 'meter');
    meter.setAttribute('aria-valuemin', '0');
    meter.setAttribute('aria-valuemax', '100');
    meter.setAttribute('aria-valuenow', String(spam.score));
    meter.setAttribute('aria-label', 'Spam risk score');
    const fill = h('div', 'meter__fill');
    fill.style.width = Math.max(spam.score, 2) + '%';
    meter.append(fill);

    card.append(head, meter);

    if (spam.factors.length) {
      const list = h('ul', 'spam__list');
      spam.factors.forEach(function (f) {
        const li = h('li');
        li.append(h('span', 'spam__pts', '+' + f.points));
        const txt = h('span', null, f.label);
        if (f.detail) txt.append(h('span', 'spam__detail', f.detail));
        li.append(txt);
        list.append(li);
      });
      card.append(list);
    } else {
      card.append(h('p', 'section-note', 'No spam signals found.'));
    }

    const details = h('details', 'snapshot');
    details.append(h('summary', null, 'How spam risk is scored'));
    details.append(h('p', 'snapshot__text',
      'Mail providers judge messages on the words, formatting and links they contain. Each signal below adds points: 25 or more is medium risk, 50 or more is high. ' +
      'This is a guide, not a guarantee. Real filters also weigh your sender reputation and authentication (SPF, DKIM, DMARC), which cannot be checked from pasted HTML.'));
    const crit = h('ul', 'criteria');
    PreFlight.SPAM_CRITERIA.forEach(function (c) {
      crit.append(h('li', null, c.label + ': ' + c.points + ' points'));
    });
    details.append(crit);
    details.append(h('p', 'snapshot__text', 'Spam-trigger words and phrases we look for: ' + PreFlight.SPAM_TERMS.join(', ') + '.'));
    card.append(details);

    return card;
  }

  function renderIssue(issue) {
    const li = h('li', 'issue issue--' + issue.severity);

    const head = h('div', 'issue__head');
    head.append(
      h('span', 'badge badge--' + issue.severity, BADGE_LABEL[issue.severity]),
      h('h4', 'issue__message', issue.message)
    );
    li.append(head);

    if (issue.why) {
      const why = h('p', 'issue__why');
      why.append(h('strong', null, 'Why it matters: '), document.createTextNode(issue.why));
      li.append(why);
    }

    if (issue.snippet) {
      const pre = h('pre', 'issue__snippet');
      pre.append(h('code', null, issue.snippet));
      li.append(pre);
    }

    if (issue.fix) {
      const fix = h('p', 'issue__fix');
      fix.append(h('strong', null, 'Suggested fix: '), document.createTextNode(issue.fix));
      li.append(fix);
    }

    return li;
  }

  function renderSnapshot(report) {
    const stats = report.stats;
    const details = h('details', 'snapshot');
    details.append(h('summary', null, 'What the parser found'));

    const dl = h('dl');
    const rows = [
      ['Links (<a> tags)', String(stats.links)],
      ['Images (<img> tags)', String(stats.images)],
      ['<html> tag present', stats.hasHtmlTag ? 'Yes' : 'No'],
      ['lang attribute on <html>', stats.hasLang ? 'Yes' : 'No'],
      ['Subject length', stats.subjectLength + ' characters'],
      ['HTML size', stats.htmlChars.toLocaleString() + ' characters']
    ];
    if (report.liveResult) {
      rows.push(['Image addresses test-loaded', report.liveResult.checked + ' (' + report.liveResult.failed + ' failed)']);
    }
    rows.forEach(function (row) {
      dl.append(h('dt', null, row[0]), h('dd', null, row[1]));
    });

    details.append(dl);
    return details;
  }

  function renderReport(report, options) {
    options = options || {};
    els.results.replaceChildren();

    els.results.append(renderBanner(report, options.animate !== false));

    if (options.preview) {
      els.results.append(h('p', 'notice', 'Banner preview only. These counts are made up and no email was checked.'));
    }

    if (options.checkingImages) {
      els.results.append(h('p', 'notice', 'Checking that ' + report.liveImages.length + ' image address(es) actually load. Any that fail will be added as errors.'));
    }
    if (options.offline) {
      els.results.append(h('p', 'notice', 'You appear to be offline, so image addresses were not test-loaded.'));
    }

    if (report.ruleErrors && report.ruleErrors.length) {
      const ids = report.ruleErrors.map(function (e) { return e.ruleId; }).join(', ');
      els.results.append(h('p', 'notice notice--error', 'Some rules failed to run (' + ids + '). Check the browser console for details.'));
    }

    if (report.spam) els.results.append(renderSpam(report.spam));

    GROUPS.forEach(function (g) {
      const items = report.issues.filter(function (i) { return i.severity === g.key; });
      if (!items.length) return;

      const head = h('div', 'group-head');
      head.append(h('h3', 'section-title', g.title + ' (' + items.length + ')'), h('p', 'section-note', g.note));
      const list = h('ul', 'issues');
      items.forEach(function (issue) { list.append(renderIssue(issue)); });
      els.results.append(head, list);
    });

    if (!options.preview) els.results.append(renderSnapshot(report));
  }

  function renderMessage(title, text) {
    els.results.replaceChildren();
    const box = h('div', 'empty-state');
    box.append(h('p', 'empty-state__title', title), h('p', null, text));
    els.results.append(box);
  }

  /* ---------- Email preview ---------- */

  function fitFrame() {
    try {
      const d = els.frame.contentDocument;
      if (d && d.documentElement) {
        const height = Math.min(Math.max(d.documentElement.scrollHeight, 320), 900);
        els.frame.style.height = height + 'px';
      }
    } catch (e) { /* cross-origin: keep default height */ }
  }

  function renderPreview(html, subject, preheader) {
    const s = subject.trim();
    const limit = PreFlight.SUBJECT_LIMIT;

    els.pvSubject.textContent = s || '(no subject)';
    els.pvSubject.classList.toggle('is-empty', !s);

    els.pvCount.textContent = !s
      ? 'No subject line'
      : s.length + ' characters' + (s.length > limit ? ' (over ' + limit + ', may be cut off)' : ' (within ' + limit + ')');
    els.pvCount.className = 'chip' + (!s ? ' is-bad' : s.length > limit ? ' is-warn' : '');

    els.pvInboxSubject.textContent = s || '(no subject)';
    els.pvInboxPre.textContent = preheader || '';

    // Links are disabled so a click can't navigate the preview away.
    els.frame.srcdoc = html + '<style>a{pointer-events:none!important;cursor:default!important}</style>';

    els.previewEmpty.hidden = true;
    els.previewContent.hidden = false;
  }

  els.frame.addEventListener('load', fitFrame);

  function setDevice(mobile) {
    els.device.classList.toggle('is-mobile', mobile);
    els.devDesktop.setAttribute('aria-pressed', String(!mobile));
    els.devMobile.setAttribute('aria-pressed', String(mobile));
    setTimeout(fitFrame, 200);
  }

  /* ---------- Live image check ----------
     Tries to actually load each remote image in the browser. Slow responses
     (timeouts) count as "unknown", not as broken. */

  function checkImagesLive(list) {
    const TIMEOUT_MS = 8000;
    return Promise.all(list.map(function (item) {
      return new Promise(function (resolve) {
        const img = new Image();
        let done = false;
        let timer = null;
        const finish = function (ok) {
          if (done) return;
          done = true;
          clearTimeout(timer);
          resolve({ item: item, ok: ok });
        };
        timer = setTimeout(function () { finish(null); }, TIMEOUT_MS);
        img.onload = function () { finish(true); };
        img.onerror = function () { finish(false); };
        img.referrerPolicy = 'no-referrer';
        img.src = item.src;
      });
    })).then(function (results) {
      return {
        checked: results.length,
        failed: results.filter(function (r) { return r.ok === false; }).map(function (r) { return r.item; })
      };
    });
  }

  /* ---------- Actions ---------- */

  let runId = 0;

  function updateSubjectCount() {
    const n = els.subject.value.length;
    els.subjectCount.textContent = n + ' / ' + PreFlight.SUBJECT_LIMIT + ' characters';
    els.subjectCount.classList.toggle('is-over', n > PreFlight.SUBJECT_LIMIT);
  }

  function runPreflight() {
    const html = els.html.value;
    const subject = els.subject.value;

    if (!html.trim()) {
      renderMessage('Nothing to check yet', 'Paste your email HTML on the left, upload a .html file, or load one of the samples.');
      els.html.focus();
      return;
    }

    const myRun = ++runId;
    const report = PreFlight.run(html, subject);
    const online = navigator.onLine !== false;
    const willCheck = report.liveImages.length > 0 && online;

    renderReport(report, { checkingImages: willCheck, offline: report.liveImages.length > 0 && !online });
    renderPreview(html, subject, report.stats.preheader);

    if (willCheck) {
      checkImagesLive(report.liveImages).then(function (result) {
        if (myRun !== runId) return;   // a newer run replaced this one
        const before = report.verdict.code;
        report.liveResult = { checked: result.checked, failed: result.failed.length };
        if (result.failed.length) {
          PreFlight.addIssues(report, result.failed.map(PreFlight.imageLoadIssue));
        }
        renderReport(report, { animate: report.verdict.code !== before });
      });
    }
  }

  function loadSample(key) {
    els.subject.value = SAMPLES[key].subject;
    els.html.value = SAMPLES[key].html;
    els.fileName.textContent = '';
    updateSubjectCount();
    runPreflight();   // auto-run so the demo is one click. Remove this line to load without running.
  }

  /* ---------- File upload ---------- */

  function readFile(file) {
    if (!file) return;
    if (file.size > MAX_FILE_BYTES) {
      renderMessage('File is too large', 'Email HTML files over 5 MB are not supported here. Real email HTML is usually well under 200 KB.');
      setTab('results');
      return;
    }
    file.text().then(function (text) {
      els.html.value = text;
      els.fileName.textContent = file.name;
      els.fileName.title = file.name;
      runPreflight();
    }).catch(function () {
      renderMessage('Could not read that file', 'Try pasting the HTML into the box instead.');
      setTab('results');
    });
  }

  els.uploadBtn.addEventListener('click', function () { els.fileInput.click(); });
  els.fileInput.addEventListener('change', function () {
    readFile(els.fileInput.files[0]);
    els.fileInput.value = '';   // lets the same file be chosen again
  });

  ['dragenter', 'dragover'].forEach(function (type) {
    els.html.addEventListener(type, function (e) {
      e.preventDefault();
      els.html.classList.add('is-dragover');
    });
  });
  ['dragleave', 'drop'].forEach(function (type) {
    els.html.addEventListener(type, function () { els.html.classList.remove('is-dragover'); });
  });
  els.html.addEventListener('drop', function (e) {
    e.preventDefault();
    if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) {
      readFile(e.dataTransfer.files[0]);
    }
  });

  /* ---------- Wiring ---------- */

  els.runBtn.addEventListener('click', runPreflight);
  els.loadBroken.addEventListener('click', function () { loadSample('broken'); });
  els.loadClean.addEventListener('click', function () { loadSample('clean'); });
  els.subject.addEventListener('input', updateSubjectCount);
  els.html.addEventListener('keydown', function (e) {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      runPreflight();
    }
  });

  els.tabResults.addEventListener('click', function () { setTab('results'); });
  els.tabPreview.addEventListener('click', function () { setTab('preview'); });
  els.devDesktop.addEventListener('click', function () { setDevice(false); });
  els.devMobile.addEventListener('click', function () { setDevice(true); });

  updateSubjectCount();

  /* ---------- Dev helper ----------
     In the browser console run previewVerdict('no-go'), ('caution') or ('go')
     to see each banner. */

  window.previewVerdict = function (code) {
    const verdict = PreFlight.VERDICTS[code];
    if (!verdict) {
      console.log("Use 'no-go', 'caution' or 'go'");
      return;
    }
    const counts = {
      blocker: code === 'no-go' ? 3 : 0,
      warning: code === 'go' ? 0 : 2,
      info: 1
    };
    renderReport({
      verdict: verdict,
      summary: PreFlight.summarize(counts),
      issues: [],
      ruleErrors: [],
      liveImages: [],
      spam: null,
      stats: {}
    }, { preview: true });
    setTab('results');
  };

})();
