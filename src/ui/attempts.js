/* Attempts: retake an imported paper against the clock, then compare attempts.
   Attempt 1 is the original test; every retake is stored on the test as test.attempts[i]
   ({ id, startedAt, endAt, durationSec, answers: { [n]: 'B' }, seen: { [n]: true }, endedAt }).
   Loaded before app.js and shares its helpers (esc, modal, toast, statusOf…). */
'use strict';

// ---------------------------------------------------------------- grading
const isNumericQ = (q) => /numer|integer|decimal/i.test(q.type || '') || (!q.type && !answerLetters(q.correctAnswer) && /\d/.test(q.correctAnswer || ''));
const correctLetters = (q) => {
  const l = answerLetters(q.correctAnswer);
  if (l) return l;
  // Some option questions store the option's number ("2") instead of its letter.
  const s = String(q.correctAnswer || '').replace(/[()\s]/g, '');
  return /^[1-9](,[1-9])*$/.test(s) ? s.split(',').map((d) => String.fromCharCode(64 + +d)) : null;
};
const isMultiQ = (q) => !isNumericQ(q) && (/multi|more than|one or more/i.test(q.type || '') || (!/single/i.test(q.type || '') && (correctLetters(q) || []).length > 1));
const optionLetters = (q) => {
  const n = Math.max(4, ...(correctLetters(q) || []).map((l) => l.charCodeAt(0) - 64));
  return Array.from({ length: n }, (_, i) => String.fromCharCode(65 + i));
};
// Tests whose options are numbered (1)-(4) on the page show those numbers; marks are stored as letters.
const optLabel = (q, l) => { const o = q.options?.[l.charCodeAt(0) - 65]?.label; return o && /^\d$/.test(o) ? o : l; };
const shownAnswer = (q, ans) => (isNumericQ(q) ? String(ans) : ans.split(',').map((l) => optLabel(q, l)).join(', '));
function numericRange(v) {
  const s = String(v || '').replace(/−/g, '-').trim();
  const num = '-?(?:\\d+\\.?\\d*|\\.\\d+)';
  const r = s.match(new RegExp(`^(${num})\\s*(?:–|~|-|to)\\s*(${num})$`, 'i'));
  if (r) return [Math.min(+r[1], +r[2]), Math.max(+r[1], +r[2])];
  return new RegExp(`^${num}$`).test(s) ? [+s, +s] : null;
}
/** Result of one marked answer: correct, incorrect, partial, skipped, or 'nokey' when no right answer was saved. */
function gradeAnswer(q, ans) {
  if (ans == null || ans === '') return 'skipped';
  if (isNumericQ(q)) {
    const r = numericRange(q.correctAnswer), v = parseFloat(ans);
    if (!r) return 'nokey';
    return v >= r[0] - 1e-9 && v <= r[1] + 1e-9 ? 'correct' : 'incorrect';
  }
  const right = correctLetters(q);
  if (!right) return 'nokey';
  const mine = ans.split(',').map((x) => x.trim());
  if (mine.some((l) => !right.includes(l))) return 'incorrect';
  return mine.length === right.length ? 'correct' : 'partial';
}
/** The paper's own marking, read from the marks of the original test (+4 / −1 when it can't be told).
    Partly right gets +1 per right option, as in JEE Advanced. */
function markingFor(qs) {
  const cache = new Map();
  return (q, grade, ans = '') => {
    const key = q.type || '';
    if (!cache.has(key)) {
      const same = qs.filter((x) => (x.type || '') === key && x.marks != null);
      const plus = same.filter((x) => x.status === 'correct' && x.marks > 0).map((x) => x.marks);
      const minus = same.filter((x) => x.status === 'incorrect' && x.marks <= 0).map((x) => x.marks);
      cache.set(key, { plus: plus.length ? Math.max(...plus) : 4, minus: minus.length ? Math.min(...minus) : -1 });
    }
    const m = cache.get(key);
    return grade === 'correct' ? m.plus : grade === 'incorrect' ? m.minus : grade === 'partial' ? ans.split(',').length : 0;
  };
}

