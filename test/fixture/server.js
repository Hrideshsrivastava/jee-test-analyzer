// A small fake "solutions page" that copies the structure of the real one
// (ids, classes, aria labels, one-question-at-a-time rendering, JSON API).
// Used by the automated test and for trying the app without a real account.
//   node test/fixture/server.js  ->  http://localhost:4567/solutions
const http = require('http');
const fs = require('fs');
const path = require('path');

const IMG = path.join(__dirname, 'img');
const index = JSON.parse(fs.readFileSync(path.join(IMG, 'index.json'), 'utf8'));
const STATUSES = ['Correct', 'Incorrect', 'Skipped', 'Correct', 'Skipped', 'Incorrect', 'Correct', 'Skipped', 'Skipped'];
const TYPES = ['Single Correct', 'Numeric', 'Single Correct', 'Numeric', 'Single Correct', 'Multiple Correct', 'Numeric', 'Single Correct', 'Numeric'];

// IDs look like the real site's (e.g. "natiib53w0iv3j8pm56b6fnz0"): questions refer to subjects
// and chapters only by ID; the names come from a separate request. Mathematics' name is
// deliberately missing everywhere, to test the "Subject N" placeholder.
const SUBJECT_IDS = { Physics: 'natiib53w0iv3j8pm56b6fnz0', Chemistry: 'k2p9xq7tz3vb8nm4lw6yhc1r', Mathematics: 'q8w3e5r7t9y1u2i4o6p0asdf' };
const chapterId = (n) => 'ngmud68fyutj31af6pvkb' + String(n).padStart(4, '0');

function apiData(origin) {
  return {
    success: true,
    data: index.map((q, i) => ({
      _id: 'a'.repeat(23) + i,
      questionNumber: q.n,
      subjectId: SUBJECT_IDS[q.subject],
      chapterId: chapterId(Math.ceil(q.n / 2)),
      questionImageIds: { en: { baseUrl: origin + '/img/', key: q.q + '.png' } },
      solutionDescription: [{ imageIds: { en: { baseUrl: origin + '/img/', key: q.s + '.png' } } }],
      topicId: { _id: 'tp' + 'x9'.repeat(10) + i, name: 'Topic ' + q.n },
    })),
  };
}
function metaData() {
  return {
    success: true,
    data: {
      title: 'Fixture AITS Mock Test 1', totalMarks: 36, duration: 180,
      subjects: [{ _id: SUBJECT_IDS.Physics, name: 'Physics' }, { _id: SUBJECT_IDS.Chemistry, name: 'Chemistry' }],
      chapters: Array.from({ length: 5 }, (_, k) => ({ _id: chapterId(k + 1), name: ['Physics', 'Physics', 'Chemistry', 'Mathematics', 'Mathematics'][k] + ' chapter ' + (k + 1) })),
    },
  };
}
const FLAGS = { data: [{ name: 'vp-enable-detail-test-analysis-api', enabled: true }, { name: 'vp-new-player', enabled: false }] };

