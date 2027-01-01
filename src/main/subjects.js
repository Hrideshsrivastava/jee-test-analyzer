// Works out subject / chapter / topic for each question from the JSON the test
// platform's own page downloaded while we imported it. We find the question's
// image file name inside that JSON, then look at the surrounding objects for
// subject-like fields. Platforms often store only an ID there (e.g.
// subjectId: "natiib53w0iv3j8pm56b6fnz0") and keep the readable name somewhere
// else in the data, so we first build an ID -> name dictionary from everything
// captured and resolve IDs through it. Unresolvable IDs are never shown as names.

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const SUBJECT_WORDS = /^(physics|chemistry|math|maths|mathematics|biology|botany|zoology|english|reasoning|aptitude|general aptitude|computer science|engineering mathematics)$/i;
const NAME_KEYS = ['name', 'title', 'displayName', 'label', 'subjectName', 'chapterName', 'topicName', 'sectionName', 'text'];
const ID_KEYS = ['_id', 'id', 'subjectId', 'chapterId', 'topicId', 'sectionId', 'key', 'slug', 'typeId'];

/** True for database/random IDs: hex ObjectIds, UUIDs, or long mixed letter+digit tokens with no spaces. */
function isIdLike(v) {
  if (typeof v !== 'string') return false;
  const s = v.trim();
  if (!s) return true;
  if (/^[0-9a-f]{24}$/i.test(s) || /^[0-9a-f-]{32,36}$/i.test(s)) return true;
  if (/\s/.test(s)) return false;
  return s.length >= 12 && /\d/.test(s) && /[a-z]/i.test(s) && /^[a-z0-9_-]+$/i.test(s);
}

/** Slugs / config keys like "vp-enable-detail-test-analysis-api" — not human names. */
function isSlug(v) {
  return typeof v === 'string' && !/\s/.test(v) && /^[a-z0-9]+([-_.][a-z0-9]+)+$/.test(v);
}

const goodName = (v) => typeof v === 'string' && v.trim() && !isIdLike(v) && !isSlug(v) && v.length < 200;

function imageKey(url) {
  const m = String(url).match(UUID);
  if (m) return m[0].toLowerCase();
  return String(url).split('?')[0].split('/').pop().toLowerCase();
}

/**
 * Letters and digits of a question's wording, without formulas or HTML, so the same question can be
 * recognised on the page and in the page's data (typed questions have no image to match by).
 */
function textKey(s) {
  return String(s || '').slice(0, 20000)
    .replace(/<(math|script|style)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/\\\([\s\S]*?\\\)|\\\[[\s\S]*?\\\]|\$\$[\s\S]*?\$\$|\$[^$]*\$/g, ' ')
    .replace(/<[^>]*>/g, ' ').replace(/&#?\w+;/g, ' ')
    .toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '').slice(0, 600);
}

/** Looks up a question by its wording: the exact text, or a long opening only one question has. */
class TextIndex {
  constructor() { this.exact = new Map(); this.start = new Map(); }
  add(key, value) {
    if (key.length < 12) return;
    if (!this.exact.has(key)) this.exact.set(key, value);
    if (key.length >= 60) { const p = key.slice(0, 60); this.start.set(p, this.start.has(p) && this.start.get(p) !== value ? null : value); }
  }
  get(key) {
    if (!key || key.length < 12) return undefined;
    return this.exact.get(key) ?? (key.length >= 60 ? this.start.get(key.slice(0, 60)) ?? undefined : undefined);
  }
}

