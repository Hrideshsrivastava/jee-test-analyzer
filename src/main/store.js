// Local, file-based storage. Everything lives in one data folder:
//   <data>/tests/<id>.json      test + per-question analysis
//   <data>/images/<id>/...      downloaded question/solution images & screenshots
//   <data>/settings.json        tag list, mistake types, etc.
const fs = require('fs');
const path = require('path');

const DEFAULT_SETTINGS = {
  mistakeTypes: [
    'Concept gap', 'Silly mistake', 'Calculation error', 'Misread question',
    'Formula forgot', 'Time pressure', 'Guessed', 'Overthinking', 'Didn\'t know approach',
  ],
  tags: ['Important', 'Revise', 'Lengthy', 'Tricky', 'Easy marks lost', 'New concept'],
  subjects: ['Physics', 'Chemistry', 'Mathematics'],
};

class Store {
  constructor(dir) {
    this.dir = dir;
    this.testsDir = path.join(dir, 'tests');
    this.imagesDir = path.join(dir, 'images');
    fs.mkdirSync(this.testsDir, { recursive: true });
    fs.mkdirSync(this.imagesDir, { recursive: true });
  }

  _write(file, data) {
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
    fs.renameSync(tmp, file);
  }

  safeId(id) {
    if (!/^[a-zA-Z0-9_-]+$/.test(String(id))) throw new Error('Bad id');
    return id;
  }

  settings() {
    const f = path.join(this.dir, 'settings.json');
    let s = {};
    try { s = JSON.parse(fs.readFileSync(f, 'utf8')); } catch {}
    return { ...DEFAULT_SETTINGS, ...s };
  }

  saveSettings(s) { this._write(path.join(this.dir, 'settings.json'), s); return this.settings(); }

  listTests() {
    return fs.readdirSync(this.testsDir).filter((f) => f.endsWith('.json')).map((f) => {
      try { return JSON.parse(fs.readFileSync(path.join(this.testsDir, f), 'utf8')); } catch { return null; }
    }).filter(Boolean).sort((a, b) => (b.takenOn || b.importedAt || '').localeCompare(a.takenOn || a.importedAt || ''));
  }

  getTest(id) {
    return JSON.parse(fs.readFileSync(path.join(this.testsDir, this.safeId(id) + '.json'), 'utf8'));
  }

  saveTest(test) {
    this.safeId(test.id);
    test.updatedAt = new Date().toISOString();
    this._write(path.join(this.testsDir, test.id + '.json'), test);
    return test;
  }

  updateQuestion(id, n, patch) {
    const t = this.getTest(id);
    const q = t.questions.find((x) => x.n === n);
    if (!q) throw new Error('No question ' + n);
    for (const [k, v] of Object.entries(patch)) {
      if (k === 'analysis') q.analysis = { ...(q.analysis || {}), ...v };
      else if (['subject', 'chapter', 'topic', 'status'].includes(k)) q[k] = v;
    }
    this.saveTest(t);
    return q;
  }

  // ---- attempts: timed retakes, stored on the test. Attempt 1 is the original test itself.
  startAttempt(id, durationSec) {
    const sec = Math.round(Number(durationSec));
    if (!(sec > 0 && sec <= 12 * 3600)) throw new Error('Bad duration');
    const running = this.activeAttempt();
    if (running && !running.expired) throw new Error('Another attempt is still running');
    const t = this.getTest(id), now = Date.now();
    const a = { id: now.toString(36) + Math.random().toString(36).slice(2, 6), startedAt: new Date(now).toISOString(), endAt: new Date(now + sec * 1000).toISOString(), durationSec: sec, answers: {}, seen: {}, analysed: {}, endedAt: null };
    t.attempts = [...(t.attempts || []), a];
    this.saveTest(t);
    return a;
  }

  _attempt(id, aid) {
    const t = this.getTest(id), a = (t.attempts || []).find((x) => x.id === aid);
    if (!a) throw new Error('Attempt not found');
    return { t, a };
  }

  /** answer: 'B', 'A,C', '12.5' or null to clear; seen: marked with the right answer on screen. */
  answerAttempt(id, aid, n, answer, seen = false) {
    const { t, a } = this._attempt(id, aid);
    // A little grace, so an answer typed in the last moment is not lost.
    if (a.endedAt || Date.now() > Date.parse(a.endAt) + 3000) throw new Error('This attempt has ended');
    if (!t.questions.some((q) => q.n === n)) throw new Error('No question ' + n);
    if (answer) a.answers[n] = String(answer).slice(0, 40); else delete a.answers[n];
    if (answer && seen) a.seen[n] = true; else delete a.seen[n];
    this.saveTest(t);
    return a;
  }

  /** Question n was analysed during this attempt; first: it had never been analysed before. */
  markAnalysed(id, aid, n, first = false) {
    const { t, a } = this._attempt(id, aid);
    if (a.endedAt || a.analysed?.[n]) return a;
    a.analysed = { ...(a.analysed || {}), [n]: first ? 'first' : true };
    this.saveTest(t);
    return a;
  }