const attemptNo = (t, aid) => (t.attempts || []).findIndex((a) => a.id === aid) + 2;
const finishedAttempts = (t) => (t.attempts || []).filter((a) => a.endedAt);

/** Every attempt with its own result, what it added, and the combined standing after it.
    A question counts as done once it was right in any attempt, and is counted once. */
function attemptSummary(t) {
  const qs = t.questions, mark = markingFor(qs), done = new Set(), rows = [];
  const add = (row, grade, marksOf) => {
    const c = { correct: 0, incorrect: 0, partial: 0, skipped: 0, review: 0, nokey: 0 };
    let marks = 0; const g = new Map(), fresh = [];
    for (const q of qs) {
      const s = grade(q); g.set(q.n, s); c[s]++; marks += marksOf(q, s) || 0;
      if (s === 'correct' && !done.has(q.n)) { done.add(q.n); fresh.push(q.n); }
    }
    rows.push({ ...row, grades: g, c, marks, fresh, total: done.size });
  };
  add({ no: 1, key: '1', label: 'Attempt 1 (the test)', date: t.takenOn || t.importedAt }, statusOf, (q) => q.marks);
  for (const a of finishedAttempts(t)) {
    const no = attemptNo(t, a.id);
    add({ no, key: String(no), label: `Attempt ${no}`, date: a.startedAt, a }, (q) => gradeAnswer(q, a.answers[q.n]), (q, g) => mark(q, g, a.answers[q.n]));
  }
  // Combined: right if ever right; otherwise the latest attempt that marked it, else the test.
  const combined = new Map(qs.map((q) => {
    if (done.has(q.n)) return [q.n, 'correct'];
    const last = [...rows].reverse().find((r) => !['skipped', 'nokey', 'review'].includes(r.grades.get(q.n)));
    return [q.n, last ? last.grades.get(q.n) : rows[0].grades.get(q.n)];
  }));
  const c = { correct: 0, incorrect: 0, partial: 0, skipped: 0, review: 0, nokey: 0 };
  combined.forEach((s) => c[s]++);
  return { rows, combined: { grades: combined, c }, done, total: qs.length, max: qs.reduce((s, q) => s + mark(q, 'correct'), 0), hasMarks: qs.some((q) => q.marks != null) };
}

/** How many questions were analysed in one attempt: marked, solution opened, or notes / Mark analysed.
    For the test itself: analysed outside the attempts. */
const analysedIn = (t, r, qs = t.questions) => qs.filter((q) => (r.a
  ? r.a.answers[q.n] || r.a.analysed?.[q.n]
  : isAnalysed(q) && !(t.attempts || []).some((a) => a.analysed?.[q.n] === 'first'))).length;
const GRADE_LABEL = { correct: 'Right', incorrect: 'Wrong', partial: 'Partly right', skipped: 'Not marked', review: 'Marked for review', nokey: 'No answer key' };
const donePct = (s) => pct(s.done.size, s.total);

// ---------------------------------------------------------------- overview card
function attemptsCardHtml(t) {
  const s = attemptSummary(t);
  const left = s.total - s.done.size;
  return `<div class="card" id="attempts-card" style="margin-bottom:16px">
    <div class="row" style="margin-bottom:12px"><h2 class="grow">My progress on this paper</h2><button class="btn sm primary" data-new-attempt>▶ New attempt</button></div>
    <div class="at-progress">
      <div class="at-big num">${donePct(s)}%</div>
      <div class="grow"><div><b class="num">${s.done.size} of ${s.total}</b> questions right so far${left ? `, ${left} left` : ''}</div>
        <div class="progress"><i style="width:${donePct(s)}%"></i></div></div>
      <a class="btn sm" href="#/test/${t.id}/result/all">See combined</a>
    </div>
    <div class="at-scroll"><table class="data" id="attempt-rows">
      <thead><tr><th>Attempt</th><th>Date</th><th class="n">Questions analysed</th><th></th></tr></thead>
      <tbody>${s.rows.map((r) => `<tr class="click" data-result="${r.key}">
        <td><b>${r.label}</b></td><td>${esc(fmtDate(r.date))}</td><td class="n"><b>${analysedIn(t, r)}</b> of ${s.total}</td>
        <td class="n"><a href="#/test/${t.id}/result/${r.key}">Open →</a></td></tr>`).join('')}</tbody></table></div>
  </div>`;
}
function mountAttemptsCard(t) {
  document.querySelectorAll('[data-new-attempt]').forEach((b) => b.addEventListener('click', () => attemptSetup(t)));
  document.getElementById('attempt-rows').addEventListener('click', (e) => {
    const k = e.target.closest('[data-result]')?.dataset.result; if (k) location.hash = `#/test/${t.id}/result/${k}`;
  });
}

