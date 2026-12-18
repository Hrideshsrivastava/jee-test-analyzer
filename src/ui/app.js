/* JEE Test Analyzer — UI (plain JS, no framework). */
'use strict';

const $view = document.getElementById('view');

// ---------------------------------------------------------------- helpers
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const imgUrl = (testId, file) => `jta://img/${encodeURIComponent(testId)}/${encodeURIComponent(file)}`;
const STATUS = {
  correct: { label: 'Correct' },
  incorrect: { label: 'Incorrect' },
  partial: { label: 'Partially correct' },
  skipped: { label: 'Skipped' },
  review: { label: 'Marked for review' },
};
const STATUS_ORDER = ['correct', 'incorrect', 'partial', 'skipped', 'review'];
const CONFIDENCE = ['Sure', '50-50', 'Guessed', 'Didn\'t know'];
const DIFFICULTY = ['Easy', 'Medium', 'Hard'];
const REATTEMPT = ['Not yet', 'Solved', 'Still stuck'];

const statusOf = (q) => q.analysis?.statusOverride || q.status || 'skipped';
const subjectOf = (q) => q.subject || 'Unassigned';
const isAnalysed = (q) => {
  const a = q.analysis || {};
  return !!(a.done || (a.mistakes && a.mistakes.length) || (a.notes && a.notes.trim()) || (a.tags && a.tags.length) || (a.attachments && a.attachments.length));
};
const fmtTime = (sec) => {
  if (sec == null) return '—';
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return h ? `${h}h ${m}m` : m ? `${m}m ${String(s).padStart(2, '0')}s` : `${s}s`;
};
const fmtClock = (sec) => {
  const neg = sec < 0; sec = Math.abs(Math.round(sec));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return (neg ? '-' : '') + (h ? `${h}:${String(m).padStart(2, '0')}` : `${m}`) + ':' + String(s).padStart(2, '0');
};
const fmtDate = (d) => { try { return new Date(d).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }); } catch { return d || ''; } };
const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), 2200);
}

function counts(questions) {
  const c = { total: questions.length, correct: 0, incorrect: 0, partial: 0, skipped: 0, review: 0, marks: 0, hasMarks: false, time: 0, hasTime: false, analysed: 0 };
  for (const q of questions) {
    c[statusOf(q)] = (c[statusOf(q)] || 0) + 1;
    if (q.marks != null) { c.marks += q.marks; c.hasMarks = true; }
    if (q.timeSec != null) { c.time += q.timeSec; c.hasTime = true; }
    if (q.analysis?.analysisSec) c.analysisTime = (c.analysisTime || 0) + q.analysis.analysisSec;
    if (isAnalysed(q)) c.analysed++;
  }
  c.attempted = c.correct + c.incorrect + c.partial;
  c.accuracy = pct(c.correct, c.attempted);
  return c;
}

function statusBar(c, title = '') {
  const parts = STATUS_ORDER.filter((s) => c[s] > 0)
    .map((s) => `<i class="${s}" style="flex:${c[s]}" title="${STATUS[s].label}: ${c[s]}"></i>`).join('');
  return `<div class="sbar" role="img" aria-label="${esc(title)} ${STATUS_ORDER.filter((s) => c[s]).map((s) => `${STATUS[s].label} ${c[s]}`).join(', ')}">${parts}</div>`;
}
function statusLegend(c) {
  return `<div class="legend">${STATUS_ORDER.filter((s) => c[s] > 0).map((s) => `<span><i style="background:var(--${s})"></i>${STATUS[s].label}</span>`).join('')}</div>`;
}

function barList(rows, { empty = 'Nothing yet' } = {}) {
  if (!rows.length) return `<p class="muted small">${esc(empty)}</p>`;
  const max = Math.max(...rows.map((r) => r.value));
  return `<div class="bars">${rows.map((r) => `
    <span class="name">${esc(r.label)}</span>
    <span class="track" title="${esc(r.label)}: ${r.value}"><span class="fill" style="display:block;width:${(r.value / max) * 100}%"></span></span>
    <span class="val">${r.value}</span>`).join('')}</div>`;
}

function tally(list, key) {
  const m = new Map();
  for (const item of list) for (const k of [].concat(key(item) || [])) if (k) m.set(k, (m.get(k) || 0) + 1);
  return [...m.entries()].map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value);
}

let SETTINGS = null;
async function settings() { if (!SETTINGS) SETTINGS = await api.settings.get(); return SETTINGS; }
async function saveSettings(s) { SETTINGS = await api.settings.save(s); return SETTINGS; }

