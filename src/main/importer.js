// Opens the test link in a built-in browser window (with its own saved login),
// waits for the solutions page, clicks through every question and saves it locally,
// with its solution: each question gets up to 15 seconds for its solution to load.
//
// Why solutions used to go missing, and what this does about each:
// - The import window was throttled by Chromium when it wasn't in front, so the page's lazy
//   loaders and timers barely ran: backgroundThrottling is now off.
// - Only the page and one panel were scrolled; a solution in a nested scroll area stayed
//   off-screen. Every scrollable ancestor is scrolled and the solution put in view.
// - 8 seconds wasn't always enough; now up to 15 per question (moving on as soon as it's in).
// - Solutions written as text/formulas had no image, so nothing showed in the app. They are
//   now saved as screenshots. Tests whose questions are typed too (HTML + MathJax) get one
//   picture of the question with its options and one of the whole solution (see typedShot).
// - As a fallback the solution image is read from the page's own data (see netdata.js).
const { BrowserWindow, session } = require('electron');
const fs = require('fs');
const path = require('path');
const { applyMeta, isIdLike, isSlug, textKey } = require('./subjects');
const { NetIndex, markedToText } = require('./netdata');

const SOLUTION_WAIT_MS = 15000;

const PARTITION = 'persist:test-platform';
const READER = fs.readFileSync(path.join(__dirname, '..', 'scraper', 'page-reader.js'), 'utf8');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function normStatus(s) {
  const t = String(s || '').toLowerCase();
  if (t.includes('partial')) return 'partial';
  if (t.includes('incorrect') || t.includes('wrong')) return 'incorrect';
  if (t.includes('correct')) return 'correct';
  if (t.includes('review')) return 'review';
  return 'skipped';
}

function parseTime(s) {
  if (!s) return null;
  const str = String(s).toLowerCase();
  let m;
  if ((m = str.match(/^(\d+):(\d{1,2})(?::(\d{1,2}))?$/))) return m[3] ? +m[1] * 3600 + +m[2] * 60 + +m[3] : +m[1] * 60 + +m[2];
  let total = 0, found = false;
  for (const [re, mul] of [[/(\d+(?:\.\d+)?)\s*h/, 3600], [/(\d+(?:\.\d+)?)\s*m(?!s)/, 60], [/(\d+(?:\.\d+)?)\s*s/, 1]]) {
    const x = str.match(re); if (x) { total += parseFloat(x[1]) * mul; found = true; }
  }
  if (found) return Math.round(total);
  const n = parseFloat(str);
  return Number.isFinite(n) ? Math.round(n) : null;
}

function parseMarks(s) {
  if (s == null) return null;
  const m = String(s).replace(/\s/g, '').match(/^[+]?(-?\d+(?:\.\d+)?)/);
  return m ? parseFloat(m[1]) : null;
}

class Importer {
  constructor(store, send) {
    this.store = store;
    this.send = send; // (event, payload) => void  — progress to the UI
    this.win = null;
    this.cancelled = false;
    this.running = false;
  }

  log(msg, extra = {}) { this.send('import:progress', { msg, ...extra }); }