function attemptSetup(t) {
  if (importState.running) return toast('Wait for the import to finish first');
  let min = 180;
  modal(`<h2>New attempt</h2>
    <p class="muted" style="margin-top:0">${esc(t.name)} · ${t.questions.length} questions · this will be Attempt ${(t.attempts || []).length + 2}</p>
    <div class="field-label">How long do you want?</div>
    <div class="row" id="at-pick" style="gap:8px;margin-bottom:14px">${[[60, '1 hour'], [120, '2 hours'], [180, '3 hours']].map(([m, l]) => `<button class="chip ${m === min ? 'on' : ''}" data-min="${m}">${l}</button>`).join('')}</div>
    <div class="row" style="align-items:end">
      <label class="field" style="margin:0"><span>Hours</span><input id="at-h" type="number" min="0" max="12" value="3" style="width:90px"></label>
      <label class="field" style="margin:0"><span>Minutes</span><input id="at-m" type="number" min="0" max="59" value="0" style="width:90px"></label>
    </div>
    <ul class="muted at-rules">
      <li>The app goes full screen and stays there until the time ends or you press <b>End attempt</b>. There is no pause.</li>
      <li>The answer and solution are hidden: press <span class="kbd">S</span> to see them.</li>
      <li>What you marked before, and the time you took, are hidden: press <span class="kbd">M</span> to see it.</li>
    </ul>
    <div class="row" style="justify-content:flex-end"><button class="btn" data-close>Cancel</button><button class="btn primary" id="at-go">Start attempt</button></div>`, (m, close) => {
    const h = m.querySelector('#at-h'), mm = m.querySelector('#at-m');
    m.querySelector('#at-pick').addEventListener('click', (e) => {
      const b = e.target.closest('[data-min]'); if (!b) return;
      min = +b.dataset.min; h.value = Math.floor(min / 60); mm.value = min % 60;
      m.querySelectorAll('[data-min]').forEach((x) => x.classList.toggle('on', x === b));
    });
    [h, mm].forEach((i) => i.addEventListener('input', () => m.querySelectorAll('[data-min]').forEach((x) => x.classList.toggle('on', +x.dataset.min === (+h.value || 0) * 60 + (+mm.value || 0)))));
    m.querySelector('[data-close]').addEventListener('click', close);
    m.querySelector('#at-go').addEventListener('click', async (e) => {
      const sec = Math.min(12 * 3600, Math.max(0, Math.round((+h.value || 0) * 60 + (+mm.value || 0))) * 60);
      if (!sec) return toast('Set at least one minute');
      e.target.disabled = true;
      try { const a = await api.attempts.start(t.id, sec); close(); attemptRun.begin(t, a, t.questions[0].n); }
      catch (err) { e.target.disabled = false; toast('Could not start: ' + err.message); }
    });
  });
}

