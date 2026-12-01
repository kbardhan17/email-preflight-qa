/* ==========================================================================
   rules.js - the pre-flight engine, the checks, and the spam-risk score.

   No DOM rendering in here. app.js calls PreFlight.run(html, subject) and
   draws whatever comes back.

   SEVERITY NAMES
   Internally:  'blocker' | 'warning' | 'info'
   On screen:   Error    | Warning   | Recommendation
   Verdict:     any blocker = NO-GO, warnings only = GO WITH CAUTIONS,
                otherwise GO (recommendations alone never block a send).

   HOW A RULE WORKS
   Register with PreFlight.registerRule({ id, name, severity, run(ctx) }).
   run(ctx) returns an ARRAY of issues:
     { message, why, snippet, fix? }
   ctx = { rawHtml, subject, subjectTrimmed, doc, hasHtmlTag, htmlTag,
           htmlEl, links, images, text }
   ========================================================================== */

(function (global) {
  'use strict';

  /* ---------- Constants ---------- */

  const SEVERITY = { BLOCKER: 'blocker', WARNING: 'warning', INFO: 'info' };
  const SEVERITY_ORDER = { blocker: 0, warning: 1, info: 2 };
  const SUBJECT_LIMIT = 60;

  const VERDICTS = {
    'no-go':   { code: 'no-go',   label: 'NO-GO',            headline: 'Do not send yet. Fix the errors first.' },
    'caution': { code: 'caution', label: 'GO WITH CAUTIONS', headline: 'Sendable, but review the warnings first.' },
    'go':      { code: 'go',      label: 'GO',               headline: 'Clear for takeoff.' }
  };

  const RULES = [];

  /* ---------- Small helpers ---------- */

  function plural(n, word) {
    return n + ' ' + word + (n === 1 ? '' : 's');
  }

  function truncate(str, max) {
    max = max || 240;
    str = String(str).replace(/\s+/g, ' ').trim();
    return str.length > max ? str.slice(0, max - 1) + '\u2026' : str;
  }

  // Shows an element the way the parser sees it (normalized), shortened.
  function snippetOf(node, max) {
    return truncate(node && node.outerHTML ? node.outerHTML : String(node), max);
  }

  function escapeRegExp(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  // A short slice of text around a match, so people can find it in their code.
  function contextAround(text, index, length, pad) {
    pad = pad === undefined ? 30 : pad;
    const start = Math.max(0, index - pad);
    const end = Math.min(text.length, index + length + pad);
    return (start > 0 ? '\u2026' : '') + text.slice(start, end).replace(/\s+/g, ' ') + (end < text.length ? '\u2026' : '');
  }

  function registerRule(rule) {
    if (!rule || !rule.id || !rule.severity || typeof rule.run !== 'function') {
      throw new Error('Invalid rule: needs id, severity and run(ctx)');
    }
    RULES.push(rule);
  }

  function hrefOf(a) {
    return (a.getAttribute('href') || '').trim();
  }

  function hasMergeToken(str) {
    return /\{\{|%%|\[\[|\$\{|\*\|/.test(str);
  }

  // Returns a URL object for a valid absolute http(s) address, otherwise null.
  function parseHttpUrl(href) {
    if (!/^https?:\/\/[^\s\/?#]+/i.test(href)) return null;
    try {
      const u = new URL(href);
      if (!u.hostname) return null;
      if (u.hostname.indexOf('.') === -1 && u.hostname !== 'localhost') return null;
      return u;
    } catch (e) {
      return null;
    }
  }

  function isAllCaps(str) {
    const letters = str.replace(/[^A-Za-z]/g, '');
    return letters.length >= 5 && letters === letters.toUpperCase();
  }

  /* ---------- Parsing ---------- */

  // DOMParser builds an inert document: scripts don't run and images don't load.
  function buildContext(rawHtml, subject) {
    const doc = new DOMParser().parseFromString(rawHtml, 'text/html');

    let text = '';
    if (doc.body) {
      const clone = doc.body.cloneNode(true);
      clone.querySelectorAll('script,style').forEach(function (n) { n.remove(); });
      text = (clone.textContent || '').replace(/\s+/g, ' ').trim();
    }

    const tagMatch = rawHtml.match(/<html[^>]*>/i);

    return {
      rawHtml: rawHtml,
      subject: subject,
      subjectTrimmed: subject.trim(),
      doc: doc,
      hasHtmlTag: !!tagMatch,
      htmlTag: tagMatch ? tagMatch[0] : null,
      htmlEl: doc.documentElement,
      links: Array.from(doc.querySelectorAll('a')),
      images: Array.from(doc.querySelectorAll('img')),
      text: text
    };
  }

  // The hidden "preheader" text inboxes show next to the subject. Falls back
  // to the start of the visible text, which is what inboxes do too.
  function getPreheader(ctx) {
    const hiddenStyle = /display:none|max-height:0|mso-hide:all|opacity:0|font-size:0|visibility:hidden/;
    const nodes = ctx.doc.querySelectorAll('div,span,p,td');
    for (let i = 0; i < nodes.length; i++) {
      const style = (nodes[i].getAttribute('style') || '').replace(/\s/g, '').toLowerCase();
      if (hiddenStyle.test(style)) {
        const t = (nodes[i].textContent || '').replace(/\s+/g, ' ').trim();
        if (t) return truncate(t, 140);
      }
    }
    return truncate(ctx.text, 140);
  }

  /* ---------- Merge tokens ---------- */

  const TOKEN_PATTERNS = [
    { style: 'curly',   re: /\{\{\s*([^{}]*?)\s*\}\}/g },
    { style: 'percent', re: /%%\s*([A-Za-z_][\w.\- ]*?)\s*%%/g },
    { style: 'square',  re: /\[\[\s*([^\[\]]+?)\s*\]\]/g },
    { style: 'dollar',  re: /\$\{\s*([^{}]+?)\s*\}/g },
    { style: 'star',    re: /\*\|\s*([^|*]+?)\s*\|\*/g }
  ];

  // Logic tags and system tags that never render blank, so they need no fallback.
  const TOKEN_CONTROL = /^(?:[#\/>!^]|else\b|end\b|if\b|ifnot\b|elseif\b)/i;
  const TOKEN_SYSTEM = /unsub|update_profile|archive|forward|rewards|current_year|list:|date:|mc:|html:|view[_\- ]?in[_\- ]?browser|web[_\- ]?version|preferences/i;
  const TOKEN_FALLBACK = /\|\s*(?:default|fallback)\b\s*:?\s*(?:"[^"]+"|'[^']+'|[^\s"'|}:]+)/i;

  function findTokens(text) {
    const found = [];
    TOKEN_PATTERNS.forEach(function (p) {
      p.re.lastIndex = 0;
      let m;
      while ((m = p.re.exec(text)) !== null) {
        const inner = m[1];
        if (!inner || TOKEN_CONTROL.test(inner) || TOKEN_SYSTEM.test(inner)) continue;
        found.push({
          raw: m[0],
          inner: inner,
          style: p.style,
          index: m.index,
          hasFallback: TOKEN_FALLBACK.test(inner)
        });
      }
    });
    found.sort(function (a, b) { return a.index - b.index; });
    return found;
  }

  /* ---------- Spam vocabulary ---------- */

  const SPAM_TERMS = [
    'free', '100% free', 'act now', 'act today', 'limited time', 'winner', 'congratulations',
    'guaranteed', 'no obligation', 'risk-free', 'risk free', 'buy now', 'order now', 'apply now',
    'call now', 'urgent', 'cash', 'earn money', 'make money', 'extra income', 'get paid',
    'work from home', 'double your', 'no cost', 'no fees', 'special promotion', 'credit card',
    'once in a lifetime', 'while supplies last', 'claim your', 'exclusive deal', 'miracle',
    'lowest price', 'save big', 'click here', 'click below', 'dear friend', 'as seen on',
    '$$$', 'this isn\'t spam'
  ];

  const SPAM_REGEXES = SPAM_TERMS.map(function (term) {
    return {
      term: term,
      re: new RegExp('(?:^|[^A-Za-z0-9])' + escapeRegExp(term) + '(?![A-Za-z0-9])', 'gi')
    };
  });

  // Returns [{ term, count }] for the spam-trigger words found in a piece of text.
  function findSpamTerms(text) {
    const out = [];
    SPAM_REGEXES.forEach(function (entry) {
      entry.re.lastIndex = 0;
      const matches = text.match(entry.re);
      if (matches) out.push({ term: entry.term, count: matches.length });
    });
    return out;
  }

  function exclamationInfo(text) {
    const total = (text.match(/!/g) || []).length;
    const run = text.match(/!{2,}/);
    return { total: total, run: run, index: run ? run.index : text.indexOf('!') };
  }

  const URL_SHORTENERS = ['bit.ly', 'tinyurl.com', 't.co', 'goo.gl', 'ow.ly', 'is.gd', 'buff.ly', 'rebrand.ly', 'cutt.ly', 'shorturl.at'];

  function hasUnsubscribe(ctx) {
    const linkMatch = ctx.links.some(function (a) {
      return /unsubscribe|opt[\s-]?out|(?:email|manage)\s+(?:your\s+)?(?:email\s+)?preferences/i.test(hrefOf(a) + ' ' + a.textContent);
    });
    if (linkMatch) return true;
    return /\*\|UNSUB|\{\{\{?\s*unsubscribe|%%\s*unsub|\[\[\s*unsub|\$\{\s*unsub|<%=?\s*unsub/i.test(ctx.rawHtml);
  }

  function imageHeavy(ctx) {
    const imgs = ctx.images.length;
    const len = ctx.text.length;
    return imgs >= 1 && (len < 80 || (imgs >= 3 && len < 200));
  }

  function shoutingWords(ctx) {
    const words = ctx.text.match(/[A-Za-z']{3,}/g) || [];
    const caps = words.filter(function (w) { return w === w.toUpperCase(); });
    return { caps: caps.length, total: words.length, flagged: caps.length >= 3 && caps.length / words.length > 0.1 };
  }

  function shortenerLinks(ctx) {
    const out = [];
    ctx.links.forEach(function (a) {
      const u = parseHttpUrl(hrefOf(a));
      if (u && URL_SHORTENERS.indexOf(u.hostname.replace(/^www\./, '')) !== -1) out.push({ a: a, host: u.hostname });
    });
    return out;
  }

  /* ---------- Verdict ---------- */

  function computeVerdict(counts) {
    if (counts.blocker > 0) return VERDICTS['no-go'];
    if (counts.warning > 0) return VERDICTS['caution'];
    return VERDICTS['go'];
  }

  // "3 errors, 2 warnings, 1 recommendation" or "No issues found"
  function summarize(counts) {
    const parts = [];
    if (counts.blocker) parts.push(plural(counts.blocker, 'error'));
    if (counts.warning) parts.push(plural(counts.warning, 'warning'));
    if (counts.info)    parts.push(plural(counts.info, 'recommendation'));
    return parts.length ? parts.join(', ') : 'No issues found';
  }

  /* ---------- Spam risk score ---------- */

  const SPAM_CRITERIA = [
    { id: 'body-words',      label: 'Spam-trigger words in the email body',               points: '3 per word, up to 30' },
    { id: 'subject-words',   label: 'Spam-trigger words in the subject line',             points: '6 per word, up to 18' },
    { id: 'exclaim-body',    label: 'Repeated exclamation marks in the body (!! or more than 3 in total)', points: '8' },
    { id: 'exclaim-subject', label: 'Repeated exclamation marks in the subject line',     points: '8' },
    { id: 'caps-subject',    label: 'Subject line is ALL CAPS',                           points: '10' },
    { id: 'caps-body',       label: 'Many ALL-CAPS words in the body (over 10%)',         points: '8' },
    { id: 'no-subject',      label: 'Empty subject line',                                 points: '10' },
    { id: 'no-unsub',        label: 'No unsubscribe link',                                points: '15' },
    { id: 'shorteners',      label: 'URL shortener links (bit.ly and similar)',           points: '8' },
    { id: 'image-heavy',     label: 'Mostly images, very little text',                    points: '10' },
    { id: 'missing-alt',     label: 'Images with no alt text',                            points: '5' },
    { id: 'http-links',      label: 'Insecure http:// links',                             points: '4' }
  ];

  function spamRisk(ctx) {
    const labelOf = {};
    SPAM_CRITERIA.forEach(function (c) { labelOf[c.id] = c.label; });

    const factors = [];
    function add(id, points, detail) {
      if (points > 0) factors.push({ id: id, label: labelOf[id], points: points, detail: detail || '' });
    }

    const bodyTerms = findSpamTerms(ctx.text);
    add('body-words', Math.min(30, bodyTerms.length * 3), bodyTerms.map(function (t) { return t.term; }).join(', '));

    const subjectTerms = findSpamTerms(ctx.subjectTrimmed);
    add('subject-words', Math.min(18, subjectTerms.length * 6), subjectTerms.map(function (t) { return t.term; }).join(', '));

    const bodyEx = exclamationInfo(ctx.text);
    if (bodyEx.run || bodyEx.total > 3) add('exclaim-body', 8, bodyEx.total + ' exclamation marks');

    const subjEx = exclamationInfo(ctx.subjectTrimmed);
    if (subjEx.run || subjEx.total >= 2) add('exclaim-subject', 8, subjEx.total + ' exclamation marks');

    if (ctx.subjectTrimmed === '') add('no-subject', 10, '');
    if (isAllCaps(ctx.subjectTrimmed)) add('caps-subject', 10, '');

    const shout = shoutingWords(ctx);
    if (shout.flagged) add('caps-body', 8, shout.caps + ' of ' + shout.total + ' words');

    if (!hasUnsubscribe(ctx)) add('no-unsub', 15, '');

    const shorts = shortenerLinks(ctx);
    if (shorts.length) add('shorteners', 8, shorts.map(function (s) { return s.host; }).join(', '));

    if (imageHeavy(ctx)) add('image-heavy', 10, ctx.images.length + ' images, ' + ctx.text.length + ' characters of text');

    const noAlt = ctx.images.filter(function (img) { return !img.hasAttribute('alt'); }).length;
    if (noAlt) add('missing-alt', 5, plural(noAlt, 'image'));

    const httpLinks = ctx.links.filter(function (a) { return /^http:\/\//i.test(hrefOf(a)); }).length;
    if (httpLinks) add('http-links', 4, plural(httpLinks, 'link'));

    let score = 0;
    factors.forEach(function (f) { score += f.points; });
    score = Math.min(100, score);

    const level = score >= 50 ? 'high' : score >= 25 ? 'medium' : 'low';
    const label = { low: 'Low', medium: 'Medium', high: 'High' }[level];

    return { score: score, level: level, label: label, factors: factors };
  }

  /* ---------- Runner ---------- */

  function finalize(report) {
    // Errors first, then warnings, then recommendations. Array.sort is stable,
    // so issues keep rule order / document order within a severity.
    report.issues.sort(function (a, b) {
      return SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity];
    });
    const counts = { blocker: 0, warning: 0, info: 0 };
    report.issues.forEach(function (i) { counts[i.severity] += 1; });
    report.counts = counts;
    report.verdict = computeVerdict(counts);
    report.summary = summarize(counts);
    return report;
  }

  // Used by the live image check in app.js to add issues after the first pass.
  function addIssues(report, extra) {
    extra.forEach(function (i) { report.issues.push(i); });
    return finalize(report);
  }

  function run(rawHtml, subject) {
    const ctx = buildContext(rawHtml, subject || '');
    const issues = [];
    const ruleErrors = [];

    RULES.forEach(function (rule) {
      try {
        (rule.run(ctx) || []).forEach(function (partial) {
          issues.push(Object.assign(
            { ruleId: rule.id, ruleName: rule.name || rule.id, severity: rule.severity },
            partial
          ));
        });
      } catch (err) {
        // One buggy rule must never take down the whole run.
        console.error('Rule failed: ' + rule.id, err);
        ruleErrors.push({ ruleId: rule.id, message: err.message });
      }
    });

    let spam = null;
    try { spam = spamRisk(ctx); } catch (err) { console.error('Spam score failed', err); }

    // Remote images whose address looks valid: app.js tries to actually load these.
    const seen = {};
    const liveImages = [];
    ctx.images.forEach(function (img) {
      const src = (img.getAttribute('src') || '').trim();
      if (!imageProblem(img) && /^https?:\/\//i.test(src) && !seen[src] && liveImages.length < 30) {
        seen[src] = true;
        liveImages.push({ src: src, snippet: snippetOf(img) });
      }
    });

    const report = {
      issues: issues,
      ruleErrors: ruleErrors,
      ruleCount: RULES.length,
      spam: spam,
      liveImages: liveImages,
      liveResult: null,
      stats: {
        links: ctx.links.length,
        images: ctx.images.length,
        hasHtmlTag: ctx.hasHtmlTag,
        hasLang: ctx.htmlEl.hasAttribute('lang') && ctx.htmlEl.getAttribute('lang').trim() !== '',
        subjectLength: ctx.subject.length,
        htmlChars: rawHtml.length,
        preheader: getPreheader(ctx)
      }
    };
    return finalize(report);
  }

  /* ==========================================================================
     ERRORS (blockers) - any one of these means NO-GO
     ========================================================================== */

  // ---- Rule 1: broken, empty, placeholder or unsafe links
  function linkProblem(a) {
    if (!a.hasAttribute('href')) {
      if (a.hasAttribute('name') || a.hasAttribute('id')) return null;   // anchor target
      return { message: 'Link has no destination (no href)', fix: 'Add the full https:// address this link should open.' };
    }
    const href = hrefOf(a);
    if (href === '') {
      return { message: 'Link has an empty destination', fix: 'Add the full https:// address this link should open.' };
    }
    if (href === '#') {
      return { message: 'Link is a "#" placeholder', fix: 'Replace "#" with the real https:// destination.' };
    }
    if (/^javascript:/i.test(href)) {
      return { message: 'Link uses javascript:, which email apps block', fix: 'Use a normal https:// address instead.' };
    }
    if (/^#\S/.test(href)) return null;           // in-page anchor
    if (hasMergeToken(href)) return null;         // rule 2 deals with tokens
    if (/^mailto:/i.test(href)) {
      return href.slice(7).indexOf('@') === -1
        ? { message: 'mailto link has no email address', fix: 'Use mailto:name@example.com.' }
        : null;
    }
    if (/^(?:tel|sms):/i.test(href)) return null;
    if (!/^https?:\/\/[^\s\/?#]+/i.test(href)) {
      return { message: 'Link is not a complete web address', fix: 'Start it with https:// and include the full domain.' };
    }
    if (!parseHttpUrl(href)) {
      return { message: 'Link is malformed (invalid web address)', fix: 'Check the domain for typos, spaces or missing parts.' };
    }
    return null;
  }

  registerRule({
    id: 'broken-links', name: 'Broken or empty links', severity: SEVERITY.BLOCKER,
    run: function (ctx) {
      const out = [];
      ctx.links.forEach(function (a) {
        const p = linkProblem(a);
        if (!p) return;
        out.push({
          message: p.message,
          why: 'Subscribers who click land on an error page or nowhere at all. You lose the click, the conversion and the tracking data, and it looks careless.',
          snippet: snippetOf(a),
          fix: p.fix
        });
      });
      return out;
    }
  });

  // ---- Rule 1b: broken images (static check; the live check runs in app.js)
  function imageProblem(img) {
    if (!img.hasAttribute('src')) return 'Image has no src, so nothing will display';
    const src = (img.getAttribute('src') || '').trim();
    if (src === '') return 'Image has an empty src, so nothing will display';
    if (hasMergeToken(src)) return null;
    if (/^data:image\//i.test(src) || /^cid:/i.test(src)) return null;
    if (/^https?:\/\//i.test(src)) {
      return parseHttpUrl(src) ? null : 'Image address is malformed';
    }
    if (/^\/\//.test(src)) return 'Image address is missing https://';
    return 'Image uses a relative or local path, so it will not load for subscribers';
  }

  registerRule({
    id: 'broken-images', name: 'Broken images', severity: SEVERITY.BLOCKER,
    run: function (ctx) {
      const out = [];
      ctx.images.forEach(function (img) {
        const problem = imageProblem(img);
        if (!problem) return;
        out.push({
          message: problem,
          why: 'Subscribers see a broken-image icon or an empty gap where your visual should be. That looks unprofessional and hurts clicks.',
          snippet: snippetOf(img),
          fix: 'Host the image on a public server and use its full https:// address.'
        });
      });
      return out;
    }
  });

  // ---- Rule 2: merge tokens without a fallback
  const TOKEN_FIXES = {
    curly: 'Add a default, for example {{ name | default: "there" }}.',
    percent: 'Set a fallback value for this field in your email platform, or remove the token.',
    square: 'Set a fallback value for this field in your email platform, or remove the token.',
    dollar: 'Set a fallback value for this field in your email platform, or remove the token.',
    star: 'Set a fallback value for this field in your email platform, or remove the token.'
  };

  registerRule({
    id: 'merge-tokens', name: 'Merge tokens with no fallback', severity: SEVERITY.BLOCKER,
    run: function (ctx) {
      const out = [];
      const groups = {};
      const order = [];

      function collect(text, where) {
        findTokens(text).forEach(function (t) {
          if (t.hasFallback) return;
          const key = where + '|' + t.raw;
          if (!groups[key]) {
            groups[key] = { token: t, where: where, count: 0, snippet: where === 'subject' ? text : contextAround(text, t.index, t.raw.length) };
            order.push(key);
          }
          groups[key].count += 1;
        });
      }

      collect(ctx.rawHtml, 'body');
      collect(ctx.subject, 'subject');

      order.forEach(function (key) {
        const g = groups[key];
        out.push({
          message: 'Merge tag ' + g.token.raw + ' has no fallback value' +
            (g.where === 'subject' ? ' (in the subject line)' : '') +
            (g.count > 1 ? ' - used ' + g.count + ' times' : ''),
          why: 'If this field is blank for a subscriber they will see raw code or a gap like "Hi ,". That reads as a broken mass mailing and erodes trust.',
          snippet: g.snippet,
          fix: TOKEN_FIXES[g.token.style]
        });
      });
      return out;
    }
  });

  // ---- Rule 3: empty subject
  registerRule({
    id: 'subject-empty', name: 'Empty subject line', severity: SEVERITY.BLOCKER,
    run: function (ctx) {
      if (ctx.subjectTrimmed !== '') return [];
      return [{
        message: 'Subject line is empty',
        why: 'The subject is the main reason people open an email. Without one you get few opens, and mail apps may show "(no subject)", which looks like spam.',
        snippet: '(empty)',
        fix: 'Write a subject of 60 characters or fewer that says what is inside.'
      }];
    }
  });

  // ---- Rule 4: images with no alt attribute
  registerRule({
    id: 'img-alt-missing', name: 'Images with no alt attribute', severity: SEVERITY.BLOCKER,
    run: function (ctx) {
      const out = [];
      ctx.images.forEach(function (img) {
        if (img.hasAttribute('alt')) return;
        out.push({
          message: 'Image has no alt attribute',
          why: 'Many inboxes block images by default. Without alt text readers see a blank box and screen readers read out a file name. Missing alt text also counts against you with spam filters.',
          snippet: snippetOf(img),
          fix: 'Add alt="a short description of the image" (or alt="" if it is purely decorative).'
        });
      });
      return out;
    }
  });

  /* ==========================================================================
     WARNINGS - worth fixing; verdict becomes GO WITH CAUTIONS
     ========================================================================== */

  // ---- Rule 5: UTM tracking
  const UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign'];

  function isUtilityLink(a, u) {
    return /unsubscribe|opt[\s-]?out|preferences/i.test(u.href + ' ' + a.textContent);
  }

  registerRule({
    id: 'utm-tracking', name: 'UTM tracking', severity: SEVERITY.WARNING,
    run: function (ctx) {
      const out = [];
      const missing = [];
      const tracked = [];

      ctx.links.forEach(function (a) {
        const u = parseHttpUrl(hrefOf(a));
        if (!u || isUtilityLink(a, u)) return;
        const absent = UTM_KEYS.filter(function (k) { return !u.searchParams.get(k); });
        if (absent.length) missing.push({ a: a, absent: absent });
        if (UTM_KEYS.some(function (k) { return u.searchParams.has(k); })) tracked.push({ a: a, u: u });
      });

      if (missing.length) {
        const lines = missing.slice(0, 3).map(function (m) {
          return snippetOf(m.a, 150) + '  [missing: ' + m.absent.join(', ') + ']';
        });
        if (missing.length > 3) lines.push('\u2026and ' + (missing.length - 3) + ' more');
        out.push({
          message: plural(missing.length, 'link') + ' missing UTM tracking (utm_source, utm_medium, utm_campaign)',
          why: 'Without UTMs your analytics cannot tell which email drove a visit or sale, so the campaign gets no credit and you cannot measure what works.',
          snippet: lines.join('\n'),
          fix: 'Add all three parameters, e.g. ?utm_source=newsletter&utm_medium=email&utm_campaign=spring_sale'
        });
      }

      UTM_KEYS.forEach(function (key) {
        const byValue = {};
        const values = [];
        tracked.forEach(function (t) {
          const v = t.u.searchParams.get(key);
          if (v === null || v === '') return;
          if (!byValue[v]) { byValue[v] = t.a; values.push(v); }
        });
        if (values.length > 1) {
          out.push({
            message: key + ' has different values across links: ' + values.join(', '),
            why: 'Analytics treats each spelling as a separate source or campaign (and values are case-sensitive), so one send is split across several rows and the reports become unreliable.',
            snippet: values.map(function (v) { return key + '=' + v + '   in   ' + snippetOf(byValue[v], 110); }).join('\n'),
            fix: 'Use one exact value for ' + key + ' on every link in this email.'
          });
        }
      });
      return out;
    }
  });

  // ---- Rule 6: subject length and ALL CAPS
  registerRule({
    id: 'subject-style', name: 'Subject too long or ALL CAPS', severity: SEVERITY.WARNING,
    run: function (ctx) {
      const s = ctx.subjectTrimmed;
      const out = [];
      if (!s) return out;
      if (s.length > SUBJECT_LIMIT) {
        out.push({
          message: 'Subject line is ' + s.length + ' characters (recommended maximum: ' + SUBJECT_LIMIT + ')',
          why: 'Long subjects get cut off in the inbox, especially on phones, so the key words or call to action may never be seen. That lowers open rates.',
          snippet: s,
          fix: 'Trim it to ' + SUBJECT_LIMIT + ' characters or fewer and put the most important words first.'
        });
      }
      if (isAllCaps(s)) {
        out.push({
          message: 'Subject line is written in ALL CAPS',
          why: 'All caps reads as shouting and is a classic spam signal. It can push the email to junk and puts off readers.',
          snippet: s,
          fix: 'Rewrite it in normal sentence case.'
        });
      }
      return out;
    }
  });

  // ---- Rule 7: empty alt on images that are not decorative
  function isDecorative(img) {
    if (img.getAttribute('role') === 'presentation' || img.getAttribute('aria-hidden') === 'true') return true;
    const w = parseInt(img.getAttribute('width'), 10);
    const h = parseInt(img.getAttribute('height'), 10);
    if ((w && w <= 3) || (h && h <= 3)) return true;
    return /spacer|pixel|blank\.gif|clear\.gif|1x1|track|beacon/i.test(img.getAttribute('src') || '');
  }

  registerRule({
    id: 'img-alt-empty', name: 'Empty alt text on content images', severity: SEVERITY.WARNING,
    run: function (ctx) {
      const out = [];
      ctx.images.forEach(function (img) {
        if (!img.hasAttribute('alt') || img.getAttribute('alt').trim() !== '') return;
        if (isDecorative(img)) return;
        out.push({
          message: 'Image has empty alt text but looks like real content',
          why: 'If the image is blocked, readers lose the message it carries, and screen readers skip it. Product shots and banners need a description.',
          snippet: snippetOf(img),
          fix: 'Describe what the image shows, e.g. alt="White leather sneaker with navy trim".'
        });
      });
      return out;
    }
  });

  // ---- Rule 8: http:// instead of https://
  registerRule({
    id: 'http-links', name: 'Insecure http:// links', severity: SEVERITY.WARNING,
    run: function (ctx) {
      const out = [];
      const why = 'Insecure links can trigger "not secure" browser warnings, and insecure images are often blocked outright. Both hurt trust and deliverability.';
      ctx.links.forEach(function (a) {
        if (!/^http:\/\//i.test(hrefOf(a))) return;
        out.push({ message: 'Link uses http:// instead of https://', why: why, snippet: snippetOf(a), fix: 'Change the address to start with https://.' });
      });
      ctx.images.forEach(function (img) {
        if (!/^http:\/\//i.test((img.getAttribute('src') || '').trim())) return;
        out.push({ message: 'Image is loaded over http:// instead of https://', why: why, snippet: snippetOf(img), fix: 'Host the image on https:// and update the src.' });
      });
      return out;
    }
  });

  /* ==========================================================================
     RECOMMENDATIONS (info) - changes that help avoid the spam folder
     ========================================================================== */

  // ---- Rule 9: generic link text
  const GENERIC_LINK_TEXT = ['click here', 'here', 'click', 'read more', 'learn more', 'more', 'see more', 'view more',
    'link', 'this link', 'click this link', 'tap here', 'click below', 'go'];

  registerRule({
    id: 'generic-link-text', name: 'Generic link text', severity: SEVERITY.INFO,
    run: function (ctx) {
      const out = [];
      ctx.links.forEach(function (a) {
        const text = a.textContent.toLowerCase().replace(/[^a-z\s]/g, ' ').replace(/\s+/g, ' ').trim();
        if (GENERIC_LINK_TEXT.indexOf(text) === -1) return;
        out.push({
          message: 'Link text "' + a.textContent.trim() + '" does not say where the link goes',
          why: 'Specific link text gets more clicks, helps screen-reader users, and "click here" is a phrase spam filters watch for.',
          snippet: snippetOf(a),
          fix: 'Describe the destination or action, e.g. "Shop spring jackets".'
        });
      });
      return out;
    }
  });

  // ---- Rule 10: no unsubscribe link
  registerRule({
    id: 'no-unsubscribe', name: 'No unsubscribe link', severity: SEVERITY.INFO,
    run: function (ctx) {
      if (hasUnsubscribe(ctx)) return [];
      return [{
        message: 'No unsubscribe link found',
        why: 'Marketing email normally must include one (CAN-SPAM, GDPR). Without it, people hit "Report spam" instead, which damages your sender reputation.',
        snippet: '(no link containing "unsubscribe" or an unsubscribe merge tag)',
        fix: 'Add a visible Unsubscribe link in the footer, using your email platform\'s unsubscribe tag.'
      }];
    }
  });

  // ---- Rule 11: spam-trigger words and excessive exclamation marks
  function listTerms(terms) {
    const names = terms.map(function (t) { return t.count > 1 ? t.term + ' (x' + t.count + ')' : t.term; });
    return names.length > 6 ? names.slice(0, 6).join(', ') + ' and ' + (names.length - 6) + ' more' : names.join(', ');
  }

  registerRule({
    id: 'spam-words', name: 'Spam-trigger words and "!!!"', severity: SEVERITY.INFO,
    run: function (ctx) {
      const out = [];
      const whySpam = 'Spam filters score emails on words and phrases like these. Enough of them can send your message to the junk folder where nobody sees it.';

      const subjTerms = findSpamTerms(ctx.subjectTrimmed);
      if (subjTerms.length) {
        out.push({
          message: 'Subject line contains spam-trigger words: ' + listTerms(subjTerms),
          why: whySpam + ' The subject line is weighted especially heavily.',
          snippet: ctx.subjectTrimmed,
          fix: 'Reword in plain language, e.g. describe the actual benefit instead of "FREE gift".'
        });
      }

      const bodyTerms = findSpamTerms(ctx.text);
      if (bodyTerms.length) {
        out.push({
          message: 'Email body contains spam-trigger words: ' + listTerms(bodyTerms),
          why: whySpam,
          snippet: bodyTerms.map(function (t) { return t.term + (t.count > 1 ? '  (x' + t.count + ')' : ''); }).join('\n'),
          fix: 'Replace these with specific, honest wording about what the reader gets.'
        });
      }

      const bodyEx = exclamationInfo(ctx.text);
      if (bodyEx.run || bodyEx.total > 3) {
        out.push({
          message: 'Too many exclamation marks in the body (' + bodyEx.total + ' in total)',
          why: 'Strings like "!!!" read as hype and are a well-known spam signal.',
          snippet: contextAround(ctx.text, bodyEx.index, bodyEx.run ? bodyEx.run[0].length : 1),
          fix: 'Keep it to one exclamation mark at most, and let the copy do the work.'
        });
      }

      const subjEx = exclamationInfo(ctx.subjectTrimmed);
      if (subjEx.run || subjEx.total >= 2) {
        out.push({
          message: 'Too many exclamation marks in the subject line (' + subjEx.total + ' in total)',
          why: 'Exclamation-heavy subjects are one of the strongest spam signals and also look unprofessional.',
          snippet: ctx.subjectTrimmed,
          fix: 'Remove all but at most one exclamation mark.'
        });
      }
      return out;
    }
  });

  // ---- Rule 12: missing lang attribute
  registerRule({
    id: 'html-lang', name: 'Missing lang attribute', severity: SEVERITY.INFO,
    run: function (ctx) {
      const lang = ctx.htmlEl.getAttribute('lang');
      if (lang && lang.trim() !== '') return [];
      return [{
        message: ctx.hasHtmlTag ? 'The <html> tag has no lang attribute' : 'No <html> tag found, so there is no lang attribute',
        why: 'Screen readers and translation tools use it to pick the right language. Missing it hurts accessibility and makes the email look less polished.',
        snippet: ctx.htmlTag || '(no <html> tag in the pasted code)',
        fix: 'Use <html lang="en"> (or your language code).'
      }];
    }
  });

  // ---- Extra spam signals (these also feed the spam-risk score)
  registerRule({
    id: 'spam-signals', name: 'Other spam signals', severity: SEVERITY.INFO,
    run: function (ctx) {
      const out = [];

      shortenerLinks(ctx).forEach(function (s) {
        out.push({
          message: 'Link uses a URL shortener (' + s.host + ')',
          why: 'Shorteners hide the real destination and are used heavily by spammers, so filters treat them with suspicion.',
          snippet: snippetOf(s.a),
          fix: 'Use the full address on your own domain.'
        });
      });

      if (imageHeavy(ctx)) {
        out.push({
          message: 'The email is mostly images with very little text',
          why: 'Image-only emails are filtered more often and show as empty boxes when images are blocked.',
          snippet: ctx.images.length + ' images, ' + ctx.text.length + ' characters of text',
          fix: 'Put your key message and call to action in real text, not inside images.'
        });
      }

      const shout = shoutingWords(ctx);
      if (shout.flagged) {
        out.push({
          message: 'Many words in the body are in ALL CAPS (' + shout.caps + ' of ' + shout.total + ')',
          why: 'Heavy use of capitals reads as shouting and is a spam signal.',
          snippet: (ctx.text.match(/\b[A-Z']{3,}\b/g) || []).slice(0, 8).join(' '),
          fix: 'Use normal sentence case and bold sparingly for emphasis.'
        });
      }
      return out;
    }
  });

  /* ---------- Live image check helper (called by app.js) ---------- */

  function imageLoadIssue(entry) {
    return {
      ruleId: 'image-load',
      ruleName: 'Image failed to load',
      severity: SEVERITY.BLOCKER,
      message: 'Image failed to load',
      why: 'Subscribers will see a broken-image icon or an empty gap. The file may be deleted, private, mistyped, or served over insecure http://.',
      snippet: entry.snippet,
      fix: 'Open the image address in a browser. If it does not show, re-upload the image and use its public https:// address.'
    };
  }

  /* ---------- Public API ---------- */

  global.PreFlight = {
    SEVERITY: SEVERITY,
    VERDICTS: VERDICTS,
    SUBJECT_LIMIT: SUBJECT_LIMIT,
    RULES: RULES,
    SPAM_CRITERIA: SPAM_CRITERIA,
    SPAM_TERMS: SPAM_TERMS,
    registerRule: registerRule,
    run: run,
    addIssues: addIssues,
    imageLoadIssue: imageLoadIssue,
    computeVerdict: computeVerdict,
    summarize: summarize,
    helpers: { truncate: truncate, snippetOf: snippetOf }
  };

})(window);
