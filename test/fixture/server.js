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
      // Q5's solution is written text (no image), like formula solutions on the real site.
      solutionDescription: q.n === 5 ? [{ text: { en: 'Using conservation of energy, mgh = ½mv², so v = 10 m/s.' } }] : [{ imageIds: { en: { baseUrl: origin + '/img/', key: q.s + '.png' } } }],
      topicId: { _id: 'tp' + 'x9'.repeat(10) + i, name: 'Topic ' + q.n },
      options: ['A', 'B', 'C', 'D'].map((l) => ({ _id: 'opt' + l + 'z7k2m9q4w8' + i })),
      // Q6's page doesn't mark the chosen options in a readable way; the data does.
      ...(q.n === 6 ? { markedSolutions: ['optAz7k2m9q4w8' + i, 'optCz7k2m9q4w8' + i] } : {}),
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
  const qi = q.questionImageIds.en, si = (q.solutionDescription[0].imageIds || {}).en;
  const yours = st === 'Skipped' ? '~Skipped~' : (st === 'Correct' ? '13' : '7');
  const options = numeric
    ? '<div class="mx-5"><div><input id="solution-question-input-box" readonly type="text" disabled value="' + yours + '"><label><span>Your Answer</span></label></div></div>'
    : '<div class="mx-5"><div class="optionsList">' + ['A','B','C','D'].map((l, k) => '<div class="optionItem' + (cur !== 6 && st !== 'Skipped' && k === (st === 'Correct' ? 1 : 2) ? ' selectedOption' : '') + (k === 1 ? ' correctOption' : '') + '">(' + l + ') option ' + l + '</div>').join('') + '</div></div>';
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
      // Q3: the solution is far below, in the scrolling panel, and only renders once scrolled into view.
      (cur === 3 ? '<div style="height:1400px">Long options area</div>' : '') +
      '<div class="sm:py-8 border-t"><div class="flex"><h3>Solution</h3>' + (cur === 7 ? '<button id="viewsol"><span>View Solution</span></button>' : '') + '<button><span>Video Solution</span></button></div>' +
        '<div id="solbody"><span>Loading solution…</span></div></div>' +
    '</div></div></div>';
  // Like the real site: the solution arrives later than the question and its image is lazy.
  const shown = cur;
  const solImg = () => '<img loading="lazy" alt="Solution for question ' + cur + '" src="' + si.baseUrl + si.key + '"><span></span>';
  const fill = (html) => { const b = document.getElementById('solbody'); if (b && shown === cur) b.innerHTML = html; };
  if (cur === 3) {
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { io.disconnect(); setTimeout(() => fill(solImg()), 600); } });
    io.observe(document.getElementById('solbody'));
  } else if (cur === 5) {
    // A written solution with formulas, no image.
    setTimeout(() => fill('<div style="font-size:18px;padding:8px;background:#fff"><p><span>Using conservation of energy, </span><span>mgh = ½mv²</span></p><p><span>so v = √(2gh) = √(2 × 10 × 5) = 10 m/s.</span></p></div>'), 1500);
  } else if (cur === 7) {
    document.getElementById('viewsol').onclick = () => setTimeout(() => fill(solImg()), 800);
  } else if (cur === 9) {
    // Never shown on the page (e.g. the panel needs something we can't do); only in the page data.
  } else {
    setTimeout(() => fill(solImg()), 1200 + Math.random() * 800);
  }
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

