/* ==========================================================================
   app.js - the UI. Reads the inputs, calls PreFlight.run(), draws results.
   All user-supplied text (including code snippets) is inserted with
   textContent, never innerHTML, so pasted HTML can never run in this page.
   ========================================================================== */

(function () {
  'use strict';

  /* ---------- Sample emails ----------
     NOTE: these are JS template literals, so the literal text ${offer} must
     be written as \${offer} or JavaScript will try to interpolate it. */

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

      <img src="https://cdn.example.com/spring/product.jpg" width="280" height="280" alt="">
      <img src="https://cdn.example.com/spacer.gif" width="1" height="1" alt="">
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
      <img src="https://cdn.example.com/spring/hero.jpg" width="600" height="300" alt="Model wearing a light spring jacket in a sunlit park">
    </td>
  </tr>
  <tr>
    <td style="padding:24px;font-family:Arial,sans-serif;font-size:16px;color:#222;">
      <h1 style="font-size:24px;margin:0 0 12px;">Hi {{ first_name | default: "there" }},</h1>
      <p>We pulled together a few spring favorites we think you'll like. Take a look at the new jackets and sneakers.</p>

      <p><a href="https://www.example.com/shop/jackets?utm_source=newsletter&amp;utm_medium=email&amp;utm_campaign=spring_sale">Shop spring jackets</a></p>
      <p><a href="https://www.example.com/shop/sneakers?utm_source=newsletter&amp;utm_medium=email&amp;utm_campaign=spring_sale">Browse new sneakers</a></p>

      <img src="https://cdn.example.com/spring/sneaker.jpg" width="280" height="280" alt="White leather sneaker with navy trim">
      <img src="https://cdn.example.com/spacer.gif" width="1" height="1" alt="">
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
    loadClean: $('load-clean')
  };

  const SUBJECT_LIMIT = 60;

  /* ---------- Small DOM helper ---------- */

  function h(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  /* ---------- Rendering ---------- */

  // Static, trusted SVG strings (not user content).
  const ICONS = {
    'no-go':   '<svg viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="29" fill="none" stroke="currentColor" stroke-width="5"/><path d="M21 21l22 22M43 21L21 43" stroke="currentColor" stroke-width="5" stroke-linecap="round"/></svg>',
    'caution': '<svg viewBox="0 0 64 64" aria-hidden="true"><path d="M32 6L60 55H4z" fill="none" stroke="currentColor" stroke-width="5" stroke-linejoin="round"/><path d="M32 24v15" stroke="currentColor" stroke-width="5" stroke-linecap="round"/><circle cx="32" cy="46.5" r="3.2" fill="currentColor"/></svg>',
    'go':      '<svg viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="29" fill="none" stroke="currentColor" stroke-width="5"/><path d="M19 33l9 9 18-20" fill="none" stroke="currentColor" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/></svg>'
  };

  const BADGE_LABEL = { blocker: 'Blocker', warning: 'Warning', info: 'Info' };

  function renderBanner(report) {
    const v = report.verdict;
    const banner = h('div', 'verdict verdict--' + v.code + ' is-new');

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

  function renderSnapshot(stats) {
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
    rows.forEach(function (row) {
      dl.append(h('dt', null, row[0]), h('dd', null, row[1]));
    });

    details.append(dl);
    return details;
  }

  function renderReport(report, options) {
    options = options || {};
    els.results.replaceChildren();

    els.results.append(renderBanner(report));

    if (options.preview) {
      els.results.append(h('p', 'notice', 'Banner preview only. These counts are made up and no email was checked.'));
    }

    if (report.ruleCount === 0 && !options.preview) {
      els.results.append(h('p', 'notice',
        'Stage 1: the engine and parser are wired up, but no rules are registered yet, ' +
        'so every email reads as GO. The checks arrive in Stages 2 to 4.'));
    }

    if (report.ruleErrors && report.ruleErrors.length) {
      const ids = report.ruleErrors.map(function (e) { return e.ruleId; }).join(', ');
      els.results.append(h('p', 'notice notice--error',
        'Some rules failed to run (' + ids + '). Check the browser console for details.'));
    }

    if (report.issues.length) {
      els.results.append(h('h3', 'section-title', 'Issues to review'));
      const list = h('ul', 'issues');
      report.issues.forEach(function (issue) { list.append(renderIssue(issue)); });
      els.results.append(list);
    }

    if (!options.preview) {
      els.results.append(renderSnapshot(report.stats));
    }
  }

  function renderMessage(title, text) {
    els.results.replaceChildren();
    const box = h('div', 'empty-state');
    box.append(h('p', 'empty-state__title', title), h('p', null, text));
    els.results.append(box);
  }

  /* ---------- Actions ---------- */

  function updateSubjectCount() {
    const n = els.subject.value.length;
    els.subjectCount.textContent = n + ' / ' + SUBJECT_LIMIT + ' characters';
    els.subjectCount.classList.toggle('is-over', n > SUBJECT_LIMIT);
  }

  function runPreflight() {
    const html = els.html.value;
    if (!html.trim()) {
      renderMessage('Nothing to check yet', 'Paste your email HTML on the left, or load one of the samples.');
      els.html.focus();
      return;
    }
    renderReport(PreFlight.run(html, els.subject.value));
  }

  function loadSample(key) {
    els.subject.value = SAMPLES[key].subject;
    els.html.value = SAMPLES[key].html;
    updateSubjectCount();
    runPreflight();   // auto-run so the demo is one click. Remove this line to load without running.
  }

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

  updateSubjectCount();

  /* ---------- Dev helper ----------
     Open the browser console and run previewVerdict('no-go'),
     previewVerdict('caution') or previewVerdict('go') to see each banner. */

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
      ruleCount: 1,
      stats: {}
    }, { preview: true });
  };

})();