  /** @param {{solutions?: boolean}} opts  solutions: false skips loading solutions (faster import). */
  async run(url, opts = {}) {
    this.loadSolutions = opts.solutions !== false;
    if (this.running) throw new Error('An import is already running.');
    if (!/^https?:\/\//i.test(url)) throw new Error('Please paste a full link starting with https://');
    this.running = true; this.cancelled = false;
    try { return await this._run(url); }
    finally {
      this.running = false;
      if (this.win && !this.win.isDestroyed()) this.win.close();
      this.win = null;
    }
  }

  cancel() { this.cancelled = true; }
  showWindow() { if (this.win && !this.win.isDestroyed()) { this.win.show(); this.win.focus(); } }

  async exec(code) {
    if (!this.win || this.win.isDestroyed()) throw new Error('The import window was closed.');
    const run = this.win.webContents.executeJavaScript(`${READER};\n${code}`, true);
    let timer;
    const timeout = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('page did not respond')), 8000); });
    try { return await Promise.race([run, timeout]); } finally { clearTimeout(timer); }
  }

  async _run(url) {
    const payloads = [];
    let capturedBytes = 0;
    this.win = new BrowserWindow({
      width: 1200, height: 950, show: true, title: 'Test page — log in if asked',
      autoHideMenuBar: true,
      webPreferences: { partition: PARTITION, contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false },
    });
    const wc = this.win.webContents;
    wc.setWindowOpenHandler(({ url: u }) => { wc.loadURL(u); return { action: 'deny' }; });

    // Capture the JSON the page loads, so we can find subject/chapter info.
    await wc.loadURL('about:blank').catch(() => {});
    const dbg = wc.debugger;
    const jsonReqs = new Set();
    try {
      dbg.attach('1.3');
      dbg.on('message', async (_e, method, params) => {
        if (method === 'Network.responseReceived' && /json/i.test(params.response.mimeType || '')) jsonReqs.add(params.requestId);
        if (method === 'Network.loadingFinished' && jsonReqs.has(params.requestId)) {
          jsonReqs.delete(params.requestId);
          if (capturedBytes > 40e6) return;
          try {
            const { body, base64Encoded } = await dbg.sendCommand('Network.getResponseBody', { requestId: params.requestId });
            const text = base64Encoded ? Buffer.from(body, 'base64').toString('utf8') : body;
            capturedBytes += text.length;
            payloads.push(JSON.parse(text));
          } catch { /* not JSON or gone */ }
        }
      });
      await dbg.sendCommand('Network.enable', { maxResourceBufferSize: 20e6, maxTotalBufferSize: 100e6 });
    } catch (e) { this.log('Note: could not watch network data (' + e.message + '). Subjects may need to be set by hand.'); }

    this.log('Opening the test page…', { phase: 'open' });
    wc.loadURL(url).catch(() => {});

    // 1) Wait for the solutions page (user may need to log in first).
    const started = Date.now();
    const deadline = started + 15 * 60 * 1000;
    let info = null, warned = false;
    while (Date.now() < deadline) {
      if (this.cancelled) throw new Error('Import cancelled.');
      if (this.win.isDestroyed()) throw new Error('The test window was closed before the questions loaded.');
      try { info = await this.exec('__JTA__.pageInfo()'); } catch { info = null; }
      if (info && info.isSolutionsPage) break;
      if (!warned && Date.now() - started > 8000) {
        warned = true;
        this.log('Waiting for the solutions page. If you see a login screen, log in inside the window that opened. If you land somewhere else, open the test\'s Solutions page there.', { phase: 'waiting' });
      }
      await sleep(1000);
    }
    if (!info || !info.isSolutionsPage) throw new Error('Timed out waiting for the solutions page.');

    await this.exec('__JTA__.selectAllTab()');
    await sleep(800);
    const chips = await this.exec('__JTA__.chips()');
    const tabs = await this.exec('__JTA__.tabCounts()');
    this.log(`Found ${chips.length} questions. Reading them one by one${this.loadSolutions ? ', with solutions (up to 15 seconds each)' : ' (solutions not loaded)'}…`, { phase: 'reading', total: chips.length, done: 0 });

    const id = 't' + Date.now().toString(36);
    const imgDir = this.store.imageDir(id);
    const ses = session.fromPartition(PARTITION);
    const questions = [];
    const net = new NetIndex(payloads);
    let prevSig = null, prevSolText = null;
    let missingSolutions = 0;

    for (const chip of chips) {
      if (this.cancelled) throw new Error('Import cancelled.');
      await this.exec(`__JTA__.goTo(${chip.n})`);
      let data = null, lastTyped = null;
      const t0 = Date.now();
      while (Date.now() - t0 < 20000) {
        await sleep(250);
        const elapsed = Date.now() - t0;
        data = await this.exec('__JTA__.read()');
        if (!data || data.number !== chip.n) continue;
        const sig = JSON.stringify([data.questionImages.map((i) => i.src), data.questionTyped ? [data.questionText, data.options.map((o) => o.text)] : null]);
        if (sig === prevSig && elapsed < 3000) continue; // give the new question's images time to swap in
        if (data.questionTyped) {
          // Typed question: ready once its formulas are drawn and it stopped changing.
          const settled = sig === lastTyped; lastTyped = sig;
          if (settled && (data.questionTypedReady || elapsed > 8000)) { prevSig = sig; break; }
          continue;
        }
        const textOnly = !data.questionImages.length && data.questionText && elapsed > 2500;
        if (data.imagesReady || textOnly || elapsed > 15000) { prevSig = sig; break; }
      }
      if (!data || data.number !== chip.n) {
        this.log(`Question ${chip.n}: could not open it, skipping.`);
        continue;
      }

      // The solution often loads after the question (separate request / lazy on scroll / a toggle).
      // Bring it into view and give it up to 15 seconds, moving on as soon as it's there.
      let netEntry = null;
      const findNet = () => net.find(data.questionImages.map((i) => i.src), textKey(data.questionProse));
      if (this.loadSolutions) {
        const s0 = Date.now();
        let lastLog = 0, lastSol = null;
        while (Date.now() - s0 < SOLUTION_WAIT_MS) {
          if (this.cancelled) throw new Error('Import cancelled.');
          const el = Date.now() - s0;
          if (data.solutionTyped) {
            // Typed solution: wait until it is this question's, fully drawn and no longer changing.
            const settled = data.solutionText === lastSol && (data.solutionText !== prevSolText || el > 3000);
            lastSol = data.solutionText;
            if (settled && (data.solutionTypedReady || el > 8000)) break;
          } else if (data.solutionReady) break;
          netEntry = findNet();
          // Page data has the solution image, but the page isn't showing it: don't wait the full 15s.
          if (!data.solutionTyped && netEntry && netEntry.solutions.length && el > 4000) break;
          // A text/formula solution with no image: give images 5s to appear, then take a screenshot.
          if (!data.solutionTyped && data.solutionHasContent && !data.solutionImages.length && el > 5000) break;
          if (el - lastLog > 5000 && el > 4000) { lastLog = el; this.log(`Question ${chip.n}: waiting for the solution to load…`); }
          await this.exec(`__JTA__.revealSolution(${chip.n})`).catch(() => {});
          await sleep(400);
          const d2 = await this.exec('__JTA__.read()').catch(() => null);
          if (d2 && d2.number === chip.n) data = d2;
        }
      }
      if (!netEntry) netEntry = findNet();
      prevSolText = data.solutionTyped ? data.solutionText : null;

      const q = {
        n: chip.n,
        status: normStatus(data.status || chip.status),
        statusRaw: data.status || chip.status,
        marks: parseMarks(data.marks),
        marksRaw: data.marks,
        type: data.type || null,
        topic: data.topics[0] || null,
        topicsAll: data.topics,
        subject: null,
        chapter: null,
        time: data.time,
        timeSec: parseTime(data.time),
        correctAnswer: data.correctAnswer,
        yourAnswer: data.yourAnswer,
        options: data.options,
        bookmarked: data.bookmarked,
        hasVideoSolution: data.hasVideoSolution,
        questionText: data.questionText,
        solutionText: data.solutionText,
        answerText: data.answerText,
        images: { question: [], solution: [], solutionShots: [], questionShot: null },
        sources: { question: data.questionImages.map((i) => i.src), solution: [], ...(data.questionProse ? { questionKey: textKey(data.questionProse) } : {}) },
        analysis: {},
      };

      // Download images with the logged-in session.
      const grab = async (src, name) => {
        try {
          const res = await ses.fetch(src);
          if (!res.ok) throw new Error('HTTP ' + res.status);
          const ext = (/(png|jpe?g|gif|webp|svg)/i.exec((res.headers.get('content-type') || '') + src) || ['png'])[0].replace('jpeg', 'jpg').toLowerCase();
          const file = `${name}.${ext}`;
          fs.writeFileSync(path.join(imgDir, file), Buffer.from(await res.arrayBuffer()));
          return file;
        } catch (e) { this.log(`Question ${chip.n}: image download failed (${e.message})`); return null; }
      };
      // One picture of a typed question or solution, however long it is.
      const typedShot = async (which, name) => {
        try {
          if (!(await this.exec(`__JTA__.cleanView(${JSON.stringify(which)})`))) return null;
          let r = null;
          for (let i = 0; i < 20; i++) { await sleep(100); r = await this.exec('__JTA__.cleanRect()'); if (!r || r.ready) break; }
          if (!r || r.width < 20 || r.height < 20) return null;
          const { data: png } = await dbg.sendCommand('Page.captureScreenshot', {
            format: 'png', captureBeyondViewport: true,
            clip: { x: r.x, y: r.y, width: r.width, height: Math.min(r.height, 8000), scale: Math.max(1, 2 / r.dpr) },
          });
          const file = `${name}.png`;
          fs.writeFileSync(path.join(imgDir, file), Buffer.from(png, 'base64'));
          return file;
        } catch { return null; } finally { await this.exec('__JTA__.clearClean()').catch(() => {}); }
      };
      if (!data.questionTyped) for (const [i, im] of data.questionImages.entries()) { const f = await grab(im.src, `q${chip.n}-${i}`); if (f) q.images.question.push(f); }

      // Solution: the images on the page; else the ones in the page's data; else screenshots
      // of a text/formula solution.
      if (this.loadSolutions) {
      const domSol = data.solutionTyped ? [] : data.solutionImages.filter((i) => i.complete || i.w > 0).map((i) => i.src);
      if (data.solutionTyped || (data.solutionHasContent && !domSol.length && !netEntry?.solutions.length)) {
        const f = await typedShot('solution', `ss${chip.n}-0`);
        if (f) q.images.solutionShots.push(f);
      }
      const solSrcs = q.images.solutionShots.length ? [] : domSol.length ? domSol : (netEntry ? netEntry.solutions : []);
      q.sources.solution = solSrcs;
      for (const [i, src] of solSrcs.entries()) { const f = await grab(src, `s${chip.n}-${i}`); if (f) q.images.solution.push(f); }
      if (!q.images.solution.length && !q.images.solutionShots.length && (data.solutionHasContent || data.solutionTyped)) {
        for (let i = 0; i < 4; i++) {
          const sl = await this.exec(`__JTA__.solutionSlice(${i})`).catch(() => null);
          if (!sl) break;
          await sleep(150);
          try {
            const img = await wc.capturePage(sl.rect);
            if (!img.isEmpty()) { const file = `ss${chip.n}-${i}.png`; fs.writeFileSync(path.join(imgDir, file), img.toPNG()); q.images.solutionShots.push(file); }
          } catch {}
          if (!sl.more) break;
        }
      }
      if (!q.images.solution.length && !q.images.solutionShots.length) {
        missingSolutions++;
        this.log(`Question ${chip.n}: no solution found on the page.`);
      }
      }

      // The student's marked answer from page data, if the page didn't show it in a readable way.
      if (!q.yourAnswer && netEntry && netEntry.marked !== undefined) {
        q.yourAnswer = markedToText(netEntry.marked, netEntry.record, /numer|integer|decimal/i.test(q.type || ''));
        // Options numbered 1-4 on the page: use the same numbers as the correct answer.
        if (q.yourAnswer && /^[A-J](, [A-J])*$/.test(q.yourAnswer)) q.yourAnswer = q.yourAnswer.split(', ').map((l) => q.options[l.charCodeAt(0) - 65]?.label || l).join(', ');
      }
      await this.exec('__JTA__.scrollTop()').catch(() => {});

      // Only if the question has no image (e.g. a text question): keep a picture of it.
      const shot = async (which, name) => {
        try {
          const rect = await this.exec(`__JTA__.blockRect(${JSON.stringify(which)})`);
          if (!rect || rect.width < 5 || rect.height < 5) return null;
          await sleep(120);
          const img = await wc.capturePage(rect);
          if (img.isEmpty()) return null;
          const file = `${name}.png`;
          fs.writeFileSync(path.join(imgDir, file), img.toPNG());
          return file;
        } catch { return null; }
      };
      if (!q.images.question.length) q.images.questionShot = (await typedShot('question', `qs${chip.n}`)) || (await shot('question', `qs${chip.n}`));

      questions.push(q);
      this.log(`Question ${chip.n} saved (${q.status}${q.images.solution.length || q.images.solutionShots.length ? ', with solution' : ''}).`, { phase: 'reading', total: chips.length, done: questions.length });
    }

    // Keep a copy of the captured data (stays on this computer). Used by "Re-detect subjects".
    try {
      const dbgDir = path.join(this.store.dir, 'debug');
      fs.mkdirSync(dbgDir, { recursive: true });
      const keep = []; let size = 0;
      for (const p of payloads) { const j = JSON.stringify(p); if (size + j.length > 60e6) break; keep.push(p); size += j.length; }
      fs.writeFileSync(path.join(dbgDir, `${id}-network.json`), JSON.stringify(keep));
    } catch {}

    const test = {
      id,
      name: null,
      sourceUrl: url,
      importedAt: new Date().toISOString(),
      takenOn: new Date().toISOString().slice(0, 10),
      siteCounts: tabs,
      solutionsLoaded: this.loadSolutions,
      notes: '',
      questions,
    };

    // 2) Subjects / chapters from the page's own data.
    const r = applyMeta(test, payloads);
    this.log(r.subjects
      ? `Subjects found for ${r.subjects}/${r.total} questions${r.placeholders ? ` (${r.placeholders} subject name(s) weren't in the page data, shown as "Subject 1", "Subject 2"… — click the name on the overview to rename)` : ''}. Chapters found for ${r.chapters}.`
      : 'Subjects were not found on the page. You can set them with the "Assign subjects" tool.');

    // 3) Same link imported before? Update that test and keep everything you wrote.
    const prev = this.store.listTests().find((x) => x.sourceUrl === url && x.id !== id);
    if (prev) {
      const good = (v) => v && !isIdLike(v) && !isSlug(v) && !/^Subject \d+$/.test(v);
      const oldQ = new Map(prev.questions.map((q) => [q.n, q]));
      for (const q of questions) {
        const o = oldQ.get(q.n);
        if (!o) continue;
        q.analysis = o.analysis || {};
        for (const att of q.analysis.attachments || []) {
          try { fs.copyFileSync(this.store.resolveImage(prev.id, att.file), path.join(imgDir, att.file)); } catch {}
        }
        for (const k of ['subject', 'chapter', 'topic']) if (good(o[k])) q[k] = o[k];
      }
      if (good(prev.name)) test.name = prev.name;
      test.takenOn = prev.takenOn || test.takenOn;
      test.notes = prev.notes || '';
      if (prev.attempts) test.attempts = prev.attempts;
      test.importedAt = prev.importedAt || test.importedAt;
      this.store.saveTest(test);
      this.store.deleteTest(prev.id);
      try { fs.rmSync(path.join(this.store.dir, 'debug', `${prev.id}-network.json`), { force: true }); } catch {}
      this.log('This test was imported before. Updated it and kept all your notes, tags, images and attempts.');
    } else {
      this.store.saveTest(test);
    }
    if (missingSolutions) this.log(`${missingSolutions} question(s) had no solution on the page.`);
    this.log(`Done! Imported ${questions.length} questions.`, { phase: 'done', id });
    return { id, count: questions.length };
  }
}

/** Re-run subject/chapter detection for an already imported test from its saved page data. */
function redetect(store, id) {
  const t = store.getTest(id);
  const f = path.join(store.dir, 'debug', `${store.safeId(id)}-network.json`);
  if (!fs.existsSync(f)) throw new Error('No saved page data for this test. Import it again to detect subjects.');
  let payloads;
  try { payloads = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { throw new Error('The saved page data for this test is damaged. Import it again to detect subjects.'); }
  const r = applyMeta(t, payloads);
  store.saveTest(t);
  return r;
}

async function logoutPlatform() {
  await session.fromPartition(PARTITION).clearStorageData();
}

module.exports = { Importer, logoutPlatform, redetect, normStatus, parseTime, parseMarks };
