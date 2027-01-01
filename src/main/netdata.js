// Reads solution images (and the student's marked answer, when present) for each question
// straight from the JSON the test page downloaded, matched to the question by its image file.
// This works even when the page never renders the solution on screen (lazy panels, a window
// in the background, a "View solution" toggle), which is why the on-screen read can miss it.
const { imageKey, textKey, TextIndex } = require('./subjects');

const IMG_URL = /^https?:\/\/[^\s"']+\.(png|jpe?g|gif|webp|svg)(\?[^\s"']*)?$/i;
const SOL_KEY = /solution|explanation/i;
const MARKED_KEY = /^(user|your|student|my|marked|selected|attempted|submitted)_?(answer|answers|option|options|response|responses|solution|solutions|value)(_?ids?)?$|^(markedsolutions?|useranswer|selectedoptions?|markedoptions?|answergiven|givenanswer)$/i;

/** Image URLs inside a JSON subtree: plain URL strings, or { baseUrl, key } pairs. Prefers English. */
function imagesIn(node, out = [], depth = 0) {
  if (depth > 12 || node == null) return out;
  if (typeof node === 'string') { if (IMG_URL.test(node.trim())) out.push(node.trim()); return out; }
  if (typeof node !== 'object') return out;
  if (Array.isArray(node)) { for (const v of node) imagesIn(v, out, depth + 1); return out; }
  if (typeof node.baseUrl === 'string' && typeof node.key === 'string') {
    out.push(node.baseUrl.replace(/\/?$/, '/') + node.key.replace(/^\//, ''));
    return out;
  }
  const keys = Object.keys(node);
  // Language maps like { en: {...}, hi: {...} }: take English (or the first) only.
  if (keys.length && keys.every((k) => /^[a-z]{2}(-[a-z]{2})?$/i.test(k))) {
    const pick = node.en || node.En || node.EN || node[keys[0]];
    return imagesIn(pick, out, depth + 1);
  }
  for (const v of Object.values(node)) imagesIn(v, out, depth + 1);
  return out;
}

/** Texts of a record (not its options, answers or solution), as comparable keys. */
function textsIn(node, out = [], depth = 0) {
  if (depth > 6 || node == null || out.length > 40) return out;
  if (typeof node === 'string') { const k = node.length >= 12 && !/^https?:/i.test(node) ? textKey(node) : ''; if (k.length >= 12) out.push(k); return out; }
  if (typeof node !== 'object') return out;
  for (const [k, v] of Object.entries(node)) if (!SOL_KEY.test(k) && !/option|answer/i.test(k)) textsIn(v, out, depth + 1);
  return out;
}

class NetIndex {
  constructor(payloads) {
    this.payloads = payloads;
    this.done = 0;
    this.byKey = new Map(); // question image key -> { solutions: [url], marked: any, record }
    this.byText = new TextIndex(); // the same for typed questions, by their wording
  }

  /** Index any payloads captured since the last call (cheap to call often). */
  update() {
    while (this.done < this.payloads.length) this._visit(this.payloads[this.done++], 0, new Set());
  }

  // Post-order walk: the deepest object holding both a question image and a solution claims it.
  _visit(node, depth, seen) {
    if (!node || typeof node !== 'object' || depth > 40 || seen.has(node)) return;
    seen.add(node);
    for (const v of Array.isArray(node) ? node : Object.values(node)) this._visit(v, depth + 1, seen);
    if (Array.isArray(node)) return;
    const solKeys = Object.keys(node).filter((k) => SOL_KEY.test(k));
    if (!solKeys.length) return;
    const solutions = [...new Set(solKeys.flatMap((k) => imagesIn(node[k])))];
    const qImgs = [];
    for (const [k, v] of Object.entries(node)) if (!SOL_KEY.test(k) && !/option|answer/i.test(k)) imagesIn(v, qImgs);
    const qKeys = [...new Set(qImgs.map(imageKey))];
    if (qKeys.length > 4) return; // a list of many questions, not one question
    const texts = textsIn(node);
    if (texts.length > 40) return;
    if (!qKeys.length && !texts.length) return;
    const markedKey = Object.keys(node).find((k) => MARKED_KEY.test(k));
    const entry = { solutions: solutions.filter((u) => !qKeys.includes(imageKey(u))).slice(0, 8), marked: markedKey ? node[markedKey] : undefined, record: node };
    for (const k of qKeys) if (!this.byKey.has(k)) this.byKey.set(k, entry);
    for (const k of texts) this.byText.add(k, entry);
  }

  /** @param {string[]} questionSrcs the question's image URLs  @param {string} [key] textKey of a typed question */
  find(questionSrcs, key) {
    this.update();
    for (const src of questionSrcs || []) { const e = this.byKey.get(imageKey(src)); if (e) return e; }
    return (key && this.byText.get(key)) || null;
  }
}

/**
 * Turn a marked answer from page data into what the student sees: option letters ("B", "A, C")
 * or the typed number. Option IDs are mapped to letters through the record's options list.
 */
function markedToText(marked, record, numeric = false) {
  if (marked == null || marked === '' || (Array.isArray(marked) && !marked.length)) return null;
  const list = Array.isArray(marked) ? marked : [marked];
  const optArr = record && Object.entries(record).find(([k, v]) => /option/i.test(k) && Array.isArray(v) && v.length >= 2 && v.length <= 10)?.[1];
  const idOf = (o) => (o && typeof o === 'object' ? o._id || o.id || o.optionId || o.key : null);
  const out = list.map((m) => {
    const val = m && typeof m === 'object' ? (idOf(m) ?? m.value ?? m.answer) : m;
    if (val == null) return null;
    if (optArr) { const i = optArr.findIndex((o) => idOf(o) === val || o === val); if (i >= 0) return String.fromCharCode(65 + i); }
    const s = String(val).trim();
    if (/^[A-Ja-j]$/.test(s)) return s.toUpperCase();
    if (numeric && /^-?\d+(\.\d+)?$/.test(s) && s.length < 12) return s;
    return null; // an unmapped ID: better nothing than a raw ID
  }).filter(Boolean);
  return out.length ? out.join(', ') : null;
}

module.exports = { NetIndex, imagesIn, markedToText };