/** Build { id -> readable name } from every object that has both an id and a name. */
function buildDictionary(payloads) {
  const dict = new Map();
  const seen = new Set();
  const visit = (node, depth) => {
    if (!node || typeof node !== 'object' || depth > 60 || seen.has(node)) return;
    seen.add(node);
    if (!Array.isArray(node)) {
      const name = NAME_KEYS.map((k) => node[k]).find(goodName);
      if (name) for (const k of ID_KEYS) if (typeof node[k] === 'string' && isIdLike(node[k]) && !dict.has(node[k])) dict.set(node[k], name.trim());
      // { "<id>": "Physics" } or { "<id>": { name: "Physics" } } style maps
      for (const [k, v] of Object.entries(node)) {
        if (isIdLike(k) && !dict.has(k)) {
          const n = goodName(v) ? v : (v && typeof v === 'object' && !Array.isArray(v) ? NAME_KEYS.map((x) => v[x]).find(goodName) : null);
          if (n) dict.set(k, n.trim());
        }
      }
    }
    for (const v of Array.isArray(node) ? node : Object.values(node)) visit(v, depth + 1);
  };
  for (const p of payloads) visit(p, 0);
  return dict;
}

function nameOf(v, dict) {
  if (typeof v === 'string') return goodName(v) ? v.trim() : (dict.get(v.trim()) || null);
  if (Array.isArray(v)) { for (const x of v) { const n = nameOf(x, dict); if (n) return n; } return null; }
  if (v && typeof v === 'object') {
    const n = NAME_KEYS.map((k) => v[k]).find(goodName);
    if (n) return n.trim();
    for (const k of ID_KEYS) if (typeof v[k] === 'string' && dict.has(v[k])) return dict.get(v[k]);
  }
  return null;
}

const FIELDS = {
  subject: /^(subject|subjects|subjectid|subjectids|subjectname|subject_name|subjectdetails|subject_id)$/i,
  chapter: /^(chapter|chapters|chapterid|chapterids|chaptername|chapter_name|chapterdetails|chapter_id)$/i,
  topic: /^(topic|topics|topicid|topicids|topicname|topic_name|topicdetails|subtopic|subtopicid|topic_id)$/i,
  section: /^(section|sectionid|sectionname|section_name|section_id)$/i,
};

function inspect(ancestors, dict) {
  const out = {};
  for (let i = ancestors.length - 1, depth = 0; i >= 0 && depth < 8; i--, depth++) {
    const obj = ancestors[i];
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) continue;
    for (const [k, v] of Object.entries(obj)) {
      for (const [field, re] of Object.entries(FIELDS)) {
        if (!out[field] && re.test(k)) {
          const n = nameOf(v, dict);
          if (n) out[field] = n;
          else if (field === 'subject' && !out.subjectId) {
            const raw = typeof v === 'string' ? v : (v && typeof v === 'object' && !Array.isArray(v) ? ID_KEYS.map((x) => v[x]).find((x) => typeof x === 'string') : null);
            if (raw && isIdLike(raw)) out.subjectId = raw.trim();
          }
        }
      }
    }
    if (!out.subjectGuess) {
      const n = nameOf(obj, dict);
      if (n && SUBJECT_WORDS.test(n)) out.subjectGuess = n;
    }
  }
  return out;
}

/**
 * @param {Array<any>} payloads  parsed JSON bodies captured during import
 * @param {Array<{number:number, imageKeys:string[], textKey?:string}>} questions
 * @returns {Map<number, {subject?:string, chapter?:string, topic?:string, section?:string}>}
 */
