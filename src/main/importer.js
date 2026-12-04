// Opens the test link in a built-in browser window (with its own saved login),
// waits for the solutions page, clicks through every question and saves it locally.
const { BrowserWindow, session } = require('electron');
const fs = require('fs');
const path = require('path');
const { applyMeta, isIdLike, isSlug } = require('./subjects');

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

  async run(url) {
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
      webPreferences: { partition: PARTITION, contextIsolation: true, nodeIntegration: false, sandbox: true },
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
    this.log(`Found ${chips.length} questions. Reading them one by one…`, { phase: 'reading', total: chips.length, done: 0 });

    const id = 't' + Date.now().toString(36);
    const imgDir = this.store.imageDir(id);
    const ses = session.fromPartition(PARTITION);
    const questions = [];
    let prevSig = null;

    for (const chip of chips) {
      if (this.cancelled) throw new Error('Import cancelled.');
      await this.exec(`__JTA__.goTo(${chip.n})`);
      let data = null;
      const t0 = Date.now();
      while (Date.now() - t0 < 20000) {
        await sleep(250);
        const elapsed = Date.now() - t0;
        data = await this.exec('__JTA__.read()');
        if (!data || data.number !== chip.n) continue;
        const sig = JSON.stringify(data.questionImages.map((i) => i.src));
        if (sig === prevSig && elapsed < 3000) continue; // give the new question's images time to swap in
        const textOnly = !data.questionImages.length && data.questionText && elapsed > 2500;
        if (data.imagesReady || textOnly || elapsed > 15000) { prevSig = sig; break; }
      }
      // The solution often loads after the question (separate request / lazy on scroll):
      // scroll to it and wait up to ~8s for its images.
      if (data && data.number === chip.n && !data.solutionReady) {
        const s0 = Date.now();
        while (Date.now() - s0 < 8000) {
          await this.exec('__JTA__.revealSolution()').catch(() => {});
          await sleep(300);
          const d2 = await this.exec('__JTA__.read()').catch(() => null);
          if (!d2 || d2.number !== chip.n) continue;
          data = d2;
          if (d2.solutionReady) break;
          // A solution section with text but no image: give it 3s, then accept.
          if (d2.hasSolutionSection && d2.solutionText && Date.now() - s0 > 3000) break;
        }
        if (!data.solutionImages.length && !data.solutionText) this.log(`Question ${chip.n}: no solution found on the page.`);
      }
      if (!data || data.number !== chip.n) {
        this.log(`Question ${chip.n}: could not open it, skipping.`);
        continue;
      }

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
        images: { question: [], solution: [], answerShot: null, questionShot: null },
        sources: { question: data.questionImages.map((i) => i.src), solution: data.solutionImages.map((i) => i.src) },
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
      for (const [i, im] of data.questionImages.entries()) { const f = await grab(im.src, `q${chip.n}-${i}`); if (f) q.images.question.push(f); }
      for (const [i, im] of data.solutionImages.entries()) { const f = await grab(im.src, `s${chip.n}-${i}`); if (f) q.images.solution.push(f); }

      // Screenshot of the answer area (shows options / your answer exactly as the site shows it).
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
      q.images.answerShot = await shot('answer', `a${chip.n}`);
      if (!q.images.question.length) q.images.questionShot = await shot('question', `qs${chip.n}`);

      questions.push(q);
      this.log(`Question ${chip.n} saved (${q.status}).`, { phase: 'reading', total: chips.length, done: questions.length });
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
      test.importedAt = prev.importedAt || test.importedAt;
      this.store.saveTest(test);
      this.store.deleteTest(prev.id);
      try { fs.rmSync(path.join(this.store.dir, 'debug', `${prev.id}-network.json`), { force: true }); } catch {}
      this.log('This test was imported before. Updated it and kept all your notes, tags and images.');
    } else {
      this.store.saveTest(test);
    }
    const missingSol = questions.filter((q) => !q.images.solution.length && !q.solutionText).length;
    if (missingSol) this.log(`${missingSol} question(s) had no solution on the page.`);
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