// A test whose questions, options and solutions are typed (HTML + MathJax formulas) instead of
// images. As on the real page: options are numbered, the chosen one is only named in
// screen-reader text, the solution block comes after the content root, and MathJax draws the
// formulas a moment after the text appears.
const TYPED = [
  { type: 'Single', status: 'Correct', mine: 2, right: '2', subject: 'Physics', q: 'The speed [[v]] of a made-up trolley is found from distance [[d]] and time [[t]]. The percentage error in speed is', opts: ['[[1%]]', '[[2%]]', '[[3%]]', '[[4%]]'], sol: '<p>(2) Errors add up for a quotient:</p><p>[[Δv/v = Δd/d + Δt/t]]</p>' },
  // Same opening as Q4. Its solution mixes text with a figure: both must be in the picture.
  { type: 'Single', status: 'Incorrect', mine: 3, right: '1', subject: 'Chemistry', q: 'Consider the following statements about an invented gas kept in a closed container: it is ideal. Pick the right one.', opts: ['one', 'two', 'three', 'four'], sol: '<p>(1) See the figure.</p><p><img src="/img/FIGURE"></p><p>So [[PV = nRT]].</p>' },
  // Taller than the window.
  { type: 'Numerical', status: 'Skipped', right: '13 ~ 13', subject: 'Mathematics', q: 'Find the value of [[x]] in this placeholder equation with a long answer.', sol: Array.from({ length: 60 }, (_, i) => '<p>Step ' + (i + 1) + ': [[x = ' + i + ']]</p>').join('') },
  { type: 'Multiple', status: 'Skipped, Under review', right: '1, 3', subject: 'Chemistry', q: 'Consider the following statements about an invented gas kept in a closed container: it is real. Pick all that apply.', opts: ['one', 'two', 'three', 'four'], sol: '<p>(1, 3) By definition.</p>' },
].map((q, i) => ({ ...q, n: i + 1, sol: q.sol.replace('FIGURE', index[1].s + '.png') }));
const typedData = () => ({ data: { testName: 'Typed Mock Test', questions: TYPED.map((q, i) => ({
  _id: 'b'.repeat(23) + i, subject: { name: q.subject }, chapter: { name: q.subject + ' typed chapter' },
  question: { en: '<p>' + q.q.replace(/\[\[(.*?)\]\]/g, '<math><mi>$1</mi></math>&nbsp;') + '</p>' }, solution: { en: q.sol },
})) } });
const typedPage = () => `<!doctype html><html><head><meta charset="utf-8"><title>Solutions</title>
<style>html,body{height:100%;margin:0;overflow:hidden} .sr-only,.MJX_Assistive_MathML{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0)} #questionDescriptionSection{height:73vh;overflow-y:scroll} .mjx-chtml{font-size:117%;font-style:italic}</style></head>
<body><div id="root">Loading…</div><script>
const QS = ${JSON.stringify(TYPED).replace(/</g, '\\u003c')}; let cur = 1;
const math = (h) => h.replace(/\\[\\[(.*?)\\]\\]/g, '<script type="math/mml">$1<\\/script>');
const html = (h) => '<span><span style="display:block"><div class="htmlContent-AM4a6a">' + math(h) + '</div></span></span>';
function typeset() {
  document.querySelectorAll('script[type^="math/"]').forEach((s) => {
    if (s.previousElementSibling && /MathJax/.test(s.previousElementSibling.className)) return;
    s.insertAdjacentHTML('beforebegin', '<span class="MathJax_Preview"></span><span class="mjx-chtml MathJax_CHTML"><span class="mjx-math" aria-hidden="true">' + s.textContent + '</span><span class="MJX_Assistive_MathML"><math><mi>' + s.textContent + '</mi></math></span></span>');
  });
}
function render() {
  const q = QS[cur - 1], st = q.status.split(',')[0];
  const chip = (t) => '<div class="h-10 rounded-3xl px-3"><span><span class="flex">' + t + '</span></span></div>';
  const opts = q.opts ? q.opts.map((o, k) => '<div id="solution-question-option-' + k + '" class="flex border text-lg"><div class="flex"><div><span><span class="sr-only">Option </span>' + (k + 1) + (q.mine === k + 1 ? '<span class="sr-only">, Your answer, ' + st.toLowerCase() + ':</span>' : q.right.includes(k + 1) ? '<span class="sr-only">, Correct answer:</span>' : '') + '</span></div><div class="border-l' + (q.right.includes(k + 1) ? ' bg-[#DFF1E4]" style="background:#0f0' : '') + '">' + html('<p>' + o + '</p>') + '</div></div><div aria-hidden="true"></div></div>').join('')
    : '<input id="solution-question-input-box" readonly disabled value="~Skipped~">';
  document.getElementById('root').innerHTML = '<div><button id="solution-tab-item-all" aria-pressed="true" aria-label="All, 4 questions">All</button></div>' +
    QS.map((x) => '<div id="solutionItem-' + x.n + '"><button aria-label="Question ' + x.n + ', ' + x.status + '">' + x.n + '</button></div>').join('') +
    '<div id="questionDescriptionSection"><div class="mx-6"><div><div><div><span class="sr-only">Question </span>' + cur + '</div></div><div class="flex">' + chip('Marks:&nbsp;<span>' + (st === 'Correct' ? '+4' : st === 'Incorrect' ? '-1' : '-') + '</span>') + chip('Type:&nbsp;<span>' + q.type + '</span>') + chip('Typed topic ' + cur) + '</div></div>' +
    '<div class="pt-3 pb-5"><div>' + html('<p>' + q.q + '</p><p>&nbsp;</p>') + '</div></div>' +
    '<div><table><tbody><tr><td>Status</td><td><span id="solution-status-result">' + st + '</span></td></tr><tr><td>Time</td><td>4m 4s</td></tr></tbody></table><span id="solution-question-correct-answer-label">Correct Answer:&nbsp;<span>' + q.right + '</span></span></div>' +
    '<div class="mx-5">' + opts + '</div></div>' +
    '<div class="border-t"><div class="flex"><h3>Solution</h3><button><span>Video Solution</span></button></div><div>' + html(q.sol) + '</div></div></div>';
  setTimeout(typeset, 500);
  document.querySelectorAll('[id^="solutionItem-"] button').forEach((b) => b.onclick = () => { cur = +b.textContent; setTimeout(render, 200); });
}
fetch('/api/typed').then((r) => r.json()).then(() => setTimeout(render, 200));
</script></body></html>`;

function start(port = 4567) {
  const server = http.createServer((req, res) => {
    const origin = `http://${req.headers.host}`;
    const u = new URL(req.url, origin);
    if (u.pathname === '/solutions') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end(page(origin)); }
    if (u.pathname === '/typed') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end(typedPage()); }
    if (u.pathname === '/api/typed') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(typedData())); }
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