const page = (origin) => `<!doctype html><html><head><meta charset="utf-8"><title>Solutions</title>
<style>.sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0)} img{max-width:100%} body{font-family:sans-serif}</style></head>
<body><div id="root">Loading…</div>
<script>
const STATUSES = ${JSON.stringify(STATUSES)};
const TYPES = ${JSON.stringify(TYPES)};
let QS = [], cur = 1;
function chip(q, i) {
  const st = STATUSES[i];
  return '<div id="solutionItem-' + q.questionNumber + '" class="flex items-center justify-center p-[6px] my-[1px]"><button type="button" class="solutionQuestionChipMobile-HmqDPp" aria-label="Question ' + q.questionNumber + ', ' + st + '"' + (q.questionNumber === cur ? ' aria-current="true"' : '') + '><span>' + q.questionNumber + '</span></button></div>';
}
function render() {
  const i = cur - 1, q = QS[i], st = STATUSES[i], numeric = TYPES[i] === 'Numeric';
  const qi = q.questionImageIds.en, si = q.solutionDescription[0].imageIds.en;
  const yours = st === 'Skipped' ? '~Skipped~' : (st === 'Correct' ? '13' : '7');
  const options = numeric
    ? '<div class="mx-5"><div><input id="solution-question-input-box" readonly type="text" disabled value="' + yours + '"><label><span>Your Answer</span></label></div></div>'
    : '<div class="mx-5"><div class="optionsList">' + ['A','B','C','D'].map((l, k) => '<div class="optionItem' + (st !== 'Skipped' && k === (st === 'Correct' ? 1 : 2) ? ' selectedOption' : '') + (k === 1 ? ' correctOption' : '') + '">(' + l + ') option ' + l + '</div>').join('') + '</div></div>';
  document.getElementById('root').innerHTML =
    '<div class="h-screen"><div role="group" aria-label="Filter questions by status" class="grid grid-cols-5">' +
    ['all','correct','incorrect','skipped','review'].map(k => {
      const n = k === 'all' ? QS.length : STATUSES.filter(s => s.toLowerCase() === k).length;
      return '<button type="button" id="solution-tab-item-' + k + '" aria-pressed="' + (k === 'all') + '" aria-label="' + k[0].toUpperCase() + k.slice(1) + ', ' + n + ' questions">' + k + '</button>';
    }).join('') + '</div>' +
    '<div class="solutionQuestionChipSectionMobile-cVJhyo"><div id="solutionQuestionChipSection">' + QS.map(chip).join('') + '</div></div>' +
    '<div class="h-[73vh] overflow-y-scroll" id="questionDescriptionSection"><div class="mx-6 mb-[40px] overflow-x-hidden">' +
      '<div><div class="flex w-full"><div class="flex items-center gap-x-[12px] w-full"><div class="pr-[12px]"><div class="flex"><div><span class="sr-only">Question </span>' + cur + '</div></div></div>' +
      '<div class="flex items-center gap-[12px] w-full">' +
        '<div class="w-auto min-w-fit h-10 bg-[#F8F8F8] rounded-3xl px-3"><span><span class="flex">Marks:&nbsp;&nbsp;<span>' + (st === 'Correct' ? '+4' : st === 'Incorrect' ? '-1' : '-') + '</span></span></span></div>' +
        '<div class="w-auto min-w-fit h-10 bg-[#F8F8F8] rounded-3xl pl-[14px] pr-3"><span><span class="flex"><span class="line-clamp-1">Type:</span>&nbsp;&nbsp;<span><span class="line-clamp-1">' + TYPES[i] + '</span></span></span></span></div>' +
        '<div class="_wrapper_1r6q8_1"><div class="_label_1r6q8_149"><div class="h-10 bg-[#F8F8F8] rounded-3xl px-3 max-w-[250px]"><span><span class="line-clamp-1">' + q.topicId.name + '</span></span></div></div></div>' +
      '</div></div><div class="flex"><div id="bookmark-icon"><button type="button" aria-label="Bookmark" aria-pressed="' + (cur === 2) + '">B</button></div></div></div></div>' +
      '<div class="pt-3 pb-5"><div><div class="mb-[18px]"><img alt="Question ' + cur + '" src="' + qi.baseUrl + qi.key + '"></div></div></div>' +
      '<div class="mt-[18px] mb-6"><div><table><tbody><tr><td><span id="solution-status-label">Status</span></td><td><span id="solution-status-result"><span>' + st + '</span></span></td></tr>' +
        '<tr><td class="flex"><span>Time</span></td><td>' + (st === 'Skipped' ? '-' : '1m 2' + cur + 's') + '</td></tr></tbody></table>' +
        '<div><span id="solution-question-correct-answer-label">Correct Answer:&nbsp;<span>' + (numeric ? '13 ~ 13' : 'B') + '</span></span></div></div></div>' +
      options +
      '<div class="sm:py-8 border-t"><div class="flex"><h3>Solution</h3><button><span>Video Solution</span></button></div>' +
        '<div id="solbody"><span>Loading solution…</span></div></div>' +
    '</div></div></div>';
  // Like the real site: the solution arrives later than the question and its image is lazy.
  const shown = cur;
  setTimeout(() => {
    const b = document.getElementById('solbody');
    if (b && shown === cur) b.innerHTML = '<img loading="lazy" alt="Solution for question ' + cur + '" src="' + si.baseUrl + si.key + '"><span></span>';
  }, 1200 + Math.random() * 800);
  document.querySelectorAll('[id^="solutionItem-"] button').forEach(b => b.onclick = () => {
    const n = +b.parentElement.id.split('-')[1];
    document.getElementById('questionDescriptionSection').innerHTML = '<div class="mx-6">Loading…</div>';
    setTimeout(() => { cur = n; render(); }, 150 + Math.random() * 300);
  });
}
fetch('/api/flags').then(() => fetch('/api/test-meta')).then(() => fetch('/api/test-solutions')).then(r => r.json()).then(j => {
  QS = j.data;
  cur = 1; setTimeout(render, 300);
});
</script></body></html>`;

function start(port = 4567) {
  const server = http.createServer((req, res) => {
    const origin = `http://${req.headers.host}`;
    const u = new URL(req.url, origin);
    if (u.pathname === '/solutions') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end(page(origin)); }
    if (u.pathname === '/api/flags') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(FLAGS)); }
    if (u.pathname === '/api/test-meta') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(metaData())); }
    if (u.pathname === '/api/test-solutions') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(apiData(origin))); }
    const m = u.pathname.match(/^\/img\/([\w-]+\.png)$/);
    if (m && fs.existsSync(path.join(IMG, m[1]))) { res.writeHead(200, { 'content-type': 'image/png' }); return fs.createReadStream(path.join(IMG, m[1])).pipe(res); }
    res.writeHead(404); res.end('not found');
  });
  return new Promise((r) => server.listen(port, '127.0.0.1', () => r(server)));
}

if (require.main === module) start(+process.env.PORT || 4567).then(() => console.log('Fixture: http://localhost:4567/solutions'));
module.exports = { start, STATUSES, index };
