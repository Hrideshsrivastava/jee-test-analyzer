// Works out subject / chapter / topic for each question from the JSON the test
// platform's own page downloaded while we imported it. We find the question's
// image file name inside that JSON, then look at the surrounding objects for
// subject-like fields. Anything we can't find stays empty and can be set by hand.

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const SUBJECT_WORDS = /^(physics|chemistry|math|maths|mathematics|biology|botany|zoology|english|reasoning|aptitude)$/i;
const ID_LIKE = /^[0-9a-f]{24}$|^[0-9a-f-]{36}$/i;

function imageKey(url) {
  const m = String(url).match(UUID);
  if (m) return m[0].toLowerCase();
  return String(url).split('?')[0].split('/').pop().toLowerCase();
}

function nameOf(v) {
  if (typeof v === 'string') return ID_LIKE.test(v) || !v.trim() ? null : v.trim();
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    for (const k of ['name', 'title', 'displayName', 'label']) if (typeof v[k] === 'string' && v[k].trim()) return v[k].trim();
  }
  return null;
}

const FIELDS = {
  subject: /^(subject|subjectid|subjectname|subject_name|subjectdetails)$/i,
  chapter: /^(chapter|chapterid|chaptername|chapter_name|chapterdetails)$/i,
  topic: /^(topic|topicid|topicname|topic_name|topicdetails|subtopic|subtopicid)$/i,
  section: /^(section|sectionid|sectionname|section_name)$/i,
};

function inspect(ancestors) {
  const out = {};
  // nearest ancestor first
  for (let i = ancestors.length - 1, depth = 0; i >= 0 && depth < 8; i--, depth++) {
    const obj = ancestors[i];
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) continue;
    for (const [k, v] of Object.entries(obj)) {
      for (const [field, re] of Object.entries(FIELDS)) {
        if (!out[field] && re.test(k)) { const n = nameOf(v); if (n) out[field] = n; }
      }
    }
    if (!out.subjectGuess) {
      const n = nameOf(obj);
      if (n && SUBJECT_WORDS.test(n)) out.subjectGuess = n;
    }
  }
  return out;
}

/**
 * @param {Array<any>} payloads  parsed JSON bodies captured during import
 * @param {Array<{number:number, imageKeys:string[]}>} questions
 * @returns {Map<number, {subject?:string, chapter?:string, topic?:string, section?:string}>}
 */
function findQuestionMeta(payloads, questions) {
  const want = new Map();
  for (const q of questions) for (const k of q.imageKeys) want.set(k, q.number);
  const result = new Map();
  if (!want.size) return result;

  function walk(node, ancestors, depth) {
    if (depth > 40 || result.size === new Set(want.values()).size) return;
    if (typeof node === 'string') {
      const m = node.match(UUID);
      const key = m ? m[0].toLowerCase() : null;
      if (key && want.has(key)) {
        const n = want.get(key);
        if (!result.has(n)) result.set(n, inspect(ancestors));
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
    result.set(n, { subject: subj || null, chapter: meta.chapter || null, topic: meta.topic || null, section: meta.section || null });
  }
  return result;
}

/** Look for a plausible test name in the captured JSON. */
function findTestName(payloads) {
  const re = /^(testname|test_name|papername|testtitle|title|name)$/i;
  for (const p of payloads) {
    const stack = [[p, 0]];
    while (stack.length) {
      const [node, d] = stack.pop();
      if (!node || typeof node !== 'object' || d > 4) continue;
      if (!Array.isArray(node)) {
        for (const [k, v] of Object.entries(node)) {
          if (/^(testname|test_name|papername|testtitle)$/i.test(k) && typeof v === 'string' && v.trim()) return v.trim();
          if (d <= 2 && re.test(k) && typeof v === 'string' && /test|paper|mock|jee|aits|neet/i.test(v)) return v.trim();
        }
      }
      for (const v of Array.isArray(node) ? node : Object.values(node)) stack.push([v, d + 1]);
    }
  }
  return null;
}

module.exports = { imageKey, findQuestionMeta, findTestName };
