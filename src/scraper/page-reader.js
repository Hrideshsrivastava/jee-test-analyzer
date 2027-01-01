/*
 * Runs INSIDE the test-platform page (injected by the importer).
 * It only reads the DOM and clicks the question chips; it never sends data anywhere.
 *
 * Built against the Physics Wallah "Solutions" page layout:
 *   - question chips:  #solutionItem-N > button[aria-label="Question N, <Status>"]
 *   - current question: #questionDescriptionSection
 *   - question image:   img[alt^="Question"]
 *   - solution image:   img[alt^="Solution"]
 *   - status / answers: #solution-status-result, #solution-question-correct-answer-label,
 *                       #solution-question-input-box
 * Some tests have typed questions instead of images: the question, options
 * (#solution-question-option-N) and solution are HTML with MathJax formulas, inside
 * [class*="htmlContent"]. Those are saved as one clean picture each (see cleanView).
 * Everything is defensive so small layout changes degrade gracefully instead of failing.
 */
(function () {
  if (window.__JTA__) return;

  const clean = (s) => (s || '').replace(/ /g, ' ').replace(/\s+/g, ' ').trim();
  const abs = (u) => { try { return new URL(u, location.href).href; } catch { return u; } };

  function chips() {
    const seen = new Map();
    document.querySelectorAll('[id^="solutionItem-"]').forEach((wrap) => {
      const btn = wrap.querySelector('button') || wrap;
      const label = btn.getAttribute('aria-label') || '';
      const m = label.match(/Question\s+(\d+)\s*,\s*(.+)$/i);
      const n = m ? parseInt(m[1], 10) : parseInt(wrap.id.replace(/\D+/g, ''), 10);
      if (!n || seen.has(n)) return;
      seen.set(n, { n, status: m ? clean(m[2]) : '' });
    });
    return [...seen.values()].sort((a, b) => a.n - b.n);
  }

  function tabCounts() {
    const out = {};
    document.querySelectorAll('[id^="solution-tab-item-"]').forEach((b) => {
      const m = (b.getAttribute('aria-label') || '').match(/^(.+?),\s*(\d+)/);
      if (m) out[clean(m[1]).toLowerCase()] = parseInt(m[2], 10);
    });
    return out;
  }

  function selectAllTab() {
    const all = document.querySelector('#solution-tab-item-all');
    if (all && all.getAttribute('aria-pressed') !== 'true') { all.click(); return true; }
    return false;
  }

  function goTo(n) {
    const btns = document.querySelectorAll(`#solutionItem-${n} button`);
    if (!btns.length) return false;
    // There can be a mobile and a desktop chip list; click the visible one.
    const visible = [...btns].find((b) => b.offsetParent !== null) || btns[0];
    visible.click();
    return true;
  }

  function contentRoot() {
    const section = document.querySelector('#questionDescriptionSection');
    if (!section) return null;
    return section.firstElementChild || section;
  }

  // Ancestor of el that is a direct child of container.
  function topChild(el, container) {
    while (el && el.parentElement && el.parentElement !== container) el = el.parentElement;
    return el && el.parentElement === container ? el : null;
  }

  // The solution block sits inside the content root on some tests and after it on others.
  const SOL_IMG = 'img[alt^="Solution" i], img[alt*="solution" i]';
  function solutionBlockEl() {
    const root = contentRoot();
    if (!root) return null;
    const section = root.parentElement;
    const at = [...section.querySelectorAll('h1,h2,h3,h4')].find((h) => /^solution$/i.test(clean(h.textContent)))
      || [...section.querySelectorAll(SOL_IMG)].find((i) => !/^question/i.test(i.alt));
    return at ? topChild(at, root.contains(at) ? root : section) : null;
  }

  function imgInfo(img) {
    return {
      src: abs(img.currentSrc || img.src),
      alt: img.getAttribute('alt') || '',
      complete: img.complete && img.naturalWidth > 0,
      w: img.naturalWidth, h: img.naturalHeight,
    };
  }

  function rectOf(els) {
    const rs = els.filter(Boolean).map((e) => e.getBoundingClientRect()).filter((r) => r.width && r.height);
    if (!rs.length) return null;
    const x = Math.min(...rs.map((r) => r.left)), y = Math.min(...rs.map((r) => r.top));
    const x2 = Math.max(...rs.map((r) => r.right)), y2 = Math.max(...rs.map((r) => r.bottom));
    return { x, y, width: x2 - x, height: y2 - y };
  }

  function parseRange(s) {
    // "13 ~ 13" -> "13", "2.5 ~ 2.7" -> "2.5 – 2.7"
    const m = clean(s).match(/^(-?[\d.]+)\s*~\s*(-?[\d.]+)$/);
    if (!m) return clean(s);
    return m[1] === m[2] ? m[1] : `${m[1]} – ${m[2]}`;
  }

  // ---- typed (HTML + MathJax) content
  const HTML_CONTENT = '[class*="htmlContent"]';
  const MATH = '.MathJax, .MathJax_CHTML, .MathJax_SVG, .MathJax_Display, mjx-container, .katex, math';
  const NOT_SHOWN = 'script, style, button, .sr-only, .MathJax_Preview, .MJX_Assistive_MathML, mjx-assistive-mml, .katex-mathml';

  // Text as the student sees it (formulas once, no screen-reader text). prose: leave formulas out.
  function typedText(el, prose = false) {
    if (!el) return '';
    const c = el.cloneNode(true);
    c.querySelectorAll(NOT_SHOWN + (prose ? ', ' + MATH : '')).forEach((e) => e.remove());
    c.querySelectorAll('p, div, br, li, tr').forEach((e) => e.append(' '));
    return clean(c.textContent);
  }
  function isTyped(block, knownImgs) {
    return !!block && [...block.querySelectorAll(HTML_CONTENT)].some((h) => typedText(h) || h.querySelector(MATH)
      || [...h.querySelectorAll('img')].some((i) => !knownImgs.has(i)));
  }
  // False while MathJax still has formulas to draw, or a picture inside the text is loading.
  function typedReady(el) {
    if (!el) return true;
    const mathPending = [...el.querySelectorAll('script[type^="math/"]')].some((s) => {
      const p = s.previousElementSibling;
      return !p || !/MathJax(?!_Preview)/.test(p.getAttribute('class') || '') || /Processing/.test(p.getAttribute('class') || '');
    }) || [...el.querySelectorAll('math')].some((m) => !m.closest('.MJX_Assistive_MathML, mjx-assistive-mml, .katex-mathml, [class*="MathJax"]'));
    return !mathPending && [...el.querySelectorAll('img')].every((i) => i.complete && i.naturalWidth > 0);
  }

  const typedOptionEls = (root) => [...root.querySelectorAll('[id^="solution-question-option-"]')].filter((e) => /-\d+$/.test(e.id));
  // The option's own label ("2"), its content, and the state the page tells screen readers
  // ("Your answer, correct").
  function typedOption(el) {
    const sr = [...el.querySelectorAll('.sr-only')];
    const labelEl = sr[0] ? sr[0].parentElement : null;
    const content = el.querySelector(HTML_CONTENT) || [...el.querySelectorAll('img')].find((i) => !i.closest('[aria-hidden="true"]')) || null;
    const label = (labelEl ? typedText(labelEl) : '').replace(/[().\s]/g, '') || String(parseInt(el.id.match(/\d+$/)[0], 10) + 1);
    const state = clean(sr.map((e) => e.textContent).join(' '));
    return { label, content, state };
  }
  function readTypedOptions(root) {
    return typedOptionEls(root).map((el) => {
      const { label, content, state } = typedOption(el);
      const img = content && (content.matches('img') ? content : content.querySelector('img'));
      const selected = /your (answer|choice|option)|you (marked|selected)|\bselected\b/i.test(state) && !/not (your|selected)/i.test(state);
      const wrong = /incorrect|wrong/i.test(state);
      return { label, text: (content ? typedText(content) : typedText(el)).slice(0, 300), img: img ? abs(img.src) : null, selected, correct: !wrong && /correct|right/i.test(state), wrong };
    });
  }

  // A clean copy of the typed question (with its options) or solution, laid over the page for one
  // picture. It shows none of the page's answer highlighting, so a retake doesn't give it away.
  const CLEAN_ID = '__jta_clean__';
  function clearClean() { document.getElementById(CLEAN_ID)?.remove(); }
  function cleanView(which) {
    clearClean();
    const root = contentRoot();
    if (!root) return false;
    const copy = (el) => {
      const c = el.cloneNode(true);
      c.querySelectorAll(NOT_SHOWN).forEach((e) => e.remove());
      [c, ...c.querySelectorAll('[id]')].forEach((e) => e.removeAttribute('id'));
      // Even spacing whatever the page's styles are; empty paragraphs are just gaps.
      c.querySelectorAll('p').forEach((p) => { if (!typedText(p) && !p.querySelector('img, svg, table, ' + MATH)) p.remove(); else p.style.margin = '0 0 8px'; });
      [c, ...c.querySelectorAll('img')].forEach((i) => { if (i.tagName === 'IMG') { i.loading = 'eager'; i.style.maxWidth = '100%'; } });
      return c;
    };
    const box = document.createElement('div');
    box.id = CLEAN_ID;
    box.style.cssText = `position:absolute;left:0;top:0;width:720px;box-sizing:border-box;padding:16px 20px;background:#fff;color:#111;z-index:2147483647;font-size:17px;line-height:1.6;font-family:${getComputedStyle(document.body).fontFamily}`;
    if (which === 'question') {
      const block = questionBlockOf(root);
      if (!block) return false;
      box.append(copy(block));
      for (const el of typedOptionEls(root)) {
        const { label, content } = typedOption(el);
        const row = document.createElement('div');
        row.style.cssText = 'display:flex;gap:12px;align-items:flex-start;margin-top:12px';
        const l = document.createElement('div');
        l.style.cssText = 'flex:none;min-width:30px;font-weight:600';
        l.textContent = `(${label})`;
        const body = document.createElement('div');
        body.style.cssText = 'flex:1;min-width:0';
        if (content) body.append(copy(content)); else body.textContent = typedText(el).replace(label, '').trim();
        row.append(l, body); box.append(row);
      }
    } else {
      const block = solutionBlockEl();
      if (!block) return false;
      const c = copy(block);
      [...c.querySelectorAll('h1,h2,h3,h4')].filter((h) => /^solution$/i.test(clean(h.textContent))).forEach((h) => h.remove());
      c.style.cssText += ';padding:0;margin:0;border:0';
      box.append(c);
    }
    document.documentElement.append(box);
    return true;
  }
  // Size of the clean copy in page coordinates, once its pictures are loaded.
  function cleanRect() {
    const box = document.getElementById(CLEAN_ID);
    if (!box) return null;
    box.style.width = Math.ceil(Math.max(box.offsetWidth, box.scrollWidth)) + 'px'; // wide formulas or tables
    box.style.height = 'auto';
    box.style.height = Math.ceil(Math.max(box.getBoundingClientRect().height, box.scrollHeight)) + 'px'; // whole pixels: no page showing at the edge
    const r = box.getBoundingClientRect();
    return {
      x: Math.max(0, r.left + window.scrollX), y: Math.max(0, r.top + window.scrollY),
      width: r.width, height: r.height,
      dpr: window.devicePixelRatio || 1, ready: [...box.querySelectorAll('img')].every((i) => i.complete),
    };
  }

  // The question's own block: the one holding its image, else the one right after the header.
  function questionBlockOf(root) {
    const qImg = root.querySelector('img[alt^="Question" i]');
    return qImg ? topChild(qImg, root) : (root.firstElementChild ? root.firstElementChild.nextElementSibling : null);
  }

  function readOptions(region) {
    if (!region) return [];
    const nodes = [...region.querySelectorAll('[class*="option" i], [id*="option" i], [role="radio"], [role="checkbox"], li')];
    const leaf = nodes.filter((n) => !nodes.some((o) => o !== n && n.contains(o)));
    return leaf.slice(0, 10).map((n) => {
      const clsOf = (e) => (e && typeof e.className === 'string' ? e.className : (e?.className?.baseVal || ''));
      // The marked/correct state can sit on the option, its wrapper or an icon/badge inside it.
      const cls = [n, n.parentElement, ...n.querySelectorAll('*')].slice(0, 30).map(clsOf).join(' ');
      const img = n.querySelector('img');
      const aria = (k) => n.getAttribute(k) === 'true' || !!n.querySelector(`[${k}="true"]`);
      const text = clean(n.innerText || n.textContent);
      return {
        text: text.slice(0, 300),
        img: img ? abs(img.src) : null,
        selected: /select|checked|marked|chosen|your|attempt/i.test(cls.replace(/\b[\w-]*(?:un|not-?|non-?)(?:select|check|mark|attempt)\w*/gi, '')) || aria('aria-checked') || aria('aria-selected') || aria('aria-pressed')
          || n.getAttribute('data-state') === 'checked' || /\b(your answer|you marked|marked by you|your choice)\b/i.test(text),
        correct: /(^|[^n])correct|right|success|green/i.test(cls) && !/incorrect/i.test(cls),
        wrong: /incorrect|wrong|error|danger|red/i.test(cls),
      };
    });
  }

  function read() {
    const root = contentRoot();
    if (!root) return null;

    // Question number from the big badge: <span class="sr-only">Question </span>39
    let number = null;
    const sr = [...root.querySelectorAll('.sr-only')].find((e) => /question/i.test(e.textContent));
    if (sr) number = parseInt(clean(sr.parentElement.textContent).replace(/\D+/g, ''), 10) || null;
    const active = document.querySelector('[id^="solutionItem-"] button[aria-current="true"]');
    if (!number && active) number = parseInt(clean(active.textContent), 10) || null;

    // Header chips: "Marks: -", "Type: Numeric", "<topic>"
    const header = root.firstElementChild;
    let marks = null, type = null; const topics = [];
    if (header) {
      header.querySelectorAll('div[class*="rounded-3xl"]').forEach((chip) => {
        const t = clean(chip.textContent);
        let m;
        if ((m = t.match(/^Marks\s*:\s*(.*)$/i))) marks = m[1] === '-' || m[1] === '' ? null : m[1];
        else if ((m = t.match(/^Type\s*:\s*(.*)$/i))) type = m[1];
        else if (t) topics.push(t);
      });
    }
    const bookmarkBtn = root.querySelector('button[aria-label="Bookmark"]');

    const qImgs = [...root.querySelectorAll('img[alt^="Question" i]')];
    const qImgSet = new Set(qImgs);
    let sImgs = [...root.parentElement.querySelectorAll(SOL_IMG)].filter((i) => !qImgSet.has(i));

    // Blocks (direct children of the content root)
    const solutionBlock = solutionBlockEl();
    // Any image inside the solution area counts, whatever its alt text.
    if (solutionBlock) sImgs = [...new Set([...sImgs, ...[...solutionBlock.querySelectorAll('img')].filter((i) => !qImgSet.has(i) && !i.closest('button'))])];
    // Make lazy images load now instead of waiting to be scrolled to (also data-src style lazy loaders).
    [...qImgs, ...sImgs].forEach((i) => {
      if (i.loading === 'lazy') i.loading = 'eager';
      const ds = i.getAttribute('data-src') || i.getAttribute('data-lazy-src');
      if (ds && (!i.getAttribute('src') || /^data:/.test(i.getAttribute('src')))) i.src = ds;
    });
    const questionBlock = qImgs[0] ? topChild(qImgs[0], root) : (header ? header.nextElementSibling : null);
    const statusEl = root.querySelector('#solution-status-result');
    const statusBlock = statusEl ? topChild(statusEl, root) : null;

    const kids = [...root.children];
    const qi = kids.indexOf(questionBlock), si = kids.includes(solutionBlock) ? kids.indexOf(solutionBlock) : kids.length;
    const answerBlocks = qi >= 0 ? kids.slice(qi + 1, si) : (statusBlock ? [statusBlock] : []);

    // Status / time
    let time = null;
    root.querySelectorAll('tr').forEach((tr) => {
      const tds = tr.querySelectorAll('td');
      if (tds.length >= 2 && /^time$/i.test(clean(tds[0].textContent))) {
        const v = clean(tds[1].textContent);
        time = v === '-' ? null : v;
      }
    });

    const caEl = root.querySelector('#solution-question-correct-answer-label');
    let correctAnswer = null;
    if (caEl) {
      const inner = caEl.querySelector('span');
      correctAnswer = parseRange(inner ? inner.textContent : clean(caEl.textContent).replace(/^Correct Answer\s*:\s*/i, ''));
    }

    const input = root.querySelector('#solution-question-input-box');
    let yourAnswer = input ? clean(input.value) : null;
    if (yourAnswer && /^~?skipped~?$|^~.*~$/i.test(yourAnswer)) yourAnswer = null;

    const typedOptions = readTypedOptions(root);
    const options = typedOptions.length ? typedOptions : readOptions(answerBlocks.find((b) => b !== statusBlock) || null);
    if (!yourAnswer && options.some((o) => o.selected)) {
      yourAnswer = options.map((o, i) => (o.selected ? (o.label || String.fromCharCode(65 + i)) : null)).filter(Boolean).join(', ');
    }

    const questionTyped = isTyped(questionBlock, qImgSet);
    const solutionTyped = isTyped(solutionBlock, new Set(sImgs.filter((i) => /solution/i.test(i.alt))));
    const solutionText = solutionTyped
      ? clean([...solutionBlock.querySelectorAll(HTML_CONTENT)].map((e) => typedText(e)).join(' '))
      : solutionBlock
      ? clean([...solutionBlock.querySelectorAll('span, p, div')].filter((e) => !e.children.length && !e.closest('button') && !/^solution$/i.test(clean(e.textContent))).map((e) => e.textContent).join(' '))
      : '';
    const questionText = questionBlock && (questionTyped || !qImgs.length) ? typedText(questionBlock) : '';

    return {
      number,
      status: statusEl ? clean(statusEl.textContent) : (active ? clean((active.getAttribute('aria-label') || '').split(',')[1]) : null),
      marks, type, topics,
      time,
      correctAnswer,
      yourAnswer,
      options,
      bookmarked: bookmarkBtn ? bookmarkBtn.getAttribute('aria-pressed') === 'true' : false,
      hasVideoSolution: !!(solutionBlock && /video solution/i.test(solutionBlock.textContent)),
      questionImages: qImgs.map(imgInfo),
      solutionImages: sImgs.map(imgInfo),
      questionText,
      solutionText,
      // Typed (HTML + formulas) content: saved as a picture of the whole block, text and figures together.
      questionTyped,
      questionProse: questionTyped || !qImgs.length ? typedText(questionBlock, true) : '',
      questionTypedReady: questionTyped && typedReady(questionBlock) && typedOptionEls(root).every(typedReady),
      solutionTyped,
      solutionTypedReady: solutionTyped && typedReady(solutionBlock),
      answerText: clean(answerBlocks.map((b) => b.innerText).join('\n')).slice(0, 2000),
      imagesReady: qImgs.length > 0 && qImgs.every((i) => i.complete && i.naturalWidth > 0),
      hasSolutionSection: !!solutionBlock,
      // Text/formula solutions (no image): there is real content beyond the heading and buttons.
      solutionHasContent: !!(solutionBlock && solutionText.replace(/loading|please wait|video solution/gi, '').trim().length > 15),
      solutionReady: sImgs.length > 0 && sImgs.every((i) => i.complete && i.naturalWidth > 0),
    };
  }

  // One screen-high slice of the solution block, scrolled into view, for screenshots of
  // solutions written as text/formulas. Returns { rect, more } or null.
  function solutionSlice(i) {
    const el = solutionBlockEl();
    if (!el) return null;
    el.scrollIntoView({ block: 'start' });
    const vh = window.innerHeight;
    // Scroll whatever container holds it so slice i is at the top.
    let sc = el.parentElement;
    while (sc && sc !== document.body && !(sc.scrollHeight > sc.clientHeight + 4 && /(auto|scroll)/.test(getComputedStyle(sc).overflowY))) sc = sc.parentElement;
    const step = Math.max(200, Math.floor((sc && sc !== document.body ? sc.clientHeight : vh) * 0.9));
    if (i > 0) { if (sc && sc !== document.body) sc.scrollTop += step * i; else window.scrollBy(0, step * i); }
    const r = el.getBoundingClientRect();
    const top = Math.max(0, r.top), bottom = Math.min(vh, r.bottom);
    if (bottom - top < 20 || r.width < 20) return null;
    const x = Math.max(0, Math.floor(r.left));
    return {
      rect: { x, y: Math.floor(top), width: Math.min(window.innerWidth - x, Math.ceil(r.width)), height: Math.ceil(bottom - top) },
      more: r.bottom > vh + 4,
    };
  }

  // Scroll a block into view and return its viewport rect, for screenshots.
  function blockRect(which) {
    const root = contentRoot();
    if (!root) return null;
    const qImg = root.querySelector('img[alt^="Question" i]');
    const header = root.firstElementChild;
    const questionBlock = qImg ? topChild(qImg, root) : header?.nextElementSibling;
    const solutionBlock = solutionBlockEl();
    const kids = [...root.children];
    let els = [];
    if (which === 'question') els = [questionBlock];
    else if (which === 'answer') {
      const qi = kids.indexOf(questionBlock), si = kids.includes(solutionBlock) ? kids.indexOf(solutionBlock) : kids.length;
      els = qi >= 0 ? kids.slice(qi + 1, si) : [];
    } else if (which === 'solution') els = [solutionBlock];
    els = els.filter(Boolean);
    if (!els.length) return null;
    els[0].scrollIntoView({ block: 'start' });
    const r = rectOf(els);
    if (!r) return null;
    const vw = window.innerWidth, vh = window.innerHeight;
    const x = Math.max(0, Math.floor(r.x)), y = Math.max(0, Math.floor(r.y));
    return { x, y, width: Math.min(vw - x, Math.ceil(r.width)), height: Math.min(vh - y, Math.ceil(r.height)) };
  }

  function pageInfo() {
    return {
      url: location.href,
      title: document.title,
      isSolutionsPage: !!document.querySelector('#questionDescriptionSection') && chips().length > 0,
      chipCount: chips().length,
      tabs: tabCounts(),
    };
  }

  // Bring the solution into view so lazily rendered solutions appear. Scrolling only the page or
  // only one panel isn't enough when the solution sits in a nested scroll area: scroll every
  // scrollable ancestor, then put the solution itself in view (lazy loaders watch the viewport).
  let clickedFor = null;
  function revealSolution(n) {
    const sec = document.querySelector('#questionDescriptionSection');
    const target = solutionBlockEl() || (sec && sec.lastElementChild) || null;
    for (let el = target || sec; el && el !== document.documentElement; el = el.parentElement) {
      if (el.scrollHeight > el.clientHeight + 4) el.scrollTop = el.scrollHeight;
    }
    window.scrollTo(0, document.body.scrollHeight);
    if (target) target.scrollIntoView({ block: 'center' });
    // A "View solution" / "Text solution" toggle: click it once per question (clicking again would close it).
    if (clickedFor !== n) {
      const solBtn = [...document.querySelectorAll('#questionDescriptionSection button, #questionDescriptionSection [role="tab"]')]
        .find((b) => /^(show|view|see)?\s*(text\s+|written\s+)?solution$/i.test(clean(b.textContent)) && b.getAttribute('aria-pressed') !== 'true' && b.getAttribute('aria-selected') !== 'true');
      if (solBtn) { solBtn.click(); clickedFor = n; }
    }
    return true;
  }

  function scrollTop() {
    const sec = document.querySelector('#questionDescriptionSection');
    if (sec) sec.scrollTop = 0;
    window.scrollTo(0, 0);
  }

  window.__JTA__ = { chips, tabCounts, selectAllTab, goTo, read, blockRect, pageInfo, revealSolution, solutionSlice, scrollTop, cleanView, cleanRect, clearClean };
})();
