/* ==========================================================================
   rules.js - the pre-flight engine and the checks themselves.

   No DOM rendering in here. app.js calls PreFlight.run(html, subject) and
   draws whatever comes back.

   HOW A RULE WORKS
   Each rule is registered with PreFlight.registerRule({...}):

     {
       id:       'broken-links',            // unique, kebab-case
       name:     'Broken or empty links',   // human label
       severity: 'blocker',                 // 'blocker' | 'warning' | 'info'
       run(ctx) {                           // returns an ARRAY of issues
         return [{
           message: 'Plain-English problem',
           why:     'Why it matters for marketing',
           snippet: '<a href="#">...</a>',  // offending code
           fix:     'Optional suggested fix'
         }];
       }
     }

   ctx gives every rule the same parsed view of the email:
     ctx.rawHtml, ctx.subject, ctx.subjectTrimmed, ctx.doc (parsed Document),
     ctx.hasHtmlTag, ctx.htmlEl, ctx.links (all <a>), ctx.images (all <img>),
     ctx.text (visible text of the body)
   ========================================================================== */

(function (global) {
  'use strict';

  /* ---------- Constants ---------- */

  const SEVERITY = { BLOCKER: 'blocker', WARNING: 'warning', INFO: 'info' };
  const SEVERITY_ORDER = { blocker: 0, warning: 1, info: 2 };

  const VERDICTS = {
    'no-go':   { code: 'no-go',   label: 'NO-GO',            headline: 'Do not send yet. Fix the blockers first.' },
    'caution': { code: 'caution', label: 'GO WITH CAUTIONS', headline: 'Sendable, but review the warnings first.' },
    'go':      { code: 'go',      label: 'GO',               headline: 'Clear for takeoff.' }
  };

  const RULES = [];

  /* ---------- Helpers shared by rules ---------- */

  function truncate(str, max) {
    max = max || 240;
    str = String(str).replace(/\s+/g, ' ').trim();
    return str.length > max ? str.slice(0, max - 1) + '\u2026' : str;
  }

  // Shows an element the way the parser sees it (normalized), shortened.
  function snippetOf(node, max) {
    return truncate(node && node.outerHTML ? node.outerHTML : String(node), max);
  }

  function registerRule(rule) {
    if (!rule || !rule.id || !rule.severity || typeof rule.run !== 'function') {
      throw new Error('Invalid rule: needs id, severity and run(ctx)');
    }
    RULES.push(rule);
  }

  /* ---------- Parsing ---------- */

  // DOMParser builds an inert document: scripts don't run and images don't load.
  function buildContext(rawHtml, subject) {
    const doc = new DOMParser().parseFromString(rawHtml, 'text/html');
    return {
      rawHtml: rawHtml,
      subject: subject,
      subjectTrimmed: subject.trim(),
      doc: doc,
      // True only if the pasted source actually contains an <html> tag.
      hasHtmlTag: /<html[\s>]/i.test(rawHtml),
      htmlEl: doc.documentElement,
      links: Array.from(doc.querySelectorAll('a')),
      images: Array.from(doc.querySelectorAll('img')),
      text: (doc.body && doc.body.textContent) || ''
    };
  }

  /* ---------- Verdict ---------- */

  function computeVerdict(counts) {
    if (counts.blocker > 0) return VERDICTS['no-go'];
    if (counts.warning > 0) return VERDICTS['caution'];
    return VERDICTS['go'];   // info-only (or nothing) still reads as GO
  }

  function plural(n, word) {
    return n + ' ' + word + (n === 1 ? '' : 's');
  }

  // "3 blockers, 2 warnings, 1 suggestion" or "No issues found"
  function summarize(counts) {
    const parts = [];
    if (counts.blocker) parts.push(plural(counts.blocker, 'blocker'));
    if (counts.warning) parts.push(plural(counts.warning, 'warning'));
    if (counts.info)    parts.push(plural(counts.info, 'suggestion'));
    return parts.length ? parts.join(', ') : 'No issues found';
  }

  /* ---------- Runner ---------- */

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

    // Blockers first, then warnings, then info. Array.sort is stable, so
    // issues keep document order within the same severity.
    issues.sort(function (a, b) {
      return SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity];
    });

    const counts = { blocker: 0, warning: 0, info: 0 };
    issues.forEach(function (i) { counts[i.severity] += 1; });

    return {
      issues: issues,
      counts: counts,
      verdict: computeVerdict(counts),
      summary: summarize(counts),
      ruleErrors: ruleErrors,
      ruleCount: RULES.length,
      stats: {
        links: ctx.links.length,
        images: ctx.images.length,
        hasHtmlTag: ctx.hasHtmlTag,
        hasLang: ctx.htmlEl.hasAttribute('lang') && ctx.htmlEl.getAttribute('lang').trim() !== '',
        subjectLength: ctx.subject.length,
        htmlChars: rawHtml.length
      }
    };
  }

  /* ==========================================================================
     RULES
     Stage 1: none yet. The engine above is fully wired, so with no rules
     every email reads as GO.
     ========================================================================== */

  // --- STAGE 2: BLOCKERS (rules 1-4) go here --------------------------------

  // --- STAGE 3: WARNINGS (rules 5-8) go here --------------------------------

  // --- STAGE 4: INFO (rules 9-12) go here -----------------------------------

  /* ---------- Public API ---------- */

  global.PreFlight = {
    SEVERITY: SEVERITY,
    VERDICTS: VERDICTS,
    RULES: RULES,
    registerRule: registerRule,
    run: run,
    computeVerdict: computeVerdict,
    summarize: summarize,
    helpers: { truncate: truncate, snippetOf: snippetOf }
  };

})(window);