// ---------------------------------------------------------------- the running attempt
// While one runs, the window is locked full screen (main process) and the router keeps the
// student on its question pages. The end time is fixed when it starts, so closing or
// restarting the app doesn't stop the clock.
const attemptRun = (() => {
  let cur = null; // { testId, a, no, n, ending }
  const bar = document.getElementById('atimer');
  const left = () => Math.ceil((Date.parse(cur.a.endAt) - Date.now()) / 1000);
  const clock = (s) => [Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60].map((x) => String(x).padStart(2, '0')).join(':');
  function tick() {
    if (!cur || cur.ending) return;
    const s = Math.max(0, left());
    document.getElementById('at-clock').textContent = clock(s);
    bar.classList.toggle('warn', s <= 600);
    if (s <= 0) finish();
  }
  function begin(t, a, n) {
    cur = { testId: t.id, a, no: attemptNo({ attempts: [...(t.attempts || []).filter((x) => x.id !== a.id), a] }, a.id), n };
    try { sessionStorage.removeItem('jta-attempt-filter'); } catch {}
    document.body.classList.add('attempting');
    bar.hidden = false;
    bar.innerHTML = `<span class="at-lab">Time left</span><span class="num" id="at-clock"></span>`;
    document.getElementById('at-end').hidden = false;
    api.attempts.lock(true);
    tick();
    const h = `#/test/${t.id}/attempt/${n}`;
    if (location.hash === h) route(); else location.hash = h;
  }
  async function finish() {
    if (!cur || cur.ending) return;
    const run = cur; run.ending = true;
    document.querySelectorAll('.modal-bg').forEach((m) => m.remove());
    try {
      await run.flush?.();
      await api.attempts.finish(run.testId, run.a.id);
    } catch (e) { toast('Could not save the end of this attempt: ' + e.message); }
    finally {
      cur = null;
      document.body.classList.remove('attempting');
      bar.hidden = true; bar.classList.remove('warn');
      document.getElementById('at-end').hidden = true;
      await api.attempts.lock(false);
    }
    location.hash = `#/test/${run.testId}/result/${run.no}`;
  }
  function confirmEnd() {
    if (!cur || document.querySelector('.modal-bg')) return;
    const marked = Object.keys(cur.a.answers).length;
    modal(`<h2>End this attempt?</h2><p>You have marked ${marked} of ${cur.total} questions and have ${clock(Math.max(0, left()))} left. You can't continue it after ending.</p>
      <div class="row" style="justify-content:flex-end"><button class="btn primary" data-close>Keep going</button><button class="btn danger" id="at-end-yes">End attempt</button></div>`, (m, close) => {
      m.querySelector('[data-close]').addEventListener('click', close);
      m.querySelector('#at-end-yes').addEventListener('click', () => { close(); finish(); });
    });
  }
  document.getElementById('at-end').addEventListener('click', confirmEnd);
  setInterval(tick, 500);
  return {
    begin, finish, current: () => cur,
    analysed(n, first) {
      if (!cur || cur.ending || cur.a.analysed?.[n]) return;
      cur.a.analysed = { ...(cur.a.analysed || {}), [n]: first ? 'first' : true };
      api.attempts.analysed(cur.testId, cur.a.id, n, first).catch((e) => toast('Not saved: ' + e.message));
    },
    /** Where the router must stay while an attempt runs (null: anywhere). */
    guard(hash) {
      if (!cur || cur.ending) return null;
      const m = hash.match(/^#\/test\/([\w-]+)\/attempt\/(\d+)$/);
      if (m && m[1] === cur.testId) { cur.n = +m[2]; return null; }
      return `#/test/${cur.testId}/attempt/${cur.n}`;
    },
    /** After a restart: carry on with an unfinished attempt, or show the result if its time ran out. */
    async resume() {
      const r = await api.attempts.active().catch(() => null);
      if (!r) return;
      const t = await api.tests.get(r.testId);
      if (r.expired) { location.hash = `#/test/${r.testId}/result/${attemptNo(t, r.attempt.id)}`; toast('The time for your last attempt ran out. Here is the result.'); }
      else begin(t, r.attempt, t.questions[0].n);
    },
  };
})();

// ---------------------------------------------------------------- marking on the question page
function markRowHtml(q, ans) {
  const hint = isNumericQ(q) ? '' : isMultiQ(q) ? 'one or more' : '';
  return `<div class="markrow" id="markrow"><b>Mark${hint ? ` <span class="muted small">(${hint})</span>` : ''}</b>${isNumericQ(q)
    ? `<input id="mark-num" type="text" inputmode="decimal" autocomplete="off" placeholder="Type your answer" value="${esc(ans || '')}">`
    : optionLetters(q).map((l) => `<button class="markopt" data-l="${l}" aria-pressed="false">${esc(optLabel(q, l))}</button>`).join('')}
    <button class="btn sm" id="mark-clear">Clear</button><span id="mark-verdict"></span></div>`;
}
/** Handles marking plus the S (answer and solution) and M (earlier marking) reveals. */
function mountAttemptQuestion(t, q, run, toggleSolution) {
  const page = document.querySelector('.qpage'), row = document.getElementById('markrow'), num = document.getElementById('mark-num');
  const a = run.a, multi = isMultiQ(q);
  let counted = !!a.answers[q.n]; // what the question list's counts already include
  let ansShown = false, mineShown = false, timer = null, dirty = false;
  run.total = t.questions.length;
  const earlierRight = attemptSummary(t).done.has(q.n);
  const draw = () => {
    const mine = (a.answers[q.n] || '').split(',').filter(Boolean), right = correctLetters(q) || [];
    row.querySelectorAll('.markopt').forEach((b) => {
      const on = mine.includes(b.dataset.l);
      b.classList.toggle('on', on); b.setAttribute('aria-pressed', on);
      b.classList.toggle('right', ansShown && right.includes(b.dataset.l));
      b.classList.toggle('wrong', ansShown && on && right.length > 0 && !right.includes(b.dataset.l));
    });
    const g = gradeAnswer(q, a.answers[q.n]);
    document.getElementById('mark-verdict').innerHTML = !ansShown ? '' : g === 'correct' ? '<span class="verdict ok">✓ Right</span>' : g === 'incorrect' ? '<span class="verdict bad">✗ Wrong</span>' : g === 'partial' ? '<span class="verdict part">Partly right</span>' : '';
    const chip = document.querySelector('#qd-grid .qchip.cur');
    const has = !!a.answers[q.n];
    if (chip) { chip.classList.toggle('answered', has); chip.classList.toggle('skipped', !has); }
    if (has !== counted) {
      for (const [k, d] of [['answered', has ? 1 : -1], ['unanswered', has ? -1 : 1]]) { const b = document.querySelector(`#qdrawer [data-st="${k}"] b`); if (b) b.textContent = +b.textContent + d; }
      counted = has;
    }
  };
  // Marked after the right answer was on screen: still counts, but the result says so.
  const opened = (run.opened ||= new Set());
  if (a.seen[q.n]) opened.add(q.n);
  const save = async () => {
    clearTimeout(timer); if (!dirty) return; dirty = false;
    try { await api.attempts.answer(t.id, a.id, q.n, a.answers[q.n] || null, !!a.seen[q.n]); }
    catch (e) { toast('Your answer was not saved: ' + e.message); }
  };
  const setAns = (v) => {
    if (run.ending) return;
    if (v) a.answers[q.n] = v; else delete a.answers[q.n];
    if (v && opened.has(q.n)) a.seen[q.n] = true; else delete a.seen[q.n];
    dirty = true; draw();
  };
  const pick = (l) => {
    if (!row.querySelector(`[data-l="${l}"]`)) return;
    const cur = (a.answers[q.n] || '').split(',').filter(Boolean);
    setAns(cur.includes(l) ? cur.filter((x) => x !== l).join(',') : multi ? [...cur, l].sort().join(',') : l); save();
  };
  row.addEventListener('click', (e) => { const b = e.target.closest('.markopt'); if (b) pick(b.dataset.l); });
  document.getElementById('mark-clear').addEventListener('click', () => { if (num) { num.value = ''; num.classList.remove('bad'); } setAns(''); save(); });
  num?.addEventListener('input', () => {
    const v = num.value.trim().replace(/−/g, '-'), ok = !v || /^[-+]?(\d+\.?\d*|\.\d+)$/.test(v);
    num.classList.toggle('bad', !ok);
    setAns(ok ? v : ''); clearTimeout(timer); timer = setTimeout(save, 400);
  });
  const toggleAnswer = () => {
    ansShown = !ansShown; if (ansShown) opened.add(q.n);
    page.classList.toggle('hide-ans', !ansShown); toggleSolution(ansShown); draw();
  };
  const toggleMine = () => {
    mineShown = !mineShown; if (mineShown && earlierRight) opened.add(q.n);
    page.classList.toggle('hide-mine', !mineShown);
    document.getElementById('togmine').innerHTML = `${mineShown ? 'Hide' : 'Show'} what I marked before <span class="kbd">M</span>`;
  };
  document.getElementById('togmine').addEventListener('click', toggleMine);
  document.querySelectorAll('[data-show-ans]').forEach((b) => b.addEventListener('click', toggleAnswer));
  run.flush = save;
  draw();
  return { toggleAnswer, toggleMine, pick, cleanup: save };
}

/** "Attempt 2: B ✓" for each finished attempt of one question. */
function earlierMarksHtml(t, q) {
  const list = finishedAttempts(t);
  if (!list.length) return '';
  return `<div class="earlier only-mine"><span class="muted small">Later attempts</span>${list.map((a) => {
    const g = gradeAnswer(q, a.answers[q.n]);
    return `<span class="em ${g}">Attempt ${attemptNo(t, a.id)}: <b>${esc(a.answers[q.n] ? shownAnswer(q, a.answers[q.n]) : 'not marked')}</b>${g === 'correct' ? ' ✓' : g === 'incorrect' ? ' ✗' : ''}</span>`;
  }).join('')}</div>`;
}

// ---------------------------------------------------------------- result of one attempt, or all combined
async function viewResult(id, key) {
  const t = await api.tests.get(id);
  const s = attemptSummary(t);
  const all = key === 'all', r = all ? { ...s.combined, label: 'All attempts combined' } : s.rows.find((x) => x.key === key);
  if (!r) { location.hash = `#/test/${id}`; return; }
  const first = s.rows[0], qs = t.questions;
  const subjects = [...new Set(qs.map(subjectOf))];
  const num = (list, g) => list.filter((q) => r.grades.get(q.n) === g).length;
  const notRight = qs.filter((q) => r.grades.get(q.n) !== 'correct').map((q) => q.n);
  const seen = r.a ? Object.keys(r.a.seen).filter((n) => r.a.answers[n]).length : 0;
  const mark = markingFor(qs);
  const marksOf = (list) => list.reduce((x, q) => x + ((!all && r.no === 1 ? q.marks : mark(q, r.grades.get(q.n), r.a?.answers[q.n])) || 0), 0);
  const tile = (l, v, sub = '', color = '') => `<div class="tile"><div class="label">${l}</div><div class="value"${color ? ` style="color:var(--${color}-text)"` : ''}>${v}</div>${sub ? `<div class="sub">${sub}</div>` : ''}</div>`;
  const FILTERS = [['', 'All'], ['correct', 'Right'], ['incorrect', 'Wrong'], ['partial', 'Partly right'], ['skipped', 'Not marked'], ['review', 'Marked for review'], ['nokey', 'No answer key'], ...(!all && r.no > 1 ? [['fresh', 'Newly right']] : [])]
    .filter(([k]) => !k || (k === 'fresh' ? r.fresh.length : r.c[k]));
  let f = '';

  $view.innerHTML = `
    <div class="page-head"><a class="btn ghost" href="#/test/${id}">← ${esc(t.name)}</a><h1>${r.label}</h1>
      ${notRight.length ? `<button class="btn primary" id="go-wrong">Go through the ${all ? `${notRight.length} ` : 'ones '}not right →</button>` : ''}</div>
    <div class="chips" id="res-tabs" style="margin-bottom:16px"><a class="chip ${all ? 'on' : ''}" href="#/test/${id}/result/all">Combined</a>${s.rows.map((x) => `<a class="chip ${x.key === key ? 'on' : ''}" href="#/test/${id}/result/${x.key}">${x.label}</a>`).join('')}</div>
    <div class="tiles">
      ${all ? tile('Completed', `${donePct(s)}%`, `${s.done.size} of ${s.total} questions right`)
        : s.hasMarks ? tile('Marks', `${r.marks} <span class="muted" style="font-size:15px">/ ${s.max}</span>`, r.no > 1 ? `${first.marks} in the test (${r.marks - first.marks >= 0 ? '+' : '−'}${Math.abs(r.marks - first.marks)})` : 'from site marks') : ''}
      ${all ? tile('Right', r.c.correct, '', 'correct') + tile('Wrong', r.c.incorrect, '', 'incorrect') + (r.c.partial ? tile('Partly right', r.c.partial) : '') + tile('Not marked', r.c.skipped + r.c.review)
        : tile('Questions analysed', `${analysedIn(t, r)} <span class="muted" style="font-size:15px">/ ${s.total}</span>`)}
    </div>
    ${seen ? `<p class="muted small">${seen} of your answers ${seen === 1 ? 'was' : 'were'} marked after the right answer was on screen. ${seen === 1 ? 'It is' : 'They are'} counted, and shown with 👁 below.</p>` : ''}
    <div class="card" style="margin-bottom:16px"><h2 style="margin-bottom:10px">Subject-wise</h2><table class="data">
      <thead><tr><th>Subject</th><th class="n">Qs</th>${all ? '<th class="n">Right</th><th class="n">Wrong</th><th class="n">Not marked</th><th class="n">Right in the test</th>' : `<th class="n">Analysed</th>${s.hasMarks ? '<th class="n">Marks</th>' : ''}`}</tr></thead>
      <tbody>${subjects.map((x) => { const l = qs.filter((q) => subjectOf(q) === x); return `<tr><td>${esc(x)}</td><td class="n">${l.length}</td>${all ? `<td class="n">${num(l, 'correct')}</td><td class="n">${num(l, 'incorrect')}</td><td class="n">${num(l, 'skipped') + num(l, 'review')}</td><td class="n">${l.filter((q) => first.grades.get(q.n) === 'correct').length}</td>` : `<td class="n">${analysedIn(t, r, l)}</td>${s.hasMarks ? `<td class="n">${marksOf(l)}</td>` : ''}`}</tr>`; }).join('')}</tbody></table></div>
    <div class="card"><div class="row" style="margin-bottom:14px"><h2 class="grow">Questions</h2><div class="chips" id="res-filter"></div></div><div id="res-grid"></div></div>`;

  const shown = () => qs.filter((q) => !f || (f === 'fresh' ? r.fresh.includes(q.n) : r.grades.get(q.n) === f));
  const draw = () => {
    document.getElementById('res-filter').innerHTML = FILTERS.map(([k, l]) => `<button class="chip ${k === f ? 'on' : ''}" data-f="${k}">${l}${all ? ` · ${k === '' ? qs.length : r.c[k]}` : ''}</button>`).join('');
    document.getElementById('res-grid').innerHTML = subjects.map((x) => ({ x, l: shown().filter((q) => subjectOf(q) === x) })).filter((g) => g.l.length).map((g) => `<div class="qgroup">${subjects.length > 1 ? `<h3>${esc(g.x)}</h3>` : ''}<div class="qgrid">${g.l.map((q) => { const k = r.grades.get(q.n); return `<a class="qchip ${k === 'nokey' ? 'skipped' : k}" data-n="${q.n}" href="#/test/${id}/q/${q.n}" title="Q${q.n} · ${GRADE_LABEL[k]}">${q.n}${r.a?.seen[q.n] ? '<span class="eye">👁</span>' : ''}</a>`; }).join('')}</div></div>`).join('');
  };
  draw();
  // Opening a question from here makes Prev/Next walk only through the list on screen.
  const open = (list, label, n) => {
    sessionStorage.setItem('jta-nav-filter', JSON.stringify({ testId: id, topicBy: 'topic', ...(list.length < qs.length ? { only: list, onlyLabel: label } : {}) }));
    location.hash = `#/test/${id}/q/${n}`;
  };
  document.getElementById('res-filter').addEventListener('click', (e) => { const b = e.target.closest('[data-f]'); if (b) { f = b.dataset.f; draw(); } });
  document.getElementById('res-grid').addEventListener('click', (e) => {
    const c = e.target.closest('[data-n]'); if (!c) return; e.preventDefault();
    open(shown().map((q) => q.n), `${r.label}: ${FILTERS.find(([k]) => k === f)[1]}`, +c.dataset.n);
  });
  document.getElementById('go-wrong')?.addEventListener('click', () => open(notRight, `${r.label}: not right`, notRight[0]));
  window.scrollTo(0, 0);
}