function findQuestionMeta(payloads, questions) {
  const want = new Map();
  for (const q of questions) for (const k of q.imageKeys) want.set(k, q.number);
  const byText = new TextIndex();
  for (const q of questions) if (q.textKey) byText.add(q.textKey, q.number);
  const result = new Map();
  const target = new Set([...want.values(), ...byText.exact.values()]).size;
  if (!target) return result;
  const dict = buildDictionary(payloads);

  function walk(node, ancestors, depth) {
    if (depth > 60 || result.size === target) return;
    if (typeof node === 'string') {
      const m = node.match(UUID);
      const key = m ? m[0].toLowerCase() : null;
      if (key && want.has(key)) {
        const n = want.get(key);
        if (!result.has(n)) result.set(n, inspect(ancestors, dict));
      } else if (byText.exact.size && node.length >= 12) {
        const n = byText.get(textKey(node));
        if (n !== undefined && !result.has(n)) result.set(n, inspect(ancestors, dict));
      }
      return;
    }
    if (!node || typeof node !== 'object') return;
    ancestors.push(node);
    if (Array.isArray(node)) for (const v of node) walk(v, ancestors, depth + 1);
    else for (const v of Object.values(node)) walk(v, ancestors, depth + 1);
    ancestors.pop();
  }

  for (const p of payloads) walk(p, [], 0);

  for (const [n, meta] of result) {
    const subj = meta.subject || meta.subjectGuess || (meta.section && SUBJECT_WORDS.test(meta.section) ? meta.section : null);
    result.set(n, { subject: subj || null, subjectId: subj ? null : (meta.subjectId || null), chapter: meta.chapter || null, topic: meta.topic || null, section: meta.section || null });
  }
  return result;
}

/** Look for a plausible test name in the captured JSON. */
function findTestName(payloads) {
  const strong = /^(testname|test_name|papername|testtitle|test_title|quizname|examname)$/i;
  const weak = /^(title|name|displayname)$/i;
  const testish = /(question|section|duration|totalmarks|maxmarks|marks|attempt|result|score)/i;
  let fallback = null;
  for (const p of payloads) {
    const stack = [[p, 0]];
    while (stack.length) {
      const [node, d] = stack.pop();
      if (!node || typeof node !== 'object' || d > 6) continue;
      if (!Array.isArray(node)) {
        const keys = Object.keys(node);
        for (const [k, v] of Object.entries(node)) {
          if (strong.test(k) && goodName(v)) return v.trim();
          if (!fallback && weak.test(k) && goodName(v) && keys.some((x) => testish.test(x))) fallback = v.trim();
          if (k === 'test' && v && typeof v === 'object') { const n = nameOf(v, new Map()); if (n && !fallback) fallback = n; }
        }
      }
      for (const v of Array.isArray(node) ? node : Object.values(node)) stack.push([v, d + 1]);
    }
  }
  return fallback;
}

/**
 * Fill subject / chapter / topic (and a better test name) on a test from captured page data.
 * Only replaces values that are empty or look like raw IDs, so your own edits are kept.
 * Subjects that exist only as unresolvable IDs become "Subject 1", "Subject 2"… (renamable).
 */
function applyMeta(test, payloads) {
  const qs = test.questions;
  const meta = findQuestionMeta(payloads, qs.map((q) => ({ number: q.n, imageKeys: (q.sources?.question || []).map(imageKey), textKey: q.sources?.questionKey })));
  const bad = (v) => !v || isIdLike(v) || isSlug(v);
  const placeholder = new Map();
  let subjects = 0, chapters = 0;
  for (const q of qs) {
    const m = meta.get(q.n) || {};
    if (bad(q.subject)) {
      let subj = m.subject;
      if (!subj && m.subjectId) {
        if (!placeholder.has(m.subjectId)) placeholder.set(m.subjectId, `Subject ${placeholder.size + 1}`);
        subj = placeholder.get(m.subjectId);
      }
      q.subject = subj || null;
    }
    if (bad(q.chapter)) q.chapter = m.chapter || null;
    if (bad(q.topic)) q.topic = m.topic || null;
    if (q.subject) subjects++;
    if (q.chapter) chapters++;
  }
  if (bad(test.name) || /^Test \d/.test(test.name || '')) {
    const n = findTestName(payloads);
    if (n) test.name = n;
    else if (bad(test.name)) test.name = `Test ${new Date(test.importedAt || Date.now()).toLocaleDateString()}`;
  }
  return { subjects, chapters, placeholders: placeholder.size, total: qs.length };
}

module.exports = { imageKey, textKey, TextIndex, findQuestionMeta, findTestName, applyMeta, isIdLike, isSlug, buildDictionary };