function modal(html, onMount) {
  const bg = document.createElement('div');
  bg.className = 'modal-bg';
  bg.innerHTML = `<div class="modal" role="dialog" aria-modal="true">${html}</div>`;
  const close = () => { bg.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  bg.addEventListener('mousedown', (e) => { if (e.target === bg) close(); });
  document.addEventListener('keydown', onKey);
  document.body.appendChild(bg);
  onMount?.(bg.querySelector('.modal'), close);
  return close;
}

// ---------------------------------------------------------------- router
const routes = [
  [/^#?\/?$/, viewHome],
  [/^#\/import$/, viewImport],
  [/^#\/test\/([\w-]+)$/, viewTest],
  [/^#\/test\/([\w-]+)\/q\/(\d+)$/, viewQuestion],
  [/^#\/revision$/, viewRevision],
  [/^#\/settings$/, viewSettings],
];
let cleanup = null;
async function route() {
  if (cleanup) { try { cleanup(); } catch {} cleanup = null; }
  const hash = location.hash || '#/';
  document.querySelectorAll('[data-nav]').forEach((a) => {
    const n = a.dataset.nav;
    a.classList.toggle('active', (n === 'home' && (hash === '#/' || hash.startsWith('#/test'))) || hash.startsWith('#/' + n));
  });
  for (const [re, fn] of routes) {
    const m = hash.match(re);
    if (m) {
      try { cleanup = (await fn(...m.slice(1))) || null; }
      catch (e) { console.error(e); $view.innerHTML = `<div class="empty"><h2>Something went wrong</h2><p>${esc(e.message)}</p><a class="btn" href="#/">Back to tests</a></div>`; }
      return;
    }
  }
  location.hash = '#/';
}
window.addEventListener('hashchange', route);

// ---------------------------------------------------------------- home
async function viewHome() {
  const tests = await api.tests.list();
  if (!tests.length) {
    $view.innerHTML = `
      <div class="card empty">
        <h2>No tests yet</h2>
        <p>Import your first test to start analysing it question by question.</p>
        <ol class="steps">
          <li>Open your test's <b>Solutions</b> page on the test website and copy the link.</li>
          <li>Click <b>+ Import test</b> and paste the link.</li>
          <li>A browser window opens. Log in there the first time (it remembers you after that).</li>
          <li>The app goes through every question and saves the question, solution and your answer on this computer.</li>
        </ol>
        <a class="btn primary" href="#/import">+ Import test</a>
      </div>`;
    return;
  }
  const all = tests.flatMap((t) => t.questions);
  const mistakes = tally(all, (q) => q.analysis?.mistakes);
  const total = counts(all);
  $view.innerHTML = `
    <div class="page-head"><h1>Your tests</h1></div>
    <div class="tiles">
      <div class="tile"><div class="label">Tests</div><div class="value">${tests.length}</div></div>
      <div class="tile"><div class="label">Questions analysed</div><div class="value">${total.analysed}</div><div class="sub">of ${total.total}</div></div>
      <div class="tile"><div class="label">Overall accuracy</div><div class="value">${total.accuracy}%</div><div class="sub">${total.correct} correct of ${total.attempted} attempted</div></div>
      <div class="tile"><div class="label">Most common mistake</div><div class="value" style="font-size:18px">${esc(mistakes[0]?.label || '—')}</div><div class="sub">${mistakes[0] ? mistakes[0].value + ' questions' : 'Tag mistakes while analysing'}</div></div>
    </div>
    <div class="test-cards">
      ${tests.map((t) => {
        const c = counts(t.questions);
        return `<a class="card test-card" href="#/test/${t.id}">
          <h2>${esc(t.name)}</h2>
          <div class="muted small">${esc(fmtDate(t.takenOn || t.importedAt))} · ${c.total} questions</div>
          <div class="meta">
            ${c.hasMarks ? `<span>Score <b>${c.marks}</b></span>` : ''}
            <span>Correct <b>${c.correct}</b></span><span>Incorrect <b>${c.incorrect}</b></span><span>Skipped <b>${c.skipped}</b></span>
            <span>Accuracy <b>${c.accuracy}%</b></span>
          </div>
          ${statusBar(c, 'Question status:')}
          <div class="progress" title="Analysed ${c.analysed} of ${c.total}"><i style="width:${pct(c.analysed, c.total)}%"></i></div>
          <div class="muted small" style="margin-top:4px">Analysed ${c.analysed} / ${c.total}</div>
        </a>`;
      }).join('')}
    </div>`;
}

// ---------------------------------------------------------------- import
let importState = { running: false, lines: [], done: 0, total: 0, resultId: null, error: null };
async function viewImport() {
  const render = () => {
    const s = importState;
    $view.innerHTML = `
      <div class="page-head"><h1>Import a test</h1></div>
      <div class="card" style="max-width:820px">
        <label class="field"><span>Link to the test's solutions page</span>
          <input id="url" type="url" placeholder="https://…" ${s.running ? 'disabled' : ''} value="${esc(s.url || '')}">
        </label>
        <label class="row check" style="margin:2px 0 14px;gap:8px;align-items:flex-start"><input type="checkbox" id="withsol" ${localStorage.getItem('jta-import-solutions') === '0' ? '' : 'checked'} ${s.running ? 'disabled' : ''} style="width:auto;margin-top:3px">
          <span><b>Load solutions</b> with the questions<br><span class="muted small">Slower: each question gets up to 15 seconds for its solution to load. Untick for a faster import; the Solution section then stays empty.</span></span></label>
        <div class="row">
          <button id="go" class="btn primary" ${s.running ? 'disabled' : ''}>Start import</button>
          ${s.running ? '<button id="show" class="btn">Show test window</button><button id="cancel" class="btn danger">Cancel</button>' : ''}
          ${s.resultId ? `<a class="btn" href="#/test/${s.resultId}">Open imported test →</a>` : ''}
        </div>
        <p class="muted small" style="margin-top:12px">
          A browser window opens with the link. <b>The first time, log in there.</b> The app remembers the login for next time.
          Once the solutions page shows the questions, the app clicks through each one by itself. Don't close that window until it finishes.
        </p>
        ${s.lines.length || s.running ? `
          <div class="bigbar"><i style="width:${s.total ? pct(s.done, s.total) : (s.running ? 3 : 0)}%"></i></div>
          <div class="muted small">${s.total ? `${s.done} / ${s.total} questions` : (s.running ? 'Waiting for the page…' : '')}</div>
          <div class="log" id="log">${esc(s.lines.join('\n'))}</div>` : ''}
        ${s.error ? `<p style="color:var(--incorrect-text);margin-top:12px"><b>Import stopped:</b> ${esc(s.error)}</p>` : ''}
      </div>`;
    const log = document.getElementById('log'); if (log) log.scrollTop = log.scrollHeight;
    document.getElementById('go')?.addEventListener('click', start);
    document.getElementById('url')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') start(); });
    document.getElementById('show')?.addEventListener('click', () => api.importer.show());
    document.getElementById('cancel')?.addEventListener('click', () => api.importer.cancel());
  };
  const start = async () => {
    const url = document.getElementById('url').value.trim();
    if (!url) return toast('Paste the test link first');
    const solutions = document.getElementById('withsol').checked;
    localStorage.setItem('jta-import-solutions', solutions ? '1' : '0');
    importState = { running: true, lines: [], done: 0, total: 0, resultId: null, error: null, url };
    render();
    try {
      const r = await api.importer.start(url, { solutions });
      importState.resultId = r.id;
      toast(`Imported ${r.count} questions`);
      location.hash = `#/test/${r.id}`;
    } catch (e) {
      importState.error = String(e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
    } finally {
      importState.running = false;
      if (location.hash === '#/import') render();
    }
  };
  const off = api.importer.onProgress((p) => {
    importState.lines.push(p.msg);
    if (p.total) { importState.total = p.total; importState.done = p.done || 0; }
    if (location.hash === '#/import') render();
  });
  render();
  if (!importState.running) document.getElementById('url')?.focus();
  return off;
}

// ---------------------------------------------------------------- test overview
const gridFilter = { status: '', subject: '', unanalysed: false, topic: '', topicBy: 'topic', testId: null };
try { gridFilter.topicBy = localStorage.getItem('jta-topic-by') === 'chapter' ? 'chapter' : 'topic'; } catch {}
// Group key for the topic-wise view: the topic shown on the test site, or the chapter.
const topicOf = (q, by) => (by === 'chapter' ? q.chapter || 'No chapter' : q.topic || q.chapter || 'No topic');

async function viewTest(id) {
  const t = await api.tests.get(id);
  const S = await settings();
  const qs = t.questions;
  const c = counts(qs);
  const subjects = [...new Set(qs.map(subjectOf))];
  const bySubject = subjects.map((s) => ({ s, c: counts(qs.filter((q) => subjectOf(q) === s)) }));
  const mistakes = tally(qs, (q) => q.analysis?.mistakes);
  if (gridFilter.testId !== id) Object.assign(gridFilter, { status: '', subject: '', unanalysed: false, topic: '', testId: id });
  const byTopic = (by) => {
    const m = new Map();
    for (const q of qs) { const k = topicOf(q, by); if (!m.has(k)) m.set(k, []); m.get(k).push(q); }
    return [...m.entries()].map(([k, list]) => ({ k, c: counts(list) }))
      .sort((a, b) => (b.c.total - b.c.correct) - (a.c.total - a.c.correct) || b.c.total - a.c.total || a.k.localeCompare(b.k));
  };
  const tags = tally(qs, (q) => q.analysis?.tags);
  const unanalysed = qs.find((q) => !isAnalysed(q));

  $view.innerHTML = `
    <div class="page-head">
      <a class="btn ghost" href="#/">← Tests</a>
      <input id="tname" type="text" value="${esc(t.name)}" style="font-size:20px;font-weight:700;flex:1;min-width:240px;border-color:transparent;background:transparent" aria-label="Test name">
      <label class="row small muted">Taken on <input id="tdate" type="date" value="${esc(t.takenOn || '')}" style="width:auto"></label>
      ${unanalysed ? `<a class="btn primary" href="#/test/${t.id}/q/${unanalysed.n}">${c.analysed ? 'Continue analysis' : 'Start analysis'} →</a>` : `<a class="btn primary" href="#/test/${t.id}/q/${qs[0]?.n || 1}">Review questions →</a>`}
    </div>
    <div class="tiles">
      ${c.hasMarks ? `<div class="tile"><div class="label">Score</div><div class="value">${c.marks}</div><div class="sub">from site marks</div></div>` : ''}
      <div class="tile"><div class="label">Correct</div><div class="value" style="color:var(--correct-text)">${c.correct}</div></div>
      <div class="tile"><div class="label">Incorrect</div><div class="value" style="color:var(--incorrect-text)">${c.incorrect}</div></div>
      <div class="tile"><div class="label">Skipped</div><div class="value">${c.skipped}</div></div>
      <div class="tile"><div class="label">Accuracy</div><div class="value">${c.accuracy}%</div><div class="sub">of attempted</div></div>
      ${c.hasTime ? `<div class="tile"><div class="label">Time spent</div><div class="value">${fmtTime(c.time)}</div></div>` : ''}
      ${c.analysisTime ? `<div class="tile"><div class="label">Analysis time</div><div class="value">${fmtTime(c.analysisTime)}</div><div class="sub">time you spent reviewing</div></div>` : ''}
      <div class="tile"><div class="label">Analysed</div><div class="value">${c.analysed}<span class="muted" style="font-size:15px"> / ${c.total}</span></div></div>
    </div>

    <div class="grid cols-2" style="margin-bottom:16px">
      <div class="card">
        <div class="row" style="margin-bottom:10px"><h2 class="grow">Subject-wise</h2><button id="redetect" class="btn sm" title="Read subjects and chapters again from the page data saved at import">Re-detect subjects</button><button id="assign" class="btn sm">Assign subjects</button></div>
        <table class="data">
          <thead><tr><th>Subject</th><th class="n">Qs</th><th class="n">Correct</th><th class="n">Wrong</th><th class="n">Skipped</th>${c.hasMarks ? '<th class="n">Marks</th>' : ''}<th class="n">Acc.</th><th style="width:28%">Status</th></tr></thead>
          <tbody>${bySubject.map(({ s, c: sc }) => `
            <tr class="click" data-subject="${esc(s)}"><td>${esc(s)} <button class="btn sm ghost" data-rename="${esc(s)}" title="Rename this subject" aria-label="Rename ${esc(s)}">✎</button></td><td class="n">${sc.total}</td><td class="n">${sc.correct}</td><td class="n">${sc.incorrect}</td><td class="n">${sc.skipped}</td>${c.hasMarks ? `<td class="n">${sc.marks}</td>` : ''}<td class="n">${sc.accuracy}%</td><td>${statusBar(sc, s)}</td></tr>`).join('')}
          </tbody>
        </table>
        <div style="margin-top:10px">${statusLegend(c)}</div>
        ${subjects.length === 1 && subjects[0] === 'Unassigned' ? '<p class="muted small">Subjects weren\'t detected automatically. Use <b>Assign subjects</b> to split questions by number range (e.g. 1–25 Physics).</p>' : ''}
      </div>
      <div class="card">
        <h2 style="margin-bottom:12px">Why marks were lost</h2>
        ${barList(mistakes, { empty: 'Tag a mistake type on each wrong or skipped question while analysing, and the breakdown appears here.' })}
        ${tags.length ? `<h3 style="margin:16px 0 8px">Tags</h3><div class="chips">${tags.map((x) => `<span class="tag">${esc(x.label)} · ${x.value}</span>`).join('')}</div>` : ''}
      </div>
    </div>

    <div class="grid cols-2" style="margin-bottom:16px">
      <div class="card">
        <div class="row" style="margin-bottom:6px"><h2 class="grow">Topic-wise</h2>
          <div class="seg" id="topicby"><button data-by="topic" class="${gridFilter.topicBy === 'topic' ? 'on' : ''}">Topic</button><button data-by="chapter" class="${gridFilter.topicBy === 'chapter' ? 'on' : ''}">Chapter</button></div></div>
        <p class="muted small" style="margin:0 0 8px">Weakest first. Click a ${gridFilter.topicBy} to see all its questions.</p>
        <div class="topic-table" id="topics"></div>
      </div>
      <div class="card">
        <h2 style="margin-bottom:8px">My reflection on this test</h2>
        <textarea id="tnotes" rows="6" placeholder="What went well, what went wrong overall (time management, order of attempting, panic, etc.), and what to change next time…">${esc(t.notes || '')}</textarea>
        <div class="row" style="margin-top:10px">
          <span class="saved grow" id="tsaved" style="text-align:left"></span>
          ${t.sourceUrl ? `<a class="btn sm" href="${esc(t.sourceUrl)}" target="_blank">Open original page</a>` : ''}
          <button id="del" class="btn sm danger">Delete test</button>
        </div>
      </div>
    </div>

    <div class="card">
      <div class="row" style="margin-bottom:14px">
        <h2 class="grow">Questions</h2>
        <select id="fstatus" style="width:auto"><option value="">All statuses</option>${STATUS_ORDER.map((s) => `<option value="${s}" ${gridFilter.status === s ? 'selected' : ''}>${STATUS[s].label}</option>`).join('')}</select>
        <select id="fsubject" style="width:auto"><option value="">All subjects</option>${subjects.map((s) => `<option ${gridFilter.subject === s ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select>
        <label class="row small"><input type="checkbox" id="funan" ${gridFilter.unanalysed ? 'checked' : ''}> Not analysed yet</label>
      </div>
      <div id="ftopic"></div>
      <div id="qgrid"></div>
      <div class="legend" style="margin-top:12px">${STATUS_ORDER.filter((s) => c[s]).map((s) => `<span><i style="background:var(--${s})"></i>${STATUS[s].label}</span>`).join('')}<span><i style="background:var(--accent);border-radius:50%"></i>Analysed</span><span>★ Revisit</span></div>
    </div>`;

  const renderTopics = () => {
    const rows = byTopic(gridFilter.topicBy);
    document.getElementById('topics').innerHTML = `<table class="data">
      <thead><tr><th>${gridFilter.topicBy === 'chapter' ? 'Chapter' : 'Topic'}</th><th class="n">Qs</th><th class="n">✓</th><th class="n">✗</th><th class="n">Skip</th><th style="width:26%">Status</th></tr></thead>
      <tbody>${rows.map(({ k, c: tc }) => `<tr class="click ${gridFilter.topic === k ? 'sel' : ''}" data-topic="${esc(k)}" tabindex="0">
        <td>${esc(k)}</td><td class="n">${tc.total}</td><td class="n">${tc.correct}</td><td class="n">${tc.incorrect}</td><td class="n">${tc.skipped}</td><td>${statusBar(tc, k)}</td></tr>`).join('')}</tbody></table>`;
  };
  const renderGrid = () => {
    const f = (q) => (!gridFilter.status || statusOf(q) === gridFilter.status) && (!gridFilter.subject || subjectOf(q) === gridFilter.subject) && (!gridFilter.unanalysed || !isAnalysed(q))
      && (!gridFilter.topic || topicOf(q, gridFilter.topicBy) === gridFilter.topic);
    document.getElementById('ftopic').innerHTML = gridFilter.topic
      ? `<div class="row" style="margin:-4px 0 12px"><span class="chip on">${gridFilter.topicBy === 'chapter' ? 'Chapter' : 'Topic'}: ${esc(gridFilter.topic)} <span class="x" id="clrtopic" role="button" aria-label="Clear topic filter">✕</span></span>
         ${(() => { const first = qs.find(f); return first ? `<a class="btn sm primary" href="#/test/${t.id}/q/${first.n}">Review these questions →</a>` : ''; })()}</div>` : '';
    document.getElementById('clrtopic')?.addEventListener('click', () => { gridFilter.topic = ''; saveNav(); renderTopics(); renderGrid(); });
    const groups = subjects.map((s) => ({ s, list: qs.filter((q) => subjectOf(q) === s && f(q)) })).filter((g) => g.list.length);
    document.getElementById('qgrid').innerHTML = groups.length ? groups.map((g) => `
      <div class="qgroup">${subjects.length > 1 ? `<h3>${esc(g.s)}</h3>` : ''}
        <div class="qgrid">${g.list.map((q) => `<a class="qchip ${statusOf(q)}" href="#/test/${t.id}/q/${q.n}" title="Q${q.n} · ${STATUS[statusOf(q)].label}${q.topic ? ' · ' + esc(q.topic) : ''}">${q.n}${isAnalysed(q) ? '<span class="dot"></span>' : ''}${q.analysis?.revisit ? '<span class="star">★</span>' : ''}</a>`).join('')}</div>
      </div>`).join('') : '<p class="muted">No questions match these filters.</p>';
  };
  const saveNav = () => sessionStorage.setItem('jta-nav-filter', JSON.stringify(gridFilter));
  renderTopics();
  renderGrid();
  saveNav();
  const onF = () => {
    gridFilter.status = document.getElementById('fstatus').value;
    gridFilter.subject = document.getElementById('fsubject').value;
    gridFilter.unanalysed = document.getElementById('funan').checked;
    saveNav();
    renderGrid();
  };
  const pickTopic = (k) => {
    gridFilter.topic = gridFilter.topic === k ? '' : k;
    saveNav(); renderTopics(); renderGrid();
    if (gridFilter.topic) document.getElementById('ftopic').scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  document.getElementById('topics').addEventListener('click', (e) => { const tr = e.target.closest('[data-topic]'); if (tr) pickTopic(tr.dataset.topic); });
  document.getElementById('topics').addEventListener('keydown', (e) => { const tr = e.target.closest('[data-topic]'); if (tr && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); pickTopic(tr.dataset.topic); } });
  document.getElementById('topicby').addEventListener('click', (e) => {
    const b = e.target.closest('[data-by]'); if (!b || b.dataset.by === gridFilter.topicBy) return;
    gridFilter.topicBy = b.dataset.by; gridFilter.topic = '';
    try { localStorage.setItem('jta-topic-by', gridFilter.topicBy); } catch {}
    route();
  });
  ['fstatus', 'fsubject', 'funan'].forEach((x) => document.getElementById(x).addEventListener('change', onF));
  document.querySelectorAll('[data-rename]').forEach((b) => b.addEventListener('click', (e) => {
    e.stopPropagation();
    const from = b.dataset.rename;
    modal(`<h2>Rename subject</h2><p class="muted small">Renames "${esc(from)}" for all ${qs.filter((q) => subjectOf(q) === from).length} questions in this test.</p>
      <input type="text" id="rn" list="rn-list" value="${esc(from === 'Unassigned' ? '' : from)}" placeholder="e.g. Physics">
      <datalist id="rn-list">${S.subjects.map((x) => `<option value="${esc(x)}">`).join('')}</datalist>
      <div class="row" style="justify-content:flex-end;margin-top:16px"><button class="btn" id="rn-x">Cancel</button><button class="btn primary" id="rn-ok">Rename</button></div>`,
    (m, close) => {
      const inp = m.querySelector('#rn'); inp.focus(); inp.select();
      const ok = async () => {
        const to = inp.value.trim(); if (!to) return;
        await api.tests.renameSubject(id, from, to);
        const st = await settings(); if (!st.subjects.includes(to)) await saveSettings({ ...st, subjects: [...st.subjects, to] });
        close(); toast('Subject renamed'); route();
      };
      m.querySelector('#rn-ok').addEventListener('click', ok);
      inp.addEventListener('keydown', (e2) => { if (e2.key === 'Enter') ok(); });
      m.querySelector('#rn-x').addEventListener('click', close);
    });
  }));
  document.getElementById('redetect').addEventListener('click', async () => {
    try {
      const r = await api.tests.redetect(id);
      toast(`Subjects found for ${r.subjects}/${r.total}, chapters for ${r.chapters}${r.placeholders ? ` (${r.placeholders} unnamed: rename with ✎)` : ''}`);
      route();
    } catch (e) { toast(String(e.message).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')); }
  });
  document.querySelectorAll('tr[data-subject]').forEach((tr) => tr.addEventListener('click', () => {
    gridFilter.subject = tr.dataset.subject; document.getElementById('fsubject').value = tr.dataset.subject; onF();
    document.getElementById('qgrid').scrollIntoView({ behavior: 'smooth', block: 'center' });
  }));

  const saveMeta = debounce(async () => {
    const fresh = await api.tests.get(id);
    fresh.name = document.getElementById('tname').value.trim() || fresh.name;
    fresh.takenOn = document.getElementById('tdate').value;
    fresh.notes = document.getElementById('tnotes').value;
    await api.tests.save(fresh);
    document.getElementById('tsaved').textContent = 'Saved ✓';
  }, 500);
  ['tname', 'tdate', 'tnotes'].forEach((x) => document.getElementById(x).addEventListener('input', () => { document.getElementById('tsaved').textContent = 'Saving…'; saveMeta(); }));
  document.getElementById('del').addEventListener('click', async () => { if (await api.tests.remove(id)) { toast('Test deleted'); location.hash = '#/'; } });
  document.getElementById('assign').addEventListener('click', () => assignSubjectsModal(t, S));
}

function assignSubjectsModal(t, S) {
  const nums = t.questions.map((q) => q.n);
  const max = Math.max(...nums), min = Math.min(...nums);
  const third = Math.ceil((max - min + 1) / 3);
  let rows = [
    { from: min, to: min + third - 1, subject: S.subjects[0] || 'Physics' },
    { from: min + third, to: min + 2 * third - 1, subject: S.subjects[1] || 'Chemistry' },
    { from: min + 2 * third, to: max, subject: S.subjects[2] || 'Mathematics' },
  ];
  modal(`
    <h2>Assign subjects by question number</h2>
    <p class="muted small">Set which question numbers belong to which subject. This overwrites the subject for those questions.</p>
    <div class="row" style="margin:10px 0 14px">
      <span class="small muted">Presets:</span>
      <button class="btn sm" data-preset="thirds">Split in 3 equal parts</button>
      <button class="btn sm" data-preset="main">JEE Main (25 each)</button>
      <button class="btn sm" data-preset="main30">Old JEE Main (30 each)</button>
    </div>
    <div class="range-row small muted"><span>From Q</span><span>To Q</span><span>Subject</span><span></span></div>
    <div id="ranges"></div>
    <button class="btn sm" id="addr">+ Add range</button>
    <datalist id="subjlist">${S.subjects.map((s) => `<option value="${esc(s)}">`).join('')}</datalist>
    <div class="row" style="justify-content:flex-end;margin-top:18px"><button class="btn" id="cx">Cancel</button><button class="btn primary" id="apply">Apply</button></div>
  `, (m, close) => {
    const draw = () => {
      m.querySelector('#ranges').innerHTML = rows.map((r, i) => `
        <div class="range-row">
          <input type="number" data-i="${i}" data-k="from" value="${r.from}">
          <input type="number" data-i="${i}" data-k="to" value="${r.to}">
          <input type="text" list="subjlist" data-i="${i}" data-k="subject" value="${esc(r.subject)}">
          <button class="btn sm ghost" data-del="${i}" aria-label="Remove">✕</button>
        </div>`).join('');
    };
    draw();
    m.addEventListener('input', (e) => { const { i, k } = e.target.dataset; if (i != null) rows[i][k] = k === 'subject' ? e.target.value : parseInt(e.target.value, 10); });
    m.addEventListener('click', (e) => {
      if (e.target.dataset.del != null) { rows.splice(+e.target.dataset.del, 1); draw(); }
      const p = e.target.dataset.preset;
      if (p) {
        const size = p === 'main' ? 25 : p === 'main30' ? 30 : third;
        rows = [0, 1, 2].map((k) => ({ from: min + k * size, to: k === 2 && p === 'thirds' ? max : min + (k + 1) * size - 1, subject: ['Physics', 'Chemistry', 'Mathematics'][k] }));
        draw();
      }
    });
    m.querySelector('#addr').addEventListener('click', () => { rows.push({ from: max, to: max, subject: '' }); draw(); });
    m.querySelector('#cx').addEventListener('click', close);
    m.querySelector('#apply').addEventListener('click', async () => {
      const fresh = await api.tests.get(t.id);
      for (const q of fresh.questions) {
        const r = rows.find((x) => q.n >= x.from && q.n <= x.to && x.subject);
        if (r) q.subject = r.subject.trim();
      }
      await api.tests.save(fresh);
      const s = await settings();
      const newSubs = rows.map((r) => r.subject.trim()).filter((x) => x && !s.subjects.includes(x));
      if (newSubs.length) await saveSettings({ ...s, subjects: [...s.subjects, ...newSubs] });
      close(); toast('Subjects updated'); route();
    });
  });
}

// ---------------------------------------------------------------- question view
let showSolution = localStorage.getItem('jta-show-solution') === '1';

async function viewQuestion(id, nStr) {
  const n = parseInt(nStr, 10);
  const t = await api.tests.get(id);
  const S = await settings();
  const q = t.questions.find((x) => x.n === n);
  if (!q) { location.hash = `#/test/${id}`; return; }
  q.analysis = q.analysis || {};
  const a = q.analysis;

  // Navigation honours the filter chosen on the overview page.
  let navF = {}; try { navF = JSON.parse(sessionStorage.getItem('jta-nav-filter') || '{}'); } catch {}
  if (navF.testId && navF.testId !== id) navF = {};
  // The overview can filter by chapter through topic + topicBy; the drawer keeps chapter and topic apart.
  if (navF.topicBy === 'chapter' && navF.topic) { navF.chapter = navF.topic; navF.topic = ''; navF.topicBy = 'topic'; }
  const passExcept = (x, skip) => (skip === 'status' || !navF.status || statusOf(x) === navF.status)
    && (skip === 'subject' || !navF.subject || subjectOf(x) === navF.subject)
    && (skip === 'chapter' || !navF.chapter || topicOf(x, 'chapter') === navF.chapter)
    && (skip === 'topic' || !navF.topic || topicOf(x, 'topic') === navF.topic)
    && (skip === 'difficulty' || !navF.difficulty || (navF.difficulty === 'none' ? !x.analysis?.difficulty : x.analysis?.difficulty === navF.difficulty));
  const pass = (x) => passExcept(x);
  let list = t.questions.filter(pass);
  if (!list.includes(q)) list = t.questions;
  const idx = list.indexOf(q);
  const prev = list[idx - 1], next = list[idx + 1];
  const filterLabel = [navF.status && STATUS[navF.status]?.label, navF.subject, navF.chapter, navF.topic,
    navF.difficulty && (navF.difficulty === 'none' ? 'Difficulty not rated' : navF.difficulty)].filter(Boolean).join(' · ');

  const allChapters = new Set(); const allTopics = new Set(); const allTags = new Set(S.tags);
  t.questions.forEach((x) => { if (x.chapter) allChapters.add(x.chapter); if (x.topic) allTopics.add(x.topic); (x.analysis?.tags || []).forEach((g) => allTags.add(g)); });
  const st = statusOf(q);
  const solImgs = [...(q.images.solution || []), ...(q.images.solutionShots || [])];
  const hasSol = solImgs.length > 0;
  const solSkipped = !hasSol && t.solutionsLoaded === false;
  const timed = t.questions.filter((x) => x.timeSec != null && x.timeSec > 0);
  const avgTime = timed.length ? Math.round(timed.reduce((a2, x) => a2 + x.timeSec, 0) / timed.length) : 0;
  const slow = avgTime && q.timeSec != null && q.timeSec > avgTime * 1.5;

  const qImgs = q.images.question.length
    ? q.images.question.map((f) => `<img class="qimg" src="${imgUrl(id, f)}" alt="Question ${q.n}">`).join('')
    : q.images.questionShot ? `<img class="qimg" src="${imgUrl(id, q.images.questionShot)}" alt="Question ${q.n}">`
    : q.questionText ? `<p>${esc(q.questionText)}</p>` : '<p class="muted">No question image was saved.</p>';

  $view.innerHTML = `
    <div class="qnav">
      <a class="btn ghost" href="#/test/${id}">← ${esc(t.name)}</a>
      <span class="ttimer" id="ttimer" title="Total time you've spent analysing this test, across all its questions"><span class="muted small">Total on this test</span> <b class="num" id="ttimer-v">${fmtClock(t.questions.reduce((s2, x) => s2 + (x.analysis?.analysisSec || 0), 0))}</b></span>
      <span class="grow"></span>
      <button class="btn sm ghost layout-btn" id="layout-btn" title="Arrange the question, solution and image panels">▦ Layout</button>
      ${filterLabel ? `<span class="tag">Showing: ${esc(filterLabel)}</span>` : ''}
      <a class="btn sm top-nav ${prev ? '' : 'disabled'}" ${prev ? `href="#/test/${id}/q/${prev.n}"` : 'aria-disabled="true"'}>← Prev <span class="kbd">←</span></a>
      <span class="title">Q${q.n}</span><span class="muted small">${idx + 1} of ${list.length}</span>
      <button class="qtimer" id="qtimer" title="Time you've spent analysing this question. It runs while the question is open and stops when you move to another one. Click to pause."><span class="ico">⏱</span> <b class="num" id="qtimer-v">${fmtClock(a.analysisSec || 0)}</b> <span class="muted small" id="qtimer-l">on this question</span></button>
      <a class="btn sm top-nav ${next ? '' : 'disabled'}" ${next ? `href="#/test/${id}/q/${next.n}"` : 'aria-disabled="true"'}>Next → <span class="kbd">→</span></a>
    </div>
    <div class="qpage">
      <div class="qcols" id="qpanels">
      <div class="card panel" data-panel="question">
        <div class="panel-head">
          <span class="grip" title="Drag to move">⠿</span>
          <div class="qmeta grow">
            <span class="status ${st}">${STATUS[st].label}</span>
            ${q.subject ? `<span class="tag">${esc(q.subject)}</span>` : ''}
            ${q.type ? `<span class="tag">${esc(q.type)}</span>` : ''}
            ${q.chapter ? `<span class="tag">${esc(q.chapter)}</span>` : ''}
            ${q.topic ? `<span class="tag">${esc(q.topic)}</span>` : ''}
            ${q.marks != null ? `<span class="tag">Marks: ${q.marks > 0 ? '+' : ''}${q.marks}</span>` : ''}
            ${q.bookmarked ? '<span class="tag">Bookmarked on site</span>' : ''}
          </div>
          <button class="pmax" title="Fill the space (double-click the title bar)">⛶</button>
        </div>
        <div class="qimgs">${qImgs}</div>
        <div class="answers">
          ${answerBoxes(q, st)}
          <div class="box time ${slow ? 'slow' : ''}"><span class="muted small">Time spent</span><b>${q.timeSec != null ? fmtTime(q.timeSec) : esc(q.time || '—')}</b>${avgTime ? `<span class="muted small">${slow ? '⚠ ' : ''}Test average: ${fmtTime(avgTime)}</span>` : ''}</div>
        </div>
      </div>

      <div class="card panel solution ${hasSol ? (showSolution ? '' : 'hidden') : solSkipped ? 'nosol' : 'nosol nosaved'}" id="sol" data-panel="solution">
        <div class="panel-head row"><span class="grip" title="Drag to move">⠿</span><h2 class="grow">Solution</h2>${q.hasVideoSolution ? '<span class="tag">Video solution on site</span>' : ''}<button class="pmax" title="Fill the space (double-click the title bar)">⛶</button></div>
        ${hasSol ? `<div class="sol-body">
            ${solImgs.map((f) => `<img class="qimg" src="${imgUrl(id, f)}" alt="Solution ${q.n}">`).join('')}
          </div>
          <div class="sol-cover muted small"><span>Solution hidden. Try the question again first, then press <span class="kbd">S</span> or <b>Show solution</b>.</span></div>
          <div class="sol-foot"><button class="btn sm" id="togsol">${showSolution ? 'Hide' : 'Show'} solution <span class="kbd">S</span></button></div>`
        : solSkipped ? `<p class="muted small sol-empty" style="margin:6px 0 0">Solutions weren't loaded for this test. To add them, import the same link again with <b>Load solutions</b> ticked (your notes are kept).</p>`
        : '<p class="muted small sol-empty" style="margin:6px 0 0">No solution was saved for this question.</p>'}
      </div>

      <div class="card panel" id="attach-card" data-panel="images">
        <div class="panel-head row" style="margin-bottom:6px">
          <span class="grip" title="Drag to move">⠿</span>
          <h2 class="grow">My screenshots &amp; images</h2>
          <button class="btn sm" id="att-pick">+ Add image</button>
          <input type="file" id="att-file" accept="image/png,image/jpeg,image/gif,image/webp" multiple hidden>
          <button class="pmax" title="Fill the space (double-click the title bar)">⛶</button>
        </div>
        <p class="muted small att-hint" style="margin:0 0 12px">Rough work, a better solution from YouTube or a book, your own diagram… Click <b>📋 Paste</b> (or press Ctrl+V) after copying a screenshot or image, drag images here, or click <b>+ Add image</b>. Copied text goes into the note box you were last typing in.</p>
        <div id="att-drop" class="att-drop"><div id="att-list" class="att-list"></div></div>
      </div>
      </div>

      <aside class="card side">
        <div class="row an-head" style="margin-bottom:14px"><h2 class="grow">My analysis</h2><span class="saved" id="saved"></span>
          <button class="flag ${a.revisit ? 'on' : ''}" id="flag" title="Revisit this question later" aria-pressed="${!!a.revisit}">★</button></div>
        <div class="an-grid">
        <div class="an-col">
        <label class="field"><span>Status</span>
          <select id="status">${STATUS_ORDER.map((s) => `<option value="${s}" ${st === s ? 'selected' : ''}>${STATUS[s].label}${s === q.status ? ' (from site)' : ''}</option>`).join('')}</select>
        </label>
        <div class="grid" style="grid-template-columns:1fr 1fr;gap:10px">
          <label class="field"><span>Subject</span><input id="subject" type="text" list="dl-subj" value="${esc(q.subject || '')}"></label>
          <label class="field"><span>Chapter</span><input id="chapter" type="text" list="dl-chap" value="${esc(q.chapter || '')}"></label>
        </div>
        <label class="field"><span>Topic</span><input id="topic" type="text" list="dl-topic" value="${esc(q.topic || '')}"></label>
        <datalist id="dl-subj">${S.subjects.map((s) => `<option value="${esc(s)}">`).join('')}</datalist>
        <datalist id="dl-chap">${[...allChapters].map((s) => `<option value="${esc(s)}">`).join('')}</datalist>
        <datalist id="dl-topic">${[...allTopics].map((s) => `<option value="${esc(s)}">`).join('')}</datalist>
        </div>
        <div class="an-col">
        <div class="field"><span class="field-label">What went wrong?</span>
          <div class="chips" id="mistakes">${S.mistakeTypes.map((m) => `<button class="chip ${(a.mistakes || []).includes(m) ? 'on' : ''}" data-m="${esc(m)}">${esc(m)}</button>`).join('')}</div>
        </div>
        <div class="field an-gap"><span class="field-label">Tags</span>
          <div class="chips" id="tags"></div>
          <input id="tagin" type="text" list="dl-tags" placeholder="Add a tag and press Enter" style="margin-top:8px">
          <datalist id="dl-tags">${[...allTags].map((s) => `<option value="${esc(s)}">`).join('')}</datalist>
        </div>
        </div>
        <div class="an-col">
        <div class="field an-gap"><span class="field-label">How sure were you?</span>
          <div class="seg" data-key="confidence">${CONFIDENCE.map((x) => `<button class="${a.confidence === x ? 'on' : ''}">${esc(x)}</button>`).join('')}</div>
        </div>
        <div class="field an-gap"><span class="field-label">Difficulty (for you)</span>
          <div class="seg" data-key="difficulty">${DIFFICULTY.map((x) => `<button class="${a.difficulty === x ? 'on' : ''}">${esc(x)}</button>`).join('')}</div>
        </div>
        <div class="field an-gap"><span class="field-label">Re-attempted on my own?</span>
          <div class="seg" data-key="reattempt">${REATTEMPT.map((x) => `<button class="${a.reattempt === x ? 'on' : ''}">${esc(x)}</button>`).join('')}</div>
        </div>
        </div>
        <div class="an-col">
        <label class="field an-gap"><span>What exactly went wrong</span>
          <textarea id="notes" rows="4" placeholder="e.g. Took g = 10 but question said 9.8; forgot to consider friction on the incline…">${esc(a.notes || '')}</textarea></label>
        <label class="field"><span>Correct approach / key takeaway</span>
          <textarea id="takeaway" rows="3" placeholder="The idea or formula to remember next time">${esc(a.takeaway || '')}</textarea></label>
        </div>
        </div>

        <div class="an-foot">
          <a class="btn foot-nav ${prev ? '' : 'disabled'}" ${prev ? `href="#/test/${id}/q/${prev.n}"` : 'aria-disabled="true"'}>← Prev <span class="kbd">←</span></a>
          <span class="foot-nav muted small">Q${q.n} · ${idx + 1} of ${list.length}</span>
          <button class="btn ${a.done ? '' : 'primary'} grow" id="done">${a.done ? '✓ Analysed' : 'Mark analysed'}${next ? ' & next →' : ''}</button>
          <a class="btn foot-nav ${next ? '' : 'disabled'}" ${next ? `href="#/test/${id}/q/${next.n}"` : 'aria-disabled="true"'}>Next → <span class="kbd">→</span></a>
        </div>
      </aside>
    </div>${questionDrawerHtml(t, q, navF, passExcept)}`;

  // --- saving
  const savedEl = document.getElementById('saved');
  let pending = {};
  const flush = async () => {
    const patch = pending; pending = {};
    if (!Object.keys(patch).length) return;
    try { await api.tests.updateQuestion(id, n, patch); savedEl.textContent = 'Saved ✓'; }
    catch (e) { savedEl.textContent = 'Not saved!'; toast('Could not save: ' + e.message); }
  };
  const flushSoon = debounce(flush, 400);
  const set = (patch) => {
    if (patch.analysis) { Object.assign(a, patch.analysis); pending.analysis = { ...(pending.analysis || {}), ...patch.analysis }; }
    for (const k of ['subject', 'chapter', 'topic']) if (k in patch) pending[k] = patch[k];
    savedEl.textContent = 'Saving…';
    flushSoon();
  };

  document.getElementById('status').addEventListener('change', (e) => set({ analysis: { statusOverride: e.target.value === q.status ? null : e.target.value } }));
  for (const k of ['subject', 'chapter', 'topic']) document.getElementById(k).addEventListener('input', (e) => set({ [k]: e.target.value.trim() || null }));
  for (const k of ['notes', 'takeaway']) document.getElementById(k).addEventListener('input', (e) => set({ analysis: { [k]: e.target.value } }));
  document.getElementById('mistakes').addEventListener('click', (e) => {
    const m = e.target.closest('[data-m]')?.dataset.m; if (!m) return;
    const cur = new Set(a.mistakes || []); cur.has(m) ? cur.delete(m) : cur.add(m);
    e.target.closest('[data-m]').classList.toggle('on');
    set({ analysis: { mistakes: [...cur] } });
  });
  document.querySelectorAll('.seg[data-key]').forEach((seg) => seg.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    const key = seg.dataset.key, val = b.textContent;
    const newVal = a[key] === val ? null : val;
    seg.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b && newVal));
    set({ analysis: { [key]: newVal } });
  }));
  document.getElementById('flag').addEventListener('click', (e) => {
    const on = !a.revisit; e.currentTarget.classList.toggle('on', on); e.currentTarget.setAttribute('aria-pressed', on);
    set({ analysis: { revisit: on } });
  });

  const drawTags = () => {
    document.getElementById('tags').innerHTML = (a.tags || []).map((g) => `<button class="chip on" data-t="${esc(g)}">${esc(g)} <span class="x">✕</span></button>`).join('') || '<span class="muted small">No tags yet</span>';
  };
  drawTags();
  document.getElementById('tags').addEventListener('click', (e) => {
    const g = e.target.closest('[data-t]')?.dataset.t; if (!g) return;
    set({ analysis: { tags: (a.tags || []).filter((x) => x !== g) } }); drawTags();
  });
  document.getElementById('tagin').addEventListener('keydown', async (e) => {
    if (e.key !== 'Enter') return;
    const g = e.target.value.trim(); if (!g) return;
    e.target.value = '';
    if (!(a.tags || []).includes(g)) { set({ analysis: { tags: [...(a.tags || []), g] } }); drawTags(); }
    const s = await settings(); if (!s.tags.includes(g)) await saveSettings({ ...s, tags: [...s.tags, g] });
  });

  const toggleSol = () => {
    if (!hasSol) return;
    showSolution = !showSolution; localStorage.setItem('jta-show-solution', showSolution ? '1' : '0');
    document.getElementById('sol').classList.toggle('hidden', !showSolution);
    document.getElementById('togsol').innerHTML = `${showSolution ? 'Hide' : 'Show'} solution <span class="kbd">S</span>`;
  };
  document.getElementById('togsol')?.addEventListener('click', toggleSol);

  document.getElementById('done').addEventListener('click', async () => {
    set({ analysis: { done: true } }); await flush();
    if (next) location.hash = `#/test/${id}/q/${next.n}`; else { toast('All done for this list!'); route(); }
  });

  // --- attachments (pasted / dropped / picked images, each with its own note)
  let atts = a.attachments || [];
  const attList = document.getElementById('att-list');
  const drawAtts = () => {
    attList.innerHTML = atts.length ? atts.map((x) => `
      <figure class="att" data-id="${esc(x.id)}">
        <button class="att-img" data-view="${esc(x.id)}" title="Click to view full size"><img src="${imgUrl(id, x.file)}" alt="${esc(x.caption || 'Attached image')}"></button>
        <figcaption>
          <textarea rows="2" data-cap="${esc(x.id)}" placeholder="Note about this image…">${esc(x.caption || '')}</textarea>
          <div class="row"><span class="muted small grow">${esc(fmtDate(x.addedAt))}</span><button class="btn sm primary" data-paste title="Paste what you copied: a screenshot, a copied or downloaded image, or text">📋 Paste <span class="kbd">Ctrl+V</span></button> <button class="btn sm ghost danger" data-rm="${esc(x.id)}">Delete</button></div>
        </figcaption>
      </figure>`).join('') : `<div class="att-empty">No images yet. Copy a screenshot or image, then<div style="margin-top:10px"><button class="btn sm primary" data-paste title="Paste what you copied: a screenshot, a copied or downloaded image, or text">📋 Paste <span class="kbd">Ctrl+V</span></button></div></div>`;
  };
  drawAtts();
  const readFile = (file) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = rej; r.readAsDataURL(file); });
  const addImages = async (imgs) => { // [{ data: base64, mime }]
    for (const x of imgs) {
      try { atts = await api.attachments.add(id, n, x); }
      catch (e) { toast(String(e.message).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')); }
    }
    a.attachments = atts; drawAtts();
    toast(imgs.length === 1 ? 'Image added' : `${imgs.length} images added`);
    attList.querySelector('.att:last-child textarea')?.focus();
  };
  const addFiles = async (files) => {
    const imgs = [...files].filter((f) => /^image\/(png|jpeg|gif|webp)$/.test(f.type));
    if (!imgs.length) return toast('Only PNG, JPG, GIF or WebP images can be added');
    addImages(await Promise.all(imgs.map(async (f) => ({ data: await readFile(f), mime: f.type }))));
  };
  // The Paste button: same as Ctrl+V. Images become attachments; text goes into the note box
  // the student was last typing in (or "Correct approach / key takeaway").
  let lastField = null;
  const onFocusIn = (e) => { if (e.target.matches('textarea, input[type=text]')) lastField = e.target; };
  document.addEventListener('focusin', onFocusIn);
  // Paste buttons sit beside each image's Delete button (and in the empty box).
  attList.addEventListener('mousedown', (e) => { if (e.target.closest('[data-paste]')) e.preventDefault(); }); // keep the caret where it was
  attList.addEventListener('click', async (e) => {
    if (!e.target.closest('[data-paste]')) return;
    let clip;
    try { clip = await api.readClipboard(); } catch { return toast('Could not read the clipboard'); }
    if (clip.images.length) return addImages(clip.images);
    const text = clip.text || '';
    if (!text.trim()) return toast('Nothing to paste. Copy a screenshot, image or text first.');
    const f = lastField && document.contains(lastField) ? lastField : document.getElementById('takeaway');
    f.focus();
    const st = f.selectionStart ?? f.value.length, en = f.selectionEnd ?? f.value.length;
    f.setRangeText(text, st, en, 'end');
    f.dispatchEvent(new Event('input', { bubbles: true }));
    toast('Text pasted');
  });
  const onPaste = (e) => {
    const files = [...(e.clipboardData?.items || [])].filter((i) => i.kind === 'file' && i.type.startsWith('image/')).map((i) => i.getAsFile()).filter(Boolean);
    if (files.length) { e.preventDefault(); addFiles(files); }
  };
  document.addEventListener('paste', onPaste);
  document.getElementById('att-pick').addEventListener('click', () => document.getElementById('att-file').click());
  document.getElementById('att-file').addEventListener('change', (e) => { addFiles(e.target.files); e.target.value = ''; });
  const card = document.getElementById('attach-card');
  card.addEventListener('dragover', (e) => { e.preventDefault(); card.classList.add('dragging'); });
  card.addEventListener('dragleave', (e) => { if (!card.contains(e.relatedTarget)) card.classList.remove('dragging'); });
  card.addEventListener('drop', (e) => { e.preventDefault(); card.classList.remove('dragging'); addFiles(e.dataTransfer.files); });
  const saveCap = debounce(async (attId, caption) => {
    try { atts = await api.attachments.update(id, n, attId, { caption }); a.attachments = atts; savedEl.textContent = 'Saved ✓'; }
    catch { savedEl.textContent = 'Not saved!'; }
  }, 400);
  attList.addEventListener('input', (e) => { const c = e.target.dataset.cap; if (c) { savedEl.textContent = 'Saving…'; saveCap(c, e.target.value); } });
  attList.addEventListener('click', async (e) => {
    const rm = e.target.closest('[data-rm]')?.dataset.rm;
    if (rm) {
      if (!confirm('Delete this image?')) return;
      atts = await api.attachments.remove(id, n, rm); a.attachments = atts; drawAtts(); return;
    }
    const v = e.target.closest('[data-view]')?.dataset.view;
    const x = v && atts.find((z) => z.id === v);
    if (x) modal(`<img src="${imgUrl(id, x.file)}" alt="" style="max-width:100%;display:block;margin:0 auto;background:#fff;border-radius:8px">${x.caption ? `<p style="white-space:pre-wrap">${esc(x.caption)}</p>` : ''}<div class="row" style="justify-content:flex-end;margin-top:10px"><button class="btn" data-close>Close</button></div>`,
      (m, close) => { m.classList.add('wide'); m.querySelector('[data-close]').addEventListener('click', close); });
  });

  // Click the question to see it full size (it may be scaled down to fit the screen).
  document.querySelector('.qimgs').addEventListener('click', (e) => {
    const img = e.target.closest('img'); if (!img) return;
    modal(`<img src="${img.getAttribute('src')}" alt="" style="max-width:100%;display:block;margin:0 auto;background:#fff;border-radius:8px"><div class="row" style="justify-content:flex-end;margin-top:10px"><button class="btn" data-close>Close</button></div>`,
      (m, close) => { m.classList.add('wide'); m.querySelector('[data-close]').addEventListener('click', close); });
  });

  const onKey = (e) => {
    if (e.target.matches('input, textarea, select') || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === 'ArrowLeft' && prev) location.hash = `#/test/${id}/q/${prev.n}`;
    else if (e.key === 'ArrowRight' && next) location.hash = `#/test/${id}/q/${next.n}`;
    else if (e.key.toLowerCase() === 's') toggleSol();
    else if (e.key.toLowerCase() === 'q') drawer.toggle();
    else if (e.key === 'Escape') drawer.close(true);
  };
  document.addEventListener('keydown', onKey);
  document.querySelector('.sol-body')?.addEventListener('click', (e) => {
    const img = e.target.closest('img'); if (!img) return;
    modal(`<img src="${img.getAttribute('src')}" alt="" style="max-width:100%;display:block;margin:0 auto;background:#fff;border-radius:8px"><div class="row" style="justify-content:flex-end;margin-top:10px"><button class="btn" data-close>Close</button></div>`,
      (m, close) => { m.classList.add('wide'); m.querySelector('[data-close]').addEventListener('click', close); });
  });
  const drawer = mountQuestionDrawer(id, navF);
  const panels = mountPanels(document.getElementById('qpanels'), document.getElementById('layout-btn'));
  const qtimer = mountQuestionTimer(id, n, a, t.questions.filter((x) => x.n !== n).reduce((s2, x) => s2 + (x.analysis?.analysisSec || 0), 0));
  window.scrollTo(0, drawerState.keepScroll ?? 0); drawerState.keepScroll = null;
  return () => { qtimer.stop(); drawer.cleanup(); panels.cleanup(); document.removeEventListener('keydown', onKey); document.removeEventListener('paste', onPaste); document.removeEventListener('focusin', onFocusIn); flush(); };
}

// ---------------------------------------------------------------- movable, resizable question panels
// On wide screens the question, the solution and "My screenshots & images" are panels the student can
// drag by their title bar and resize from any edge or corner. Dropping a panel at the left/right/top/
// bottom edge snaps it to that half (a corner gives a quarter) and the other two fill the rest; dropping
// it on another panel swaps the two. Panels that touch resize together, like split panes. The layout is
// stored as fractions of the space, so it fits any window size, and it stays the same for every question
// until the student changes it.
const PANEL_KEYS = ['question', 'solution', 'images'];
const PANEL_PRESETS = [
  { id: 'default', label: 'Question and solution left, my images right', r: { question: [0, 0, 0.5, 0.6], solution: [0, 0.6, 0.5, 0.4], images: [0.5, 0, 0.5, 1] } },
  { id: 'columns', label: 'Three columns', r: { question: [0, 0, 0.4, 1], solution: [0.4, 0, 0.3, 1], images: [0.7, 0, 0.3, 1] } },
  { id: 'qleft', label: 'Question left, solution and my images right', r: { question: [0, 0, 0.5, 1], solution: [0.5, 0, 0.5, 0.5], images: [0.5, 0.5, 0.5, 0.5] } },
  { id: 'qtop', label: 'Question on top, solution and my images below', r: { question: [0, 0, 1, 0.55], solution: [0, 0.55, 0.5, 0.45], images: [0.5, 0.55, 0.5, 0.45] } },
];
const PANEL_STORE = 'jta-panel-layout';
const presetLayout = (p) => ({ rects: Object.fromEntries(PANEL_KEYS.map((k) => { const [x, y, w, h] = p.r[k]; return [k, { x, y, w, h }]; })), order: [...PANEL_KEYS], restore: {} });
function loadPanelLayout() {
  try {
    const L = JSON.parse(localStorage.getItem(PANEL_STORE));
    const ok = (r) => r && [r.x, r.y, r.w, r.h].every((v) => typeof v === 'number' && v >= -0.001 && v <= 1.001) && r.w >= 0.05 && r.h >= 0.05;
    if (L && PANEL_KEYS.every((k) => ok(L.rects?.[k]))) {
      const order = Array.isArray(L.order) && PANEL_KEYS.every((k) => L.order.includes(k)) ? L.order.filter((k) => PANEL_KEYS.includes(k)) : [...PANEL_KEYS];
      return { rects: L.rects, order, restore: L.restore && typeof L.restore === 'object' ? L.restore : {} };
    }
  } catch {}
  return presetLayout(PANEL_PRESETS[0]);
}

function mountPanels(root, layoutBtn) {
  const mq = matchMedia('(min-width: 1200px) and (min-height: 600px)');
  const el = Object.fromEntries(PANEL_KEYS.map((k) => [k, root.querySelector(`[data-panel="${k}"]`)]));
  const G = 14, MINW = 220, MINH = 120, EDGE = 44, SNAP = 8, EPS = 0.004;
  let L = loadPanelLayout();
  const save = () => localStorage.setItem(PANEL_STORE, JSON.stringify(L));
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const end = (r, a) => a === 'x' ? r.x + r.w : r.y + r.h;

  for (const k of PANEL_KEYS) for (const d of ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw']) {
    const h = document.createElement('div'); h.className = `rz rz-${d}`; h.dataset.dir = d; el[k].appendChild(h);
  }
  const ghost = document.createElement('div'); ghost.className = 'panel-ghost'; ghost.hidden = true; root.appendChild(ghost);

  // Fractions → CSS: half a gap between panels that meet, none at the outer edges.
  const place = (node, r) => {
    const gl = r.x > EPS ? G / 2 : 0, gr = r.x + r.w < 1 - EPS ? G / 2 : 0;
    const gt = r.y > EPS ? G / 2 : 0, gb = r.y + r.h < 1 - EPS ? G / 2 : 0;
    Object.assign(node.style, { left: `calc(${r.x * 100}% + ${gl}px)`, top: `calc(${r.y * 100}% + ${gt}px)`,
      width: `calc(${r.w * 100}% - ${gl + gr}px)`, height: `calc(${r.h * 100}% - ${gt + gb}px)` });
  };
  const apply = () => {
    const on = mq.matches;
    root.classList.toggle('panels-on', on);
    for (const k of PANEL_KEYS) {
      if (!on) { el[k].removeAttribute('style'); continue; }
      place(el[k], L.rects[k]); el[k].style.zIndex = String(1 + L.order.indexOf(k));
      el[k].classList.toggle('maxed', !!L.restore[k]);
    }
  };
  const front = (k) => { if (L.order[L.order.length - 1] !== k) { L.order = [...L.order.filter((x) => x !== k), k]; apply(); save(); } };
  const overlap = (a, b) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

  // After a panel snaps to a half or a quarter, the other two share what is left (keeping their order).
  const fitOthers = (k, R) => {
    const z = L.rects[k];
    const others = PANEL_KEYS.filter((o) => o !== k);
    if (z.w > 1 - EPS && z.h > 1 - EPS) return;
    if (!others.some((o) => overlap(L.rects[o], z) > 0.1 * L.rects[o].w * L.rects[o].h)) return;
    const half = z.w > 1 - EPS || z.h > 1 - EPS;
    const centre = (r) => [r.x + r.w / 2, r.y + r.h / 2];
    if (half) {
      const rest = z.w > 1 - EPS ? { x: 0, y: z.y > EPS ? 0 : z.h, w: 1, h: 1 - z.h } : { x: z.x > EPS ? 0 : z.w, y: 0, w: 1 - z.w, h: 1 };
      const sideBySide = rest.w * R.width >= rest.h * R.height;
      const [a, b] = [...others].sort((p, q) => sideBySide ? centre(L.rects[p])[0] - centre(L.rects[q])[0] : centre(L.rects[p])[1] - centre(L.rects[q])[1]);
      if (sideBySide) { L.rects[a] = { ...rest, w: rest.w / 2 }; L.rects[b] = { ...rest, x: rest.x + rest.w / 2, w: rest.w / 2 }; }
      else { L.rects[a] = { ...rest, h: rest.h / 2 }; L.rects[b] = { ...rest, y: rest.y + rest.h / 2, h: rest.h / 2 }; }
    } else {
      // Quarter: the quarter beside it in the same column, and the whole other column.
      const left = z.x < EPS, top = z.y < EPS;
      const col = { x: z.x, y: top ? 0.5 : 0, w: 0.5, h: 0.5 };
      const big = { x: left ? 0.5 : 0, y: 0, w: 0.5, h: 1 };
      const bc = [big.x + 0.25, 0.5];
      const dist = (o) => Math.hypot(centre(L.rects[o])[0] - bc[0], centre(L.rects[o])[1] - bc[1]);
      const [toBig, toCol] = [...others].sort((p, q) => dist(p) - dist(q));
      L.rects[toBig] = big; L.rects[toCol] = col;
    }
    for (const o of others) delete L.restore[o];
  };

  // Where a dragged panel would land: an edge/corner zone, another panel (swap), or nowhere (free move).
  const dropTarget = (x, y, R, k, S) => {
    const W = R.width, H = R.height;
    const nl = x < EDGE, nr = x > W - EDGE, nt = y < EDGE, nb = y > H - EDGE;
    const cy = y < H * 0.25 ? 0 : y > H * 0.75 ? 1 : -1, cx = x < W * 0.25 ? 0 : x > W * 0.75 ? 1 : -1;
    if ((nl || nr) && cy >= 0) return { rect: { x: nl ? 0 : 0.5, y: cy * 0.5, w: 0.5, h: 0.5 }, fit: true };
    if ((nt || nb) && cx >= 0) return { rect: { x: cx * 0.5, y: nt ? 0 : 0.5, w: 0.5, h: 0.5 }, fit: true };
    if (nl || nr) return { rect: { x: nl ? 0 : 0.5, y: 0, w: 0.5, h: 1 }, fit: true };
    if (nt || nb) return { rect: { x: 0, y: nt ? 0 : 0.5, w: 1, h: 0.5 }, fit: true };
    const fx = x / W, fy = y / H;
    const under = [...L.order].reverse().find((o) => o !== k && fx >= S[o].x && fx <= S[o].x + S[o].w && fy >= S[o].y && fy <= S[o].y + S[o].h);
    return under ? { rect: { ...S[under] }, swap: under } : null;
  };

  // Moving one edge of a panel also moves the touching edges of its neighbours.
  const dragEdge = (k, side, S, delta, R) => {
    const a = side === 'e' || side === 'w' ? 'x' : 'y', s = a === 'x' ? 'w' : 'h', b = a === 'x' ? 'y' : 'x', t = a === 'x' ? 'h' : 'w';
    const isEnd = side === 'e' || side === 's';
    const v0 = isEnd ? end(S[k], a) : S[k][a];
    const across = (p) => Math.min(S[p][b] + S[p][t], S[k][b] + S[k][t]) - Math.max(S[p][b], S[k][b]) > EPS;
    const others = PANEL_KEYS.filter((o) => o !== k && !L.restore[o]);
    const opp = others.filter((o) => Math.abs((isEnd ? S[o][a] : end(S[o], a)) - v0) < EPS && across(o));
    const same = opp.length ? others.filter((o) => Math.abs((isEnd ? end(S[o], a) : S[o][a]) - v0) < EPS) : [];
    const endMovers = isEnd ? [k, ...same] : opp, startMovers = isEnd ? opp : [k, ...same];
    const min = a === 'x' ? MINW / R.width : MINH / R.height;
    const lo = Math.max(0, ...endMovers.map((p) => S[p][a] + min)), hi = Math.min(1, ...startMovers.map((p) => end(S[p], a) - min));
    let v = v0 + delta;
    const involved = new Set([...endMovers, ...startMovers]);
    const lines = [0, 1, ...PANEL_KEYS.filter((o) => !involved.has(o)).flatMap((o) => [S[o][a], end(S[o], a)])];
    const px = a === 'x' ? R.width : R.height;
    for (const ln of lines) if (Math.abs(ln - v) * px < SNAP) { v = ln; break; }
    v = clamp(v, lo, Math.max(lo, hi));
    for (const p of endMovers) L.rects[p] = { ...L.rects[p], [s]: v - S[p][a] };
    for (const p of startMovers) L.rects[p] = { ...L.rects[p], [a]: v, [s]: end(S[p], a) - v };
  };

  // The gap between two panels resizes them too: find the panel edge next to the pointer.
  const gapEdge = (x, y) => {
    for (const k of [...L.order].reverse()) {
      const r = el[k].getBoundingClientRect(), inY = y > r.top && y < r.bottom, inX = x > r.left && x < r.right;
      const side = inY && Math.abs(x - r.right) <= G ? 'e' : inY && Math.abs(x - r.left) <= G ? 'w' : inX && Math.abs(y - r.bottom) <= G ? 's' : inX && Math.abs(y - r.top) <= G ? 'n' : '';
      if (side) return [el[k], side];
    }
    return [null, null];
  };
  const toggleMax = (k) => {
    if (L.restore[k]) { L.rects[k] = L.restore[k]; delete L.restore[k]; }
    else { L.restore[k] = { ...L.rects[k] }; L.rects[k] = { x: 0, y: 0, w: 1, h: 1 }; }
    front(k); apply(); save();
  };

  const onDown = (e) => {
    if (!mq.matches || e.button !== 0) return;
    let panel = e.target.closest('.panel'), dir = e.target.closest('.rz')?.dataset.dir;
    if (!panel && e.target === root) [panel, dir] = gapEdge(e.clientX, e.clientY);
    if (!panel || !root.contains(panel)) return;
    const k = panel.dataset.panel;
    front(k);
    const handle = dir ? { dataset: { dir } } : null;
    if (e.target.closest('.pmax')) return;
    if (!handle && (!e.target.closest('.panel-head') || e.target.closest('button, a, input, textarea, select'))) return;
    e.preventDefault();
    const R = root.getBoundingClientRect();
    const S = Object.fromEntries(PANEL_KEYS.map((o) => [o, { ...L.rects[o] }]));
    const sx = e.clientX, sy = e.clientY;
    let moved = false, target = null;
    const move = (ev) => {
      const dxp = ev.clientX - sx, dyp = ev.clientY - sy;
      if (!moved && Math.hypot(dxp, dyp) < 4) return;
      if (!moved) { moved = true; root.classList.add(handle ? 'resizing' : 'moving'); panel.classList.add('active');
        if (L.restore[k] && !handle) { S[k] = { ...L.restore[k], x: clamp(S[k].x, 0, 1 - L.restore[k].w), y: 0 }; delete L.restore[k]; panel.classList.remove('maxed'); } }
      const dx = dxp / R.width, dy = dyp / R.height;
      if (handle) {
        if (L.restore[k]) { delete L.restore[k]; panel.classList.remove('maxed'); }
        for (const side of handle.dataset.dir) dragEdge(k, side, S, side === 'e' || side === 'w' ? dx : dy, R);
        for (const o of PANEL_KEYS) place(el[o], L.rects[o]);
      } else {
        L.rects[k] = { ...S[k], x: clamp(S[k].x + dx, 0, 1 - S[k].w), y: clamp(S[k].y + dy, 0, 1 - S[k].h) };
        place(panel, L.rects[k]);
        target = dropTarget(ev.clientX - R.left, ev.clientY - R.top, R, k, S);
        ghost.hidden = !target;
        if (target) { place(ghost, target.rect); ghost.dataset.label = target.swap ? 'Swap' : ''; }
      }
    };
    const up = () => {
      document.removeEventListener('pointermove', move); document.removeEventListener('pointerup', up); document.removeEventListener('pointercancel', up);
      root.classList.remove('moving', 'resizing'); panel.classList.remove('active'); ghost.hidden = true;
      if (!moved) return;
      if (!handle && target) {
        if (target.swap) { L.rects[target.swap] = S[k]; delete L.restore[target.swap]; }
        L.rects[k] = target.rect;
        if (target.fit) fitOthers(k, R);
      }
      apply(); save();
    };
    document.addEventListener('pointermove', move); document.addEventListener('pointerup', up); document.addEventListener('pointercancel', up);
  };
  const onDbl = (e) => {
    if (!mq.matches) return;
    const head = e.target.closest('.panel-head'); if (!head || e.target.closest('button, a, input, textarea, select')) return;
    toggleMax(head.closest('.panel').dataset.panel);
  };
  const onClick = (e) => { const b = e.target.closest('.pmax'); if (b && mq.matches) toggleMax(b.closest('.panel').dataset.panel); };
  const onHover = (e) => {
    if (!mq.matches || e.target !== root || root.classList.contains('resizing')) { if (e.target === root) root.style.cursor = ''; return; }
    const side = gapEdge(e.clientX, e.clientY)[1];
    root.style.cursor = side === 'e' || side === 'w' ? 'ew-resize' : side ? 'ns-resize' : '';
  };
  root.addEventListener('pointerdown', onDown);
  root.addEventListener('pointermove', onHover);
  root.addEventListener('dblclick', onDbl);
  root.addEventListener('click', onClick);
  mq.addEventListener('change', apply);

  // Layout menu: ready-made arrangements, reset, and how to arrange the panels by hand.
  let menu = null;
  const closeMenu = () => { menu?.remove(); menu = null; document.removeEventListener('pointerdown', outside, true); };
  const outside = (e) => { if (menu && !menu.contains(e.target) && e.target !== layoutBtn) closeMenu(); };
  layoutBtn?.addEventListener('click', () => {
    if (menu) return closeMenu();
    menu = document.createElement('div'); menu.className = 'layout-menu';
    menu.innerHTML = `<div class="muted small lm-hint">Drag a panel by its title bar. Drop it at an edge or corner to snap it there; drop it on another panel to swap them. Drag any edge to resize. Double-click a title bar to fill the space. Your layout stays the same for every question.</div>
      ${PANEL_PRESETS.map((p) => `<button data-preset="${p.id}"><span class="lm-pic">${PANEL_KEYS.map((k) => { const [x, y, w, h] = p.r[k]; return `<i class="lm-${k}" style="left:${x * 100}%;top:${y * 100}%;width:${w * 100}%;height:${h * 100}%"></i>`; }).join('')}</span>${esc(p.label)}</button>`).join('')}`;
    const r = layoutBtn.getBoundingClientRect();
    Object.assign(menu.style, { top: `${r.bottom + 6}px`, left: `${Math.max(8, r.right - 340)}px` });
    document.body.appendChild(menu);
    menu.addEventListener('click', (e) => {
      const p = PANEL_PRESETS.find((x) => x.id === e.target.closest('[data-preset]')?.dataset.preset); if (!p) return;
      L = presetLayout(p); apply(); save(); closeMenu();
    });
    document.addEventListener('pointerdown', outside, true);
  });

  apply();
  return {
    cleanup: () => { mq.removeEventListener('change', apply); closeMenu(); },
    layout: () => L,
  };
}

// Your answer vs the correct one, in two boxes: a wrong pick is highlighted red, a right one green.
// Accepts "B", "A, C", "(B)", "Option B", "B." as option letters.
const answerLetters = (v) => {
  const t = v ? String(v).replace(/\boptions?\b|[().]/gi, ' ') : '';
  return /^\s*[A-J](\s*(?:[,&/ ]|and)\s*[A-J])*\s*$/i.test(t) ? t.toUpperCase().match(/\b[A-J]\b/g) : null;
};
// Marked as correct (by the site or by the student): "You marked" shows the correct answer, so both
// boxes agree even if the marked answer was read in another form ("2" vs "(B)").
function answerBoxes(q, st) {
  const shownMine = st === 'correct' && answerLetters(q.correctAnswer) && q.yourAnswer ? q.correctAnswer : q.yourAnswer;
  const wrong = st === 'incorrect' || st === 'partial';
  const verdict = !q.yourAnswer ? '' : st === 'correct' ? '<span class="verdict ok">✓ Right</span>'
    : st === 'incorrect' ? '<span class="verdict bad">✗ Wrong</span>' : st === 'partial' ? '<span class="verdict part">Partly right</span>' : '';
  return `<div class="box mine ${st} ${wrong && q.yourAnswer ? 'wrongpick' : ''}"><span class="muted small">You marked</span><b>${esc(shownMine || (st === 'skipped' ? 'Not answered' : '—'))}</b>${verdict}</div>
          <div class="box right"><span class="muted small">Correct answer</span><b>${esc(q.correctAnswer || '—')}</b></div>`;
}
// ---------------------------------------------------------------- analysis timers
// Global: a countdown for the whole analysis session (e.g. 2 or 3 hours), shown in the top bar on
// every page. Per question: counts the time spent on the open question while you analyse it; it
// stops when you move to another question (or close the window / pause the countdown), and that
// question's own count starts. Saved on the question as analysis.analysisSec.
const analysisTimer = (() => {
  const KEY = 'jta-analysis-timer';
  let st = null; try { st = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch {}
  const listeners = new Set();
  const save = () => { st ? localStorage.setItem(KEY, JSON.stringify(st)) : localStorage.removeItem(KEY); listeners.forEach((f) => f()); render(); };
  const left = () => (!st ? null : st.endAt ? (st.endAt - Date.now()) / 1000 : st.remaining);
  const api_ = {
    active: () => !!st,
    running: () => !!(st && st.endAt),
    left,
    start(sec) { st = { duration: sec, endAt: Date.now() + sec * 1000, remaining: null, alerted: false }; save(); },
    pause() { if (st?.endAt) { st.remaining = left(); st.endAt = null; save(); } },
    resume() { if (st && !st.endAt) { st.endAt = Date.now() + st.remaining * 1000; st.remaining = null; save(); } },
    stop() { st = null; save(); },
    onChange(f) { listeners.add(f); return () => listeners.delete(f); },
  };
  const el = document.getElementById('atimer');
  function render() {
    if (!el) return;
    if (!st) {
      el.className = 'atimer';
      el.innerHTML = `<button class="btn sm ghost" id="at-set" title="Set a time limit for your analysis, e.g. 2 or 3 hours">⏱ Analysis timer</button>`;
      return;
    }
    el.innerHTML = `<span class="at-clock num" id="at-clock"></span>
      <button class="btn sm ghost" id="at-pp" title="${st.endAt ? 'Pause' : 'Resume'} the analysis timer">${st.endAt ? 'Pause' : 'Resume'}</button>
      <button class="btn sm ghost" id="at-stop" title="Stop and clear the analysis timer">✕</button>`;
    tick();
  }
  function tick() {
    if (!st || !el) return;
    const s = left();
    const c = el.querySelector('#at-clock');
    el.className = 'atimer on' + (s <= 0 ? ' over' : s <= 600 ? ' warn' : '') + (st.endAt ? '' : ' paused');
    if (c) c.textContent = s <= 0 ? `Time's up +${fmtClock(-s)}` : `${fmtClock(s)} left${st.endAt ? '' : ' · paused'}`;
    if (s <= 0 && !st.alerted) { st.alerted = true; localStorage.setItem(KEY, JSON.stringify(st)); toast(`Analysis time is up (${fmtTime(st.duration)}).`); }
  }
  el?.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.id === 'at-pp') st?.endAt ? api_.pause() : api_.resume();
    else if (b.id === 'at-stop') { if (confirm('Stop the analysis timer?')) api_.stop(); }
    else if (b.id === 'at-set') setTimerModal();
  });
  function setTimerModal() {
    modal(`<h2>Analysis timer</h2>
      <p class="muted" style="margin-top:0">How long do you want to give yourself to analyse this test? The countdown stays in the top bar, and each question also keeps its own time.</p>
      <div class="row" style="gap:8px;flex-wrap:wrap;margin-bottom:14px">${[[30, '30 min'], [60, '1 hour'], [90, '1½ hours'], [120, '2 hours'], [180, '3 hours']].map(([m, l]) => `<button class="btn" data-min="${m}">${l}</button>`).join('')}</div>
      <div class="row" style="gap:8px;align-items:end">
        <label class="field" style="margin:0"><span>Hours</span><input id="at-h" type="number" min="0" max="12" value="2" style="width:90px"></label>
        <label class="field" style="margin:0"><span>Minutes</span><input id="at-m" type="number" min="0" max="59" value="0" style="width:90px"></label>
        <span class="grow"></span><button class="btn ghost" data-close>Cancel</button><button class="btn primary" id="at-go">Start</button>
      </div>`, (m, close) => {
      m.querySelectorAll('[data-min]').forEach((b) => b.addEventListener('click', () => { api_.start(+b.dataset.min * 60); close(); }));
      m.querySelector('[data-close]').addEventListener('click', close);
      m.querySelector('#at-go').addEventListener('click', () => {
        const sec = (Math.max(0, +m.querySelector('#at-h').value || 0) * 60 + Math.max(0, +m.querySelector('#at-m').value || 0)) * 60;
        if (!sec) return toast('Set at least one minute');
        api_.start(sec); close();
      });
    });
  }
  api_.openSetup = setTimerModal;
  setInterval(tick, 1000);
  render();
  return api_;
})();

function mountQuestionTimer(testId, n, a, othersSec = 0) {
  let total = a.analysisSec || 0, paused = false, last = performance.now(), unsaved = 0, stopped = false;
  const btn = document.getElementById('qtimer'), v = document.getElementById('qtimer-v'), lab = document.getElementById('qtimer-l');
  const tv = document.getElementById('ttimer-v');
  // Runs while this question is open, the window is visible, and the analysis countdown isn't paused.
  const running = () => !stopped && !paused && document.visibilityState === 'visible' && !(analysisTimer.active() && !analysisTimer.running());
  const persist = () => {
    if (!unsaved) return;
    unsaved = 0; a.analysisSec = Math.round(total);
    api.tests.updateQuestion(testId, n, { analysis: { analysisSec: a.analysisSec } }).catch(() => {});
  };
  const step = () => {
    const now = performance.now(), dt = (now - last) / 1000; last = now;
    if (running() && dt < 5) { total += dt; unsaved += dt; }
    if (unsaved >= 5) persist();
    const on = running();
    if (v) v.textContent = fmtClock(Math.floor(total));
    if (tv) tv.textContent = fmtClock(Math.floor(othersSec + total));
    if (btn) { btn.classList.toggle('paused', !on); btn.title = on ? 'Time you\'ve spent analysing this question. Click to pause.' : 'Paused. Click to resume.'; }
    if (lab) lab.textContent = on ? 'on this question' : (analysisTimer.active() && !analysisTimer.running() ? 'paused with the analysis timer' : 'paused');
  };
  btn?.addEventListener('click', () => { step(); paused = !paused; step(); });
  const iv = setInterval(step, 1000);
  const onVis = () => step();
  document.addEventListener('visibilitychange', onVis);
  const off = analysisTimer.onChange(() => step());
  step();
  return {
    total: () => total,
    stop() { if (stopped) return; step(); stopped = true; clearInterval(iv); document.removeEventListener('visibilitychange', onVis); off(); persist(); },
  };
}

// ---------------------------------------------------------------- question drawer
// Slides in from the right edge of the question page: jump to any question and filter the list
// that Prev/Next walks through. Stays open while you click through questions.
const drawerState = { open: false, gridScroll: 0, keepScroll: null };
function questionDrawerHtml(t, q, navF, passExcept) {
  const qs = t.questions;
  const sel = (k, label, all, vals, labels = {}) => {
    const cur = navF[k] || '';
    if (cur && !vals.includes(cur)) vals = [cur, ...vals];
    return `<label>${label}<select data-k="${k}"><option value="">${all}</option>${vals.map((v) => `<option value="${esc(v)}" ${cur === v ? 'selected' : ''}>${esc(labels[v] || v)}</option>`).join('')}</select></label>`;
  };
  const subjects = [...new Set(qs.map(subjectOf))];
  // Chapter and topic lists follow the subject (and chapter) picked, so they stay short.
  const inSubj = qs.filter((x) => !navF.subject || subjectOf(x) === navF.subject);
  const chapters = [...new Set(inSubj.map((x) => topicOf(x, 'chapter')))].sort((a, b) => a.localeCompare(b));
  const topics = [...new Set(inSubj.filter((x) => !navF.chapter || topicOf(x, 'chapter') === navF.chapter).map((x) => topicOf(x, 'topic')))].sort((a, b) => a.localeCompare(b));
  const base = qs.filter((x) => passExcept(x, 'status'));
  const c = counts(base);
  const tabs = [['', 'All', c.total], ...STATUS_ORDER.filter((s) => s !== 'partial' || c.partial).map((s) => [s, s === 'review' ? 'Review' : s === 'partial' ? 'Partial' : STATUS[s].label, c[s]])];
  const shown = base.filter((x) => !navF.status || statusOf(x) === navF.status);
  const groups = (navF.subject || subjects.length < 2 ? [{ s: '', list: shown }] : subjects.map((s) => ({ s, list: shown.filter((x) => subjectOf(x) === s) })))
    .filter((g) => g.list.length);
  const active = ['status', 'subject', 'chapter', 'topic', 'difficulty'].some((k) => navF[k]);
  return `
    <div class="qd-edge" id="qd-edge" title="Questions (Q)"><span class="qd-tab" aria-hidden="true">‹</span></div>
    <aside class="qdrawer ${drawerState.open ? 'open no-anim' : ''}" id="qdrawer" aria-label="Question navigator" aria-hidden="${!drawerState.open}">
      <div class="qd-head"><h2 class="grow">Questions</h2>
        ${active ? '<button class="btn sm ghost" id="qd-reset">Clear filters</button>' : ''}
        <button class="btn sm ghost" id="qd-close" aria-label="Close question navigator">✕</button></div>
      <div class="qd-filters">
        ${sel('subject', 'Subject', 'All', subjects)}
        ${sel('difficulty', 'Difficulty', 'Any', [...DIFFICULTY, 'none'], { none: 'Not rated' })}
        ${sel('chapter', 'Chapter', 'All', chapters)}
        ${sel('topic', 'Topic', 'All', topics)}
      </div>
      <div class="qd-tabs" role="tablist">${tabs.map(([s, label, n]) => `<button role="tab" class="${(navF.status || '') === s ? 'on' : ''}" data-st="${s}" aria-selected="${(navF.status || '') === s}">
        <span>${label}</span><b class="${s}">${n}</b></button>`).join('')}</div>
      <div class="qd-grid" id="qd-grid">${groups.length ? groups.map((g) => `${g.s ? `<h3>${esc(g.s)}</h3>` : ''}<div class="qd-chips">${g.list.map((x) => `<a class="qchip ${statusOf(x)} ${x === q ? 'cur' : ''}" href="#/test/${t.id}/q/${x.n}" title="Q${x.n} · ${STATUS[statusOf(x)].label}${x.topic ? ' · ' + esc(x.topic) : ''}"${x === q ? ' aria-current="page"' : ''}>${x.n}${isAnalysed(x) ? '<span class="dot"></span>' : ''}${x.analysis?.revisit ? '<span class="star">★</span>' : ''}</a>`).join('')}</div>`).join('')
        : '<p class="muted small">No questions match these filters.</p>'}</div>
      <div class="qd-foot muted small">${shown.length} of ${qs.length} questions · Prev/Next follow these filters · <span class="kbd">Q</span> opens/closes</div>
    </aside>`;
}
function mountQuestionDrawer(testId, navF) {
  const edge = document.getElementById('qd-edge'), d = document.getElementById('qdrawer'), grid = document.getElementById('qd-grid');
  let openT, closeT, selectBusy = false;
  const open = () => { clearTimeout(closeT); d.classList.remove('no-anim'); d.classList.add('open'); d.setAttribute('aria-hidden', 'false'); drawerState.open = true; };
  const close = (force) => {
    if (selectBusy && !force) return;
    clearTimeout(openT); d.classList.remove('no-anim'); d.classList.remove('open'); d.setAttribute('aria-hidden', 'true'); drawerState.open = false; selectBusy = false;
  };
  grid.scrollTop = drawerState.gridScroll;
  const cur = grid.querySelector('.cur');
  if (cur) { const g = grid.getBoundingClientRect(), r = cur.getBoundingClientRect(); if (r.top < g.top || r.bottom > g.bottom) grid.scrollTop += r.top - g.top - g.height / 2; }
  edge.addEventListener('mouseenter', () => { openT = setTimeout(open, 120); });
  edge.addEventListener('mouseleave', () => clearTimeout(openT));
  edge.addEventListener('click', open);
  d.addEventListener('mouseenter', () => clearTimeout(closeT));
  d.addEventListener('mouseleave', () => { closeT = setTimeout(() => close(), 350); });
  grid.addEventListener('scroll', () => { drawerState.gridScroll = grid.scrollTop; });
  document.getElementById('qd-close').addEventListener('click', () => close(true));
  // A select's dropdown can sit outside the drawer; don't close while one is open.
  d.querySelectorAll('select').forEach((s) => {
    s.addEventListener('mousedown', () => { selectBusy = true; });
    s.addEventListener('blur', () => { selectBusy = false; });
  });
  const apply = (patch) => {
    Object.assign(navF, patch, { testId, topicBy: 'topic' });
    sessionStorage.setItem('jta-nav-filter', JSON.stringify(navF));
    drawerState.gridScroll = 0; drawerState.keepScroll = window.scrollY;
    route();
  };
  d.addEventListener('change', (e) => {
    const k = e.target.dataset?.k; if (!k) return;
    const patch = { [k]: e.target.value };
    if (k === 'subject') Object.assign(patch, { chapter: '', topic: '' });
    if (k === 'chapter') patch.topic = '';
    apply(patch);
  });
  d.addEventListener('click', (e) => {
    const tab = e.target.closest('[data-st]'); if (tab) apply({ status: tab.dataset.st });
    if (e.target.closest('#qd-reset')) apply({ status: '', subject: '', chapter: '', topic: '', difficulty: '' });
  });
  const outside = (e) => { if (drawerState.open && !d.contains(e.target) && !edge.contains(e.target)) close(true); };
  document.addEventListener('mousedown', outside);
  return { toggle: () => (d.classList.contains('open') ? close(true) : open()), close, cleanup: () => { clearTimeout(openT); clearTimeout(closeT); document.removeEventListener('mousedown', outside); } };
}

// ---------------------------------------------------------------- revision bank
const revF = { test: '', subject: '', topic: '', status: 'notcorrect', difficulty: '', mistake: '', tag: '', revisit: false, q: '' };
async function viewRevision() {
  const tests = await api.tests.all();
  const items = tests.flatMap((t) => t.questions.map((q) => ({ t, q })));
  const subjects = [...new Set(items.map(({ q }) => subjectOf(q)))];
  const mistakes = [...new Set(items.flatMap(({ q }) => q.analysis?.mistakes || []))];
  const tags = [...new Set(items.flatMap(({ q }) => q.analysis?.tags || []))];
  const topics = [...new Set(items.map(({ q }) => topicOf(q, 'topic')))].sort((x, y) => x.localeCompare(y));
  const opt = (v, cur, label = v) => `<option value="${esc(v)}" ${cur === v ? 'selected' : ''}>${esc(label)}</option>`;

  $view.innerHTML = `
    <div class="page-head"><h1>Revision bank</h1><span class="muted">Every question from every test, filtered the way you want to revise.</span></div>
    <div class="grid cols-2" style="margin-bottom:16px">
      <div class="card"><h2 style="margin-bottom:12px">Mistakes across all tests</h2>${barList(tally(items.map((x) => x.q), (q) => q.analysis?.mistakes), { empty: 'No mistakes tagged yet.' })}</div>
      <div class="card"><h2 style="margin-bottom:12px">Weakest chapters across all tests</h2>${barList(tally(items.map((x) => x.q).filter((q) => statusOf(q) !== 'correct'), (q) => q.chapter || q.topic).slice(0, 8), { empty: 'No chapter info yet.' })}</div>
    </div>
    <div class="filters card">
      <label>Test<select id="r-test"><option value="">All tests</option>${tests.map((t) => opt(t.id, revF.test, t.name)).join('')}</select></label>
      <label>Subject<select id="r-subject"><option value="">All</option>${subjects.map((s) => opt(s, revF.subject)).join('')}</select></label>
      <label>Topic<select id="r-topic"><option value="">All</option>${topics.map((x) => opt(x, revF.topic)).join('')}</select></label>
      <label>Status<select id="r-status">${opt('', revF.status, 'All')}${opt('notcorrect', revF.status, 'Wrong + skipped')}${STATUS_ORDER.map((s) => opt(s, revF.status, STATUS[s].label)).join('')}</select></label>
      <label>Difficulty<select id="r-difficulty"><option value="">Any</option>${DIFFICULTY.map((d) => opt(d, revF.difficulty)).join('')}${opt('none', revF.difficulty, 'Not rated')}</select></label>
      <label>Mistake<select id="r-mistake"><option value="">Any</option>${mistakes.map((s) => opt(s, revF.mistake)).join('')}</select></label>
      <label>Tag<select id="r-tag"><option value="">Any</option>${tags.map((s) => opt(s, revF.tag)).join('')}</select></label>
      <label>Search<input id="r-q" type="text" placeholder="notes, topic, image notes…" value="${esc(revF.q)}"></label>
      <label class="row" style="flex-direction:row;align-items:center"><input type="checkbox" id="r-revisit" ${revF.revisit ? 'checked' : ''} style="width:auto"> ★ Revisit only</label>
    </div>
    <div class="muted small" id="r-count" style="margin:12px 0"></div>
    <div class="rev-cards" id="r-list"></div>`;

  const draw = () => {
    const ql = revF.q.toLowerCase();
    const list = items.filter(({ t, q }) => {
      const s = statusOf(q), a = q.analysis || {};
      return (!revF.test || t.id === revF.test)
        && (!revF.subject || subjectOf(q) === revF.subject)
        && (!revF.topic || topicOf(q, 'topic') === revF.topic)
        && (!revF.status || (revF.status === 'notcorrect' ? s !== 'correct' : s === revF.status))
        && (!revF.difficulty || (revF.difficulty === 'none' ? !a.difficulty : a.difficulty === revF.difficulty))
        && (!revF.mistake || (a.mistakes || []).includes(revF.mistake))
        && (!revF.tag || (a.tags || []).includes(revF.tag))
        && (!revF.revisit || a.revisit)
        && (!ql || [q.topic, q.chapter, q.subject, a.notes, a.takeaway, ...(a.tags || []), ...(a.attachments || []).map((x) => x.caption)].join(' ').toLowerCase().includes(ql));
    });
    document.getElementById('r-count').textContent = `${list.length} question${list.length === 1 ? '' : 's'}`;
    document.getElementById('r-list').innerHTML = list.slice(0, 300).map(({ t, q }) => {
      const a = q.analysis || {}, s = statusOf(q);
      const thumb = q.images.question[0] || q.images.questionShot;
      return `<a class="card rev-card" href="#/test/${t.id}/q/${q.n}">
        <div class="thumb">${thumb ? `<img src="${imgUrl(t.id, thumb)}" alt="" loading="lazy">` : ''}</div>
        <div class="body">
          <div class="row"><span class="status ${s}">${STATUS[s].label}</span><span class="grow"></span>${(a.attachments || []).length ? `<span class="muted small" title="Your images">📎 ${a.attachments.length}</span>` : ''}${a.revisit ? '<span style="color:#f5a400">★</span>' : ''}<span class="muted small">Q${q.n} · ${esc(t.name)}</span></div>
          <div class="chips" style="margin-top:8px">${a.difficulty ? `<span class="tag diff ${esc(a.difficulty.toLowerCase())}">${esc(a.difficulty)}</span>` : ''}${[q.subject, q.chapter || q.topic, ...(a.mistakes || []), ...(a.tags || [])].filter(Boolean).map((x) => `<span class="tag">${esc(x)}</span>`).join('')}</div>
          ${a.notes ? `<div class="note">${esc(a.notes)}</div>` : ''}
        </div></a>`;
    }).join('') || '<p class="muted">No questions match.</p>';
  };
  draw();
  const bind = (elId, key, prop = 'value') => document.getElementById(elId).addEventListener(prop === 'checked' ? 'change' : 'input', (e) => { revF[key] = e.target[prop]; draw(); });
  bind('r-test', 'test'); bind('r-subject', 'subject'); bind('r-topic', 'topic'); bind('r-status', 'status'); bind('r-difficulty', 'difficulty'); bind('r-mistake', 'mistake'); bind('r-tag', 'tag'); bind('r-q', 'q'); bind('r-revisit', 'revisit', 'checked');
}

// ---------------------------------------------------------------- settings
async function viewSettings() {
  const S = await settings();
  const dataPath = await api.data.path();
  const listEditor = (key, title, hint) => `
    <div class="card">
      <h2>${title}</h2><p class="muted small">${hint}</p>
      <div class="chips" style="margin:10px 0">${S[key].map((x) => `<button class="chip" data-del="${key}" data-v="${esc(x)}">${esc(x)} <span class="x">✕</span></button>`).join('')}</div>
      <div class="row"><input type="text" id="add-${key}" placeholder="Add new…" style="max-width:260px"><button class="btn sm" data-add="${key}">Add</button></div>
    </div>`;
  $view.innerHTML = `
    <div class="page-head"><h1>Settings</h1></div>
    <div class="grid cols-2">
      ${listEditor('mistakeTypes', 'Mistake types', 'The reasons you can pick under "What went wrong?".')}
      ${listEditor('tags', 'Suggested tags', 'Quick suggestions when tagging a question. You can still type any new tag.')}
      ${listEditor('subjects', 'Subjects', 'Used for suggestions and the "Assign subjects" tool.')}
      <div class="card">
        <h2>About &amp; updates</h2>
        <p style="margin:8px 0 4px">JEE Test Analyzer <b>v${esc(UPDATE?.current || await api.appVersion())}</b></p>
        <p class="muted small" id="upd-status">${esc(updateText(UPDATE))}</p>
        <div class="row" style="margin-top:8px">
          <button class="btn" id="upd-check">Check for updates</button>
          ${UPDATE?.status === 'ready' ? '<button class="btn primary" id="upd-now">Restart &amp; update</button>' : ''}
          <a class="btn ghost" href="https://github.com/Hrideshsrivastava/jee-test-analyzer/releases" target="_blank">All releases</a>
        </div>
        <p class="muted small" style="margin-top:10px">The app checks for updates when it starts and every few hours, downloads them in the background, and installs them when you restart. Your data is never touched by updates.</p>
      </div>
      <div class="card">
        <h2>Your data</h2>
        <p class="muted small">Everything is stored on this computer only:<br><code>${esc(dataPath)}</code></p>
        <div class="row" style="margin-top:10px">
          <button class="btn" id="exp">Export backup</button>
          <button class="btn" id="imp">Import backup</button>
          <button class="btn" id="open">Open data folder</button>
        </div>
        <p class="muted small" style="margin-top:14px">A backup file contains all tests, images and notes. Use it to move to another computer.</p>
        <h2 style="margin-top:20px">Test website login</h2>
        <p class="muted small">The import window remembers your login. Log out here to switch accounts.</p>
        <button class="btn danger" id="logout">Log out of test website</button>
      </div>
    </div>`;
  $view.addEventListener('click', onClick);
  async function onClick(e) {
    const del = e.target.closest('[data-del]');
    if (del) { const k = del.dataset.del; await saveSettings({ ...SETTINGS, [k]: SETTINGS[k].filter((x) => x !== del.dataset.v) }); return route(); }
    const add = e.target.closest('[data-add]');
    if (add) {
      const k = add.dataset.add, v = document.getElementById('add-' + k).value.trim();
      if (v && !SETTINGS[k].includes(v)) { await saveSettings({ ...SETTINGS, [k]: [...SETTINGS[k], v] }); route(); }
    }
  }
  document.getElementById('upd-check').addEventListener('click', async () => { UPDATE = { ...(UPDATE || {}), ...(await api.updates.check()) }; renderUpdateBanner(); });
  document.getElementById('upd-now')?.addEventListener('click', () => api.updates.install());
  document.getElementById('exp').addEventListener('click', async () => { const p = await api.backup.export(); if (p) toast('Backup saved'); });
  document.getElementById('imp').addEventListener('click', async () => {
    try { const r = await api.backup.import(); if (r) { SETTINGS = null; toast(`Imported ${r.added} test(s)${r.skipped ? `, ${r.skipped} already existed` : ''}`); } }
    catch (e) { toast(e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')); }
  });
  document.getElementById('open').addEventListener('click', () => api.data.openFolder());
  document.getElementById('logout').addEventListener('click', async () => { await api.platformLogout(); toast('Logged out of the test website'); });
  return () => $view.removeEventListener('click', onClick);
}

// ---------------------------------------------------------------- updates
let UPDATE = null;
function renderUpdateBanner() {
  const b = document.getElementById('update-banner');
  const u = UPDATE;
  if (u && u.status === 'ready') {
    b.hidden = false;
    b.innerHTML = `<span><b>Version ${esc(u.version)} is ready.</b> Restart the app to finish updating. Your tests and notes are kept.</span>
      <button class="btn sm primary" id="upd-restart">Restart now</button><button class="btn sm ghost" id="upd-later">Later</button>`;
    b.querySelector('#upd-restart').addEventListener('click', () => api.updates.install());
    b.querySelector('#upd-later').addEventListener('click', () => { b.hidden = true; });
  } else if (u && u.status === 'downloading') {
    b.hidden = false;
    b.innerHTML = `<span class="muted">Downloading update ${esc(u.version || '')}… ${u.progress || 0}%</span>`;
  } else b.hidden = true;
  const st = document.getElementById('upd-status');
  if (st) st.textContent = updateText(u);
}
function updateText(u) {
  if (!u) return '';
  return {
    idle: 'Not checked yet.', checking: 'Checking for updates…', latest: 'You have the latest version.',
    downloading: `Downloading version ${u.version || ''}… ${u.progress || 0}%`, ready: `Version ${u.version} downloaded. Restart the app to install it.`,
    error: `Could not check for updates: ${u.error || 'unknown error'}`, unsupported: u.error || 'Automatic updates are not available here.',
  }[u.status] || '';
}
api.updates.get().then((u) => { UPDATE = u; renderUpdateBanner(); });
api.updates.onState((u) => { UPDATE = { ...(UPDATE || {}), ...u }; renderUpdateBanner(); });

route();
