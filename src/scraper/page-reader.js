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

  function readOptions(region) {
    if (!region) return [];
    const nodes = [...region.querySelectorAll('[class*="option" i], [id*="option" i], [role="radio"], [role="checkbox"], li')];
    const leaf = nodes.filter((n) => !nodes.some((o) => o !== n && n.contains(o)));
    return leaf.slice(0, 10).map((n) => {
      const cls = (typeof n.className === 'string' ? n.className : '') + ' ' + (n.parentElement?.className || '');
      const img = n.querySelector('img');
      return {
        text: clean(n.innerText || n.textContent).slice(0, 300),
        img: img ? abs(img.src) : null,
        selected: /select|checked|marked|chosen|your/i.test(cls) || n.getAttribute('aria-checked') === 'true',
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
    let sImgs = [...root.querySelectorAll('img[alt^="Solution" i], img[alt*="solution" i]')].filter((i) => !qImgSet.has(i));

    // Blocks (direct children of the content root)
    const solHeading = [...root.querySelectorAll('h1,h2,h3,h4')].find((h) => /^solution$/i.test(clean(h.textContent)));
    const solutionBlock = solHeading ? topChild(solHeading, root) : (sImgs[0] ? topChild(sImgs[0], root) : null);
    // Any image inside the solution area counts, whatever its alt text.
    if (solutionBlock) sImgs = [...new Set([...sImgs, ...[...solutionBlock.querySelectorAll('img')].filter((i) => !qImgSet.has(i) && !i.closest('button'))])];
    // Make lazy images load now instead of waiting to be scrolled to.
    [...qImgs, ...sImgs].forEach((i) => { if (i.loading === 'lazy') i.loading = 'eager'; });
    const questionBlock = qImgs[0] ? topChild(qImgs[0], root) : (header ? header.nextElementSibling : null);
    const statusEl = root.querySelector('#solution-status-result');
    const statusBlock = statusEl ? topChild(statusEl, root) : null;

    const kids = [...root.children];
    const qi = kids.indexOf(questionBlock), si = solutionBlock ? kids.indexOf(solutionBlock) : kids.length;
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

    const options = readOptions(answerBlocks.find((b) => b !== statusBlock) || null);
    if (!yourAnswer && options.some((o) => o.selected)) {
      yourAnswer = options.map((o, i) => (o.selected ? String.fromCharCode(65 + i) : null)).filter(Boolean).join(', ');
    }

    const solutionText = solutionBlock
      ? clean([...solutionBlock.querySelectorAll('span, p, div')].filter((e) => !e.children.length && !e.closest('button') && !/^solution$/i.test(clean(e.textContent))).map((e) => e.textContent).join(' '))
      : '';
    const questionText = questionBlock && !qImgs.length ? clean(questionBlock.innerText) : '';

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
      answerText: clean(answerBlocks.map((b) => b.innerText).join('\n')).slice(0, 2000),
      imagesReady: qImgs.length > 0 && [...qImgs, ...sImgs].every((i) => i.complete && i.naturalWidth > 0),
      hasSolutionSection: !!solutionBlock,
      solutionReady: sImgs.length > 0 && sImgs.every((i) => i.complete && i.naturalWidth > 0),
    };
  }

  // Scroll a block into view and return its viewport rect, for screenshots.
  function blockRect(which) {
    const root = contentRoot();
    if (!root) return null;
    const qImg = root.querySelector('img[alt^="Question" i]');
    const header = root.firstElementChild;
    const questionBlock = qImg ? topChild(qImg, root) : header?.nextElementSibling;
    const solHeading = [...root.querySelectorAll('h1,h2,h3,h4')].find((h) => /^solution$/i.test(clean(h.textContent)));
    const solutionBlock = solHeading ? topChild(solHeading, root) : null;
    const kids = [...root.children];
    let els = [];
    if (which === 'question') els = [questionBlock];
    else if (which === 'answer') {
      const qi = kids.indexOf(questionBlock), si = solutionBlock ? kids.indexOf(solutionBlock) : kids.length;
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

  // Scroll the question panel (and page) to the bottom so lazily rendered solutions appear.
  function revealSolution() {
    const sec = document.querySelector('#questionDescriptionSection');
    if (sec) sec.scrollTop = sec.scrollHeight;
    window.scrollTo(0, document.body.scrollHeight);
    const solBtn = [...document.querySelectorAll('#questionDescriptionSection button')].find((b) => /^(show|view)\s+(text\s+)?solution$/i.test(clean(b.textContent)));
    if (solBtn) solBtn.click();
    return true;
  }

  window.__JTA__ = { chips, tabCounts, selectAllTab, goTo, read, blockRect, pageInfo, revealSolution };
})();