  finishAttempt(id, aid) {
    const { t, a } = this._attempt(id, aid);
    if (!a.endedAt) { a.endedAt = new Date(Math.min(Date.now(), Date.parse(a.endAt))).toISOString(); this.saveTest(t); }
    return a;
  }

  /** The unfinished attempt, if any. One whose time ran out while the app was closed is finished here. */
  activeAttempt() {
    for (const t of this.listTests()) {
      const a = (t.attempts || []).find((x) => !x.endedAt);
      if (!a) continue;
      const expired = Date.now() >= Date.parse(a.endAt);
      return { testId: t.id, attempt: expired ? this.finishAttempt(t.id, a.id) : a, expired };
    }
    return null;
  }

  /** Save a user-added image (pasted screenshot, photo of rough work…) for a question. */
  addAttachment(id, n, { data, mime, caption = '' }) {
    const ext = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' }[mime];
    if (!ext) throw new Error('Only PNG, JPG, GIF or WebP images can be added.');
    const buf = Buffer.from(data, 'base64');
    if (buf.length > 25 * 1024 * 1024) throw new Error('Image is too large (max 25 MB).');
    const t = this.getTest(id);
    const q = t.questions.find((x) => x.n === n);
    if (!q) throw new Error('No question ' + n);
    const attId = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const file = `u${n}-${attId}.${ext}`;
    fs.writeFileSync(path.join(this.imageDir(id), file), buf);
    q.analysis = q.analysis || {};
    q.analysis.attachments = [...(q.analysis.attachments || []), { id: attId, file, caption, addedAt: new Date().toISOString() }];
    this.saveTest(t);
    return q.analysis.attachments;
  }

  updateAttachment(id, n, attId, patch) {
    const t = this.getTest(id);
    const q = t.questions.find((x) => x.n === n);
    const att = q?.analysis?.attachments?.find((a) => a.id === attId);
    if (!att) throw new Error('Attachment not found');
    if (typeof patch.caption === 'string') att.caption = patch.caption;
    this.saveTest(t);
    return q.analysis.attachments;
  }

  removeAttachment(id, n, attId) {
    const t = this.getTest(id);
    const q = t.questions.find((x) => x.n === n);
    const list = q?.analysis?.attachments || [];
    const att = list.find((a) => a.id === attId);
    if (!att) return list;
    fs.rmSync(this.resolveImage(id, att.file), { force: true });
    q.analysis.attachments = list.filter((a) => a.id !== attId);
    this.saveTest(t);
    return q.analysis.attachments;
  }

  deleteTest(id) {
    fs.rmSync(path.join(this.testsDir, this.safeId(id) + '.json'), { force: true });
    fs.rmSync(path.join(this.imagesDir, id), { recursive: true, force: true });
  }

  imageDir(id) {
    const d = path.join(this.imagesDir, this.safeId(id));
    fs.mkdirSync(d, { recursive: true });
    return d;
  }

  resolveImage(id, file) {
    const d = path.join(this.imagesDir, this.safeId(id));
    const p = path.normalize(path.join(d, file));
    if (!p.startsWith(d + path.sep)) throw new Error('Bad path');
    return p;
  }

  /** Full backup: all tests, settings and images (base64) in one JSON file. */
  exportAll() {
    const tests = this.listTests().map((t) => {
      const images = {};
      const d = path.join(this.imagesDir, t.id);
      if (fs.existsSync(d)) for (const f of fs.readdirSync(d)) images[f] = fs.readFileSync(path.join(d, f)).toString('base64');
      return { test: t, images };
    });
    return { app: 'jee-test-analyzer', version: 1, exportedAt: new Date().toISOString(), settings: this.settings(), tests };
  }

  importAll(data, { overwrite = false } = {}) {
    if (!data || data.app !== 'jee-test-analyzer') throw new Error('This is not a JEE Test Analyzer backup file.');
    let added = 0, skipped = 0;
    const existing = new Set(this.listTests().map((t) => t.id));
    for (const { test, images } of data.tests || []) {
      this.safeId(test.id);
      if (existing.has(test.id) && !overwrite) { skipped++; continue; }
      const d = this.imageDir(test.id);
      for (const [f, b64] of Object.entries(images || {})) {
        if (!/^[\w.-]+$/.test(f)) continue;
        fs.writeFileSync(path.join(d, f), Buffer.from(b64, 'base64'));
      }
      this._write(path.join(this.testsDir, test.id + '.json'), test);
      added++;
    }
    if (data.settings) {
      const cur = this.settings();
      const merge = (a, b) => [...new Set([...(a || []), ...(b || [])])];
      this.saveSettings({ ...cur, tags: merge(cur.tags, data.settings.tags), mistakeTypes: merge(cur.mistakeTypes, data.settings.mistakeTypes), subjects: merge(cur.subjects, data.settings.subjects) });
    }
    return { added, skipped };
  }
}

module.exports = { Store, DEFAULT_SETTINGS };
