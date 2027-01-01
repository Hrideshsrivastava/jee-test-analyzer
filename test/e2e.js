// End-to-end check, run inside Electron:  npm test
// Starts the fixture site, imports it with the real importer, checks the saved
// data, then screenshots the main screens into test/output/.
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { app } = require('electron');
const fixture = require('./fixture/server');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// A test with typed questions, options and solutions (HTML + formulas, no images).
async function typedChecks({ importer, store, win, out }) {
  const { nativeImage } = require('electron');
  const js = (c) => win.webContents.executeJavaScript(c);
  const t0 = Date.now();
  const r = await importer.run('http://127.0.0.1:4567/typed');
  const t = store.getTest(r.id), q = t.questions;
  const pic = (f) => nativeImage.createFromPath(store.resolveImage(t.id, f));
  assert.strictEqual(t.name, 'Typed Mock Test');
  assert.deepStrictEqual(q.map((x) => x.status), ['correct', 'incorrect', 'skipped', 'skipped'], 'typed: status');
  assert.deepStrictEqual(q.map((x) => x.yourAnswer), ['2', '3', null, null], 'typed: marked option');
  assert.deepStrictEqual(q.map((x) => x.correctAnswer), ['2', '1', '13', '1, 3'], 'typed: correct answer');
  assert.deepStrictEqual(q[1].options.map((o) => [o.label, o.text, o.selected, o.correct]), [['1', 'one', false, true], ['2', 'two', false, false], ['3', 'three', true, false], ['4', 'four', false, false]]);
  assert.deepStrictEqual(q.map((x) => x.subject), ['Physics', 'Chemistry', 'Mathematics', 'Chemistry'], 'typed: subjects matched by the question text');
  assert.ok(q.every((x) => x.chapter === x.subject + ' typed chapter'), 'typed: chapters');
  assert.ok(/speed v of a made-up trolley is found from distance d and/.test(q[0].questionText), 'typed: each formula read once');
  for (const x of q) {
    assert.ok(x.images.questionShot && !pic(x.images.questionShot).isEmpty(), `typed: question picture q${x.n}`);
    assert.strictEqual(x.images.solutionShots.length, 1, `typed: solution picture q${x.n}`);
  }
  assert.ok(/^\(2\) Errors add up.*Δv\/v = Δd\/d/.test(q[0].solutionText), 'typed: own solution with its formulas');
  const [s1, s2, s3] = q.map((x) => pic(x.images.solutionShots[0]).getSize());
  assert.ok(s2.height > s1.height + 100, 'typed: figure inside the solution is in the picture');
  assert.ok(s3.height > 3000, 'typed: the whole of a long solution is saved');
  // The page paints the right option green; the saved question must not give it away.
  const bmp = pic(q[0].images.questionShot).toBitmap();
  let green = 0; for (let i = 0; i < bmp.length; i += 4) if (bmp[i + 1] > 200 && bmp[i] < 80 && bmp[i + 2] < 80) green++;
  assert.strictEqual(green, 0, 'typed: right option not highlighted in the question picture');
  await js(`location.hash = '#/test/${t.id}/q/1'`); await sleep(900);
  assert.strictEqual(await js(`document.querySelectorAll('#sol .sol-body img').length`), 1, 'typed: solution shown');
  fs.writeFileSync(path.join(out, 'question-typed.png'), (await win.webContents.capturePage()).toPNG());
  assert.deepStrictEqual(await js(`(() => { const q = ${JSON.stringify({ type: q[1].type, correctAnswer: q[1].correctAnswer, options: q[1].options })}; const d = document.createElement('div'); d.innerHTML = markRowHtml(q, ''); return [[...d.querySelectorAll('.markopt')].map((b) => b.textContent).join(''), gradeAnswer(q, 'A'), gradeAnswer(q, 'C'), shownAnswer(q, 'C')]; })()`), ['1234', 'correct', 'incorrect', '3'], 'typed: attempts use the option numbers');
  // In an attempt, the number keys mark numbered options.
  await win.webContents.executeJavaScript(`document.querySelector('.qnav a.ghost').click()`); await sleep(700);
  await js(`document.querySelector('[data-new-attempt]').click()`); await sleep(300);
  await js(`document.getElementById('at-go').click()`); await sleep(1200);
  await js(`document.body.dispatchEvent(new KeyboardEvent('keydown', { key: '2', bubbles: true }))`); await sleep(500);
  assert.strictEqual(store.getTest(t.id).attempts[0].answers[1], 'B', 'typed: key 2 marks option 2');
  assert.strictEqual(await js(`document.querySelector('.markopt.on').textContent`), '2');
  fs.writeFileSync(path.join(out, 'attempt-typed.png'), (await win.webContents.capturePage()).toPNG());
  console.log(`✓ typed questions, options and solutions imported (${Math.round((Date.now() - t0) / 1000)}s)`);
}

module.exports = async function e2e({ importer, store, getWin }) {
  const out = path.join(__dirname, 'output');
  fs.mkdirSync(out, { recursive: true });
  let code = 0;
  const server = await fixture.start(4567);
  try {
    const progress = [];
    importer.send = (ch, p) => { progress.push(p.msg); console.log('  [import]', p.msg); };
    const r = await importer.run('http://127.0.0.1:4567/solutions');
    const t = store.getTest(r.id);

    assert.strictEqual(t.questions.length, fixture.index.length, 'question count');
    assert.strictEqual(t.name, 'Fixture AITS Mock Test 1', 'test name from page data');
    fixture.index.forEach((src, i) => {
      const q = t.questions[i];
      assert.strictEqual(q.n, src.n);
      assert.strictEqual(q.status, fixture.STATUSES[i].toLowerCase(), `status q${q.n}`);
      assert.strictEqual(q.subject, src.subject === 'Mathematics' ? 'Subject 1' : src.subject, `subject q${q.n}`);
      assert.strictEqual(q.topic, 'Topic ' + src.n, `topic q${q.n}`);
      { const k = Math.ceil(src.n / 2); assert.strictEqual(q.chapter, ['Physics', 'Physics', 'Chemistry', 'Mathematics', 'Mathematics'][k - 1] + ' chapter ' + k, `chapter q${q.n}`); }
      assert.strictEqual(q.images.question.length, 1, `question image q${q.n}`);
      if (src.n === 5) {
        // Written (text/formula) solution: saved as a screenshot.
        assert.strictEqual(q.images.solution.length, 0, 'text solution has no image q5');
        assert.ok(q.images.solutionShots.length >= 1, 'text solution saved as screenshot q5');
        for (const f of q.images.solutionShots) assert.ok(fs.statSync(store.resolveImage(t.id, f)).size > 500, 'solution screenshot saved');
      } else {
        // Q3: lazy, far down the panel; Q7: behind "View Solution"; Q9: only in the page data.
        assert.strictEqual(q.images.solution.length, 1, `solution image q${q.n}`);
        assert.ok(q.sources.solution[0].includes(src.s), `right solution image q${q.n}`);
        assert.ok(fs.statSync(store.resolveImage(t.id, q.images.solution[0])).size > 500, `solution file saved q${q.n}`);
      }
      assert.ok(q.sources.question[0].includes(src.q), `right question image q${q.n}`);
      for (const f of q.images.question) assert.ok(fs.statSync(store.resolveImage(t.id, f)).size > 500, 'image file saved');
      assert.ok(!q.images.answerShot, `no options screenshot q${q.n}`);
    });
    const q2 = t.questions[1];
    assert.strictEqual(q2.type, 'Numeric'); assert.strictEqual(q2.correctAnswer, '13'); assert.strictEqual(q2.yourAnswer, '7');
    assert.strictEqual(q2.marks, -1); assert.strictEqual(q2.timeSec, 82); assert.strictEqual(q2.bookmarked, true);
    assert.strictEqual(t.questions[0].marks, 4); assert.strictEqual(t.questions[0].yourAnswer, 'B');
    assert.strictEqual(t.questions[2].yourAnswer, null);
    assert.strictEqual(t.questions[5].yourAnswer, 'A, C', 'marked options read from page data when the page does not show them');
    assert.ok(!progress.some((m) => /no solution found/i.test(m || '')), 'every question got its solution');
    assert.ok(t.questions.every((q) => !/^[a-z0-9]{16,}$/i.test(q.subject || '') && !/^[a-z0-9]{16,}$/i.test(q.chapter || '')), 'no raw IDs shown as names');
    console.log('✓ import checks passed (IDs resolved to names, unnamed subject → "Subject 1")');

    // An older import that stored raw IDs gets fixed by "Re-detect subjects".
    const broken = store.getTest(t.id);
    broken.name = 'vp-enable-detail-test-analysis-api';
    broken.questions.forEach((q) => { q.subject = 'natiib53w0iv3j8pm56b6fnz0'; q.chapter = 'ngmud68fyutj31af6pvkbq11n'; });
    broken.questions[0].subject = 'Physics (my edit)';
    store.saveTest(broken);
    const { redetect } = require('../src/main/importer');
    const rr = redetect(store, t.id);
    const fixed = store.getTest(t.id);
    assert.strictEqual(fixed.name, 'Fixture AITS Mock Test 1', 'test name repaired');
    assert.strictEqual(fixed.questions[0].subject, 'Physics (my edit)', 'user edits kept');
    assert.strictEqual(fixed.questions[3].subject, 'Chemistry'); assert.strictEqual(fixed.questions[8].subject, 'Subject 1');
    assert.ok(fixed.questions.every((q) => q.chapter && /chapter/.test(q.chapter)), 'chapters repaired');
    fixed.questions[0].subject = 'Physics'; store.saveTest(fixed);
    console.log(`✓ re-detect checks passed (${rr.subjects}/${rr.total} subjects, ${rr.chapters} chapters)`);

    // Add some analysis so the screenshots show real content.
    store.updateQuestion(t.id, 2, { analysis: { mistakes: ['Calculation error', 'Time pressure'], tags: ['Revise'], notes: 'Sign error while integrating.', confidence: '50-50', difficulty: 'Hard', revisit: true, done: true } });
    store.updateQuestion(t.id, 6, { analysis: { mistakes: ['Concept gap'], notes: 'Did not know about inductive effect order.' } });
    store.updateQuestion(t.id, 3, { analysis: { mistakes: ['Time pressure'] } });

    const win = getWin();
    const shoot = async (hash, name) => {
      await win.webContents.executeJavaScript(`location.hash = ${JSON.stringify(hash)}`);
      await sleep(900);
      const err = await win.webContents.executeJavaScript(`document.querySelector('.empty h2')?.textContent || ''`);
      assert.ok(!/went wrong/i.test(err), `page ${hash} rendered without error`);
      fs.writeFileSync(path.join(out, name + '.png'), (await win.webContents.capturePage()).toPNG());
    };
    await shoot('#/', 'home');
    await shoot(`#/test/${t.id}`, 'overview');
    await shoot(`#/test/${t.id}/q/2`, 'question');
    const timeBox = await win.webContents.executeJavaScript(`document.querySelector('.answers .box.time b').textContent`);
    assert.strictEqual(timeBox, '1m 22s', 'time spent shown');
    assert.strictEqual(await win.webContents.executeJavaScript(`!!document.querySelector('details.site')`), false, 'no options screenshot section');

    assert.strictEqual(await win.webContents.executeJavaScript(`document.querySelectorAll('#sol .sol-body img').length`), 1, 'solution shown on question page');
    assert.strictEqual(await win.webContents.executeJavaScript(`document.querySelector('.answers .box.mine').classList.contains('wrongpick')`), true, 'wrong answer highlighted');
    assert.strictEqual(await win.webContents.executeJavaScript(`document.querySelector('.answers .box.mine .verdict').textContent`), '✗ Wrong', 'wrong verdict shown');
    assert.strictEqual(await win.webContents.executeJavaScript(`document.querySelector('.answers .box:not(.mine) b').textContent`), '13', 'correct answer shown');

    // Right-click "Copy image" puts the real image file on the clipboard.
    const { clipboard } = require('electron');
    clipboard.clear();
    const qsrc = await win.webContents.executeJavaScript(`document.querySelector('.qimgs img').src`);
    assert.ok(await win.webContents.executeJavaScript(`window.api.copyImage(${JSON.stringify(qsrc)})`), 'copy image ok');
    const clip = clipboard.readImage();
    assert.ok(!clip.isEmpty() && clip.getSize().width === 760, 'image on clipboard');
    const { Menu } = require('electron');
    const origBuild = Menu.buildFromTemplate; let tpl = null;
    Menu.buildFromTemplate = (t) => { tpl = t; return { popup() {} }; };
    win.webContents.emit('context-menu', {}, { mediaType: 'image', srcURL: qsrc, x: 5, y: 5, isEditable: false, selectionText: '', editFlags: {} });
    Menu.buildFromTemplate = origBuild;
    assert.deepStrictEqual(tpl.map((i) => i.label), ['Copy image', 'Save image as…'], 'right-click menu on images');
    clipboard.clear(); tpl[0].click();
    assert.ok(!clipboard.readImage().isEmpty(), 'right-click Copy image fills clipboard');
    console.log('✓ right-click Copy image works');
    // Topic-wise: switch to chapters, click one, see only its questions, and Prev/Next stays inside it.
    const js = (c) => win.webContents.executeJavaScript(c);
    await js(`location.hash = '#/test/${t.id}'`); await sleep(700);
    await js(`document.querySelector('#topicby [data-by="chapter"]').click()`); await sleep(700);
    const rows = await js(`[...document.querySelectorAll('#topics tr[data-topic]')].map(r => r.dataset.topic)`);
    assert.strictEqual(rows.length, 5, 'all chapters listed (not only weak ones)');
    await js(`document.querySelector('#topics tr[data-topic="Physics chapter 1"]').click()`); await sleep(400);
    const shown = await js(`[...document.querySelectorAll('#qgrid .qchip')].map(a => a.getAttribute('href').split('/q/')[1])`);
    assert.deepStrictEqual(shown, ['1', '2'], 'only that chapter\'s questions');
    fs.writeFileSync(path.join(out, 'overview-topic.png'), (await win.webContents.capturePage()).toPNG());
    await js(`document.querySelector('#ftopic a.btn').click()`); await sleep(800);
    assert.strictEqual(await js(`document.querySelector('.qnav .title').nextElementSibling.textContent`), '1 of 2', 'navigation limited to the chapter');
    await js(`location.hash = '#/test/${t.id}'`); await sleep(600);
    await js(`document.querySelector('#topics tr.sel').click()`); await sleep(300); // clear filter
    await js(`document.querySelector('#topicby [data-by="topic"]').click()`); await sleep(600);
    console.log('✓ topic-wise review and time spent checks passed');
    await shoot('#/revision', 'revision');
    // Revision bank: filter by your own difficulty rating.
    const revNs = () => js(`[...document.querySelectorAll('#r-list .rev-card')].map(a => a.getAttribute('href').split('/q/')[1])`);
    const setDiff = (v) => js(`(() => { const s = document.getElementById('r-status'); s.value = ''; s.dispatchEvent(new Event('input')); const d = document.getElementById('r-difficulty'); d.value = ${JSON.stringify(v)}; d.dispatchEvent(new Event('input')); })()`);
    await setDiff('Hard'); await sleep(300);
    assert.deepStrictEqual(await revNs(), ['2'], 'difficulty filter shows only Hard questions');
    assert.strictEqual(await js(`document.querySelector('#r-list .tag.diff').textContent`), 'Hard', 'difficulty shown on card');
    fs.writeFileSync(path.join(out, 'revision-difficulty.png'), (await win.webContents.capturePage()).toPNG());
    await setDiff('Easy'); await sleep(300);
    assert.deepStrictEqual(await revNs(), [], 'no Easy questions');
    await setDiff('none'); await sleep(300);
    assert.ok(!(await revNs()).includes('2') && (await revNs()).length > 0, 'Not rated excludes rated questions');
    await setDiff(''); await sleep(300);
    await js(`(() => { const s = document.getElementById('r-status'); s.value = 'notcorrect'; s.dispatchEvent(new Event('input')); })()`);
    console.log('✓ revision bank difficulty filter works');
    await shoot('#/settings', 'settings');

    // UI save round-trip: toggle a mistake chip and check it lands on disk.
    await win.webContents.executeJavaScript(`location.hash = '#/test/${t.id}/q/5'`); await sleep(700);
    await win.webContents.executeJavaScript(`document.querySelector('[data-m="Silly mistake"]').click(); document.getElementById('notes').value='typed note'; document.getElementById('notes').dispatchEvent(new Event('input'))`);
    await sleep(900);
    const q5 = store.getTest(t.id).questions[4];
    assert.deepStrictEqual(q5.analysis.mistakes, ['Silly mistake']); assert.strictEqual(q5.analysis.notes, 'typed note');
    console.log('✓ UI save checks passed');

    // Paste a screenshot (Ctrl+V) and write a note on it.
    await win.webContents.executeJavaScript(`(async () => {
      const c = document.createElement('canvas'); c.width = 400; c.height = 220;
      const g = c.getContext('2d'); g.fillStyle = '#fff8d6'; g.fillRect(0, 0, 400, 220); g.fillStyle = '#333'; g.font = '20px sans-serif';
      g.fillText('My rough work: v = u + at', 20, 60); g.fillText('forgot friction term!', 20, 110);
      const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
      const dt = new DataTransfer(); dt.items.add(new File([blob], 'shot.png', { type: 'image/png' }));
      document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true }));
    })()`);
    await sleep(1200);
    let atts = store.getTest(t.id).questions[4].analysis.attachments || [];
    assert.strictEqual(atts.length, 1, 'pasted image saved');
    assert.ok(fs.statSync(store.resolveImage(t.id, atts[0].file)).size > 500, 'pasted image file on disk');
    await win.webContents.executeJavaScript(`(() => { const ta = document.querySelector('[data-cap]'); ta.value = 'Forgot the friction term here'; ta.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await sleep(900);
    atts = store.getTest(t.id).questions[4].analysis.attachments;
    assert.strictEqual(atts[0].caption, 'Forgot the friction term here', 'image note saved');
    await win.webContents.executeJavaScript(`document.getElementById('attach-card').scrollIntoView()`);
    await sleep(300);
    fs.writeFileSync(path.join(out, 'question-attachments.png'), (await win.webContents.capturePage()).toPNG());
    // Wide windows show the question and the student's own images side by side, with the analysis panel
    // below, all on one screen without scrolling; narrower windows keep the stacked layout with a sidebar.
    await win.webContents.executeJavaScript(`localStorage.removeItem('jta-panel-layout'); route()`); await sleep(600);
    for (const [w, h, side] of [[1920, 1080, true], [1440, 900, true], [1366, 680, true], [1100, 800, false]]) {
      win.setContentSize(w, h); await sleep(600);
      await win.webContents.executeJavaScript(`window.scrollTo(0, 0)`); await sleep(200);
      const L = await win.webContents.executeJavaScript(`(() => {
        const r = (s) => document.querySelector(s).getBoundingClientRect();
        return { cols: new Set([...document.querySelectorAll('.qcols > .panel')].filter((p) => p.offsetParent).map((p) => Math.round(p.getBoundingClientRect().left))).size,
          sameRow: Math.abs(r('#attach-card').top - r('.qcols > .card').top) < 2,
          below: r('.side').top >= r('#attach-card').bottom - 1,
          fits: document.documentElement.scrollHeight <= innerHeight + 1 && r('.side').bottom <= innerHeight + 1,
          nav: [...document.querySelectorAll('.an-foot a.foot-nav, .qnav a.top-nav')].filter((a) => a.offsetParent).map((a) => a.closest('.an-foot') ? 'foot' : 'top') };
      })()`);
      if (side) {
        assert.ok(L.cols === 2 && L.sameRow && L.below, `side-by-side layout at ${w}x${h}: ${JSON.stringify(L)}`);
        assert.ok(L.fits, `whole question page fits without scrolling at ${w}x${h}`);
        assert.deepStrictEqual(L.nav, ['foot', 'foot'], `Prev/Next with the analysis at ${w}px`);
      } else {
        assert.ok(!L.sameRow && !L.below, `stacked layout at ${w}px`);
        assert.deepStrictEqual(L.nav, ['top', 'top'], `Prev/Next at the top at ${w}px`);
      }
      fs.writeFileSync(path.join(out, `question-${w}.png`), (await win.webContents.capturePage()).toPNG());
    }
    win.setContentSize(1360, 880); await sleep(400);
    console.log('✓ one-screen layout checks passed (1920, 1440, 1366 fit without scrolling; 1100 stacked)');
    // Notes written in the sidebar after pasting must not wipe the attachment.
    await win.webContents.executeJavaScript(`document.getElementById('takeaway').value='use f = μN'; document.getElementById('takeaway').dispatchEvent(new Event('input'))`);
    await sleep(900);
    const q5b = store.getTest(t.id).questions[4];
    assert.strictEqual(q5b.analysis.attachments.length, 1); assert.strictEqual(q5b.analysis.takeaway, 'use f = μN');
    store.removeAttachment(t.id, 5, atts[0].id);
    assert.strictEqual(store.getTest(t.id).questions[4].analysis.attachments.length, 0, 'attachment removed');
    console.log('✓ paste-image checks passed');

    // The 📋 Paste button does what Ctrl+V does: a copied image becomes an attachment,
    // copied text goes into the note box the student was last typing in.
    {
      const { clipboard, nativeImage } = require('electron');
      const shot = await win.webContents.executeJavaScript(`(() => { const c = document.createElement('canvas'); c.width = 360; c.height = 200;
        const g = c.getContext('2d'); g.fillStyle = '#e6f4ff'; g.fillRect(0, 0, 360, 200); g.fillStyle = '#123'; g.font = '20px sans-serif';
        g.fillText('Solution from a book:', 20, 60); g.fillText('N = mg cos θ, f = μN', 20, 110); return c.toDataURL('image/png'); })()`);
      clipboard.writeImage(nativeImage.createFromDataURL(shot));
      await win.webContents.executeJavaScript(`document.querySelector('[data-paste]').click()`); await sleep(1200);
      const pa = store.getTest(t.id).questions[4].analysis.attachments || [];
      assert.strictEqual(pa.length, 1, 'Paste button added the copied image');
      assert.ok(fs.statSync(store.resolveImage(t.id, pa[0].file)).size > 500, 'pasted-by-button image on disk');
      // Only one Paste button, in the panel header beside + Add image, however many images there are.
      await win.webContents.executeJavaScript(`document.querySelector('[data-paste]').click()`); await sleep(1200);
      assert.strictEqual(store.getTest(t.id).questions[4].analysis.attachments.length, 2, 'second paste added a second image');
      const pb = await win.webContents.executeJavaScript(`(() => { const b = [...document.querySelectorAll('[data-paste]')];
        return { count: b.length, inHead: !!b[0]?.closest('#attach-card .panel-head'), nextIsAdd: b[0]?.nextElementSibling?.id === 'att-pick', inCards: document.querySelectorAll('#att-list [data-paste]').length }; })()`);
      assert.deepStrictEqual(pb, { count: 1, inHead: true, nextIsAdd: true, inCards: 0 }, 'one Paste button, beside + Add image');
      store.removeAttachment(t.id, 5, store.getTest(t.id).questions[4].analysis.attachments[1].id);
      await win.webContents.executeJavaScript(`location.hash = '#/test/${t.id}'`); await sleep(300);
      await win.webContents.executeJavaScript(`location.hash = '#/test/${t.id}/q/5'`); await sleep(700);
      await win.webContents.executeJavaScript(`document.getElementById('attach-card').scrollIntoView()`); await sleep(300);
      fs.writeFileSync(path.join(out, 'question-paste-button.png'), (await win.webContents.capturePage()).toPNG());
      clipboard.writeText(' + friction acts up the slope');
      await win.webContents.executeJavaScript(`(() => { const n = document.getElementById('notes'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); document.querySelector('[data-paste]').click(); })()`);
      await sleep(1200);
      assert.strictEqual(store.getTest(t.id).questions[4].analysis.notes, 'typed note + friction acts up the slope', 'Paste button put text in the focused note');
      assert.strictEqual(store.getTest(t.id).questions[4].analysis.attachments.length, 1, 'text paste added no image');
      store.removeAttachment(t.id, 5, pa[0].id);
      await win.webContents.executeJavaScript(`location.hash = '#/test/${t.id}'`); await sleep(300);
      await win.webContents.executeJavaScript(`location.hash = '#/test/${t.id}/q/5'`); await sleep(700);
      console.log('✓ Paste button checks passed');
    }

    // Question drawer: hidden until you hover the right edge; holds the question grid and filters.
    {
      const js = (c) => win.webContents.executeJavaScript(c);
      await js(`location.hash = '#/test/${t.id}/q/5'`); await sleep(700);
      assert.strictEqual(await js(`document.getElementById('qdrawer').classList.contains('open')`), false, 'drawer hidden by default');
      fs.writeFileSync(path.join(out, 'question-drawer-closed.png'), (await win.webContents.capturePage()).toPNG());
      await js(`document.getElementById('qd-edge').dispatchEvent(new MouseEvent('mouseenter'))`); await sleep(500);
      assert.strictEqual(await js(`document.getElementById('qdrawer').classList.contains('open')`), true, 'hovering the edge opens the drawer');
      const total = store.getTest(t.id).questions.length;
      const chipNs = () => js(`[...document.querySelectorAll('#qd-grid .qchip')].map(a => +a.getAttribute('href').split('/q/')[1])`);
      assert.strictEqual((await chipNs()).length, total, 'drawer lists every question');
      assert.strictEqual(await js(`document.querySelector('#qd-grid .qchip.cur').getAttribute('href').split('/q/')[1]`), '5', 'current question marked');
      fs.writeFileSync(path.join(out, 'question-drawer.png'), (await win.webContents.capturePage()).toPNG());
      // Status tab
      await js(`document.querySelector('#qdrawer [data-st="incorrect"]').click()`); await sleep(700);
      assert.strictEqual(await js(`document.getElementById('qdrawer').classList.contains('open')`), true, 'drawer stays open after filtering');
      const wrong = store.getTest(t.id).questions.filter((q) => (q.analysis?.statusOverride || q.status) === 'incorrect').map((q) => q.n);
      assert.deepStrictEqual(await chipNs(), wrong, 'Incorrect tab shows only wrong questions');
      // Jump to one: drawer stays open, Prev/Next follow the filter.
      await js(`document.querySelectorAll('#qd-grid .qchip')[0].click()`); await sleep(800);
      assert.ok(/\/q\/\d+$/.test(await js('location.hash')) && (await js('location.hash')).endsWith('/q/' + wrong[0]), 'chip opens that question');
      assert.strictEqual(await js(`document.querySelector('.qnav .title').nextElementSibling.textContent`), `1 of ${wrong.length}`, 'Prev/Next limited to drawer filter');
      assert.strictEqual(await js(`document.getElementById('qdrawer').classList.contains('open')`), true, 'drawer stays open while clicking through');
      // Difficulty filter (Q2 is rated Hard above)
      await js(`document.querySelector('#qdrawer [data-st=""]').click()`); await sleep(700);
      await js(`(() => { const s = document.querySelector('#qdrawer select[data-k="difficulty"]'); s.value = 'Hard'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`); await sleep(700);
      assert.deepStrictEqual(await chipNs(), [2], 'difficulty filter in drawer');
      fs.writeFileSync(path.join(out, 'question-drawer-filtered.png'), (await win.webContents.capturePage()).toPNG());
      await js(`document.getElementById('qd-reset').click()`); await sleep(700);
      assert.strictEqual((await chipNs()).length, total, 'clear filters');
      await js(`document.getElementById('qd-close').click()`); await sleep(400);
      assert.strictEqual(await js(`document.getElementById('qdrawer').classList.contains('open')`), false, 'close button hides drawer');
      console.log('✓ question drawer checks passed');
    }

    // Marked vs correct option (Q6: marked A and C, correct is B), and the solution, open.
    {
      const js = (c) => win.webContents.executeJavaScript(c);
      await js(`localStorage.setItem('jta-show-solution', '1'); location.hash = '#/test/${t.id}/q/6'`); await sleep(800);
      await js(`if (document.getElementById('sol').classList.contains('hidden')) document.getElementById('togsol').click()`); await sleep(300);
      const o = await js(`({ rows: document.querySelectorAll('.optrow').length, mine: document.querySelector('.answers .box.mine b').textContent, right: document.querySelector('.answers .box.right b').textContent, wrongpick: document.querySelector('.answers .box.mine').classList.contains('wrongpick') })`);
      assert.deepStrictEqual(o, { rows: 0, mine: 'A, C', right: 'B', wrongpick: true }, 'wrong pick in the two answer boxes, no extra options row');
      fs.writeFileSync(path.join(out, 'question-marked-answer.png'), (await win.webContents.capturePage()).toPNG());
      // Hide/Show solution sits below the solution, outside the part that scrolls.
      const sl = await js(`(() => { const b = document.querySelector('#sol .sol-body'), f = document.querySelector('#sol .sol-foot'); return { foot: !!f && f.contains(document.getElementById('togsol')), after: !!(b && f && (b.compareDocumentPosition(f) & Node.DOCUMENT_POSITION_FOLLOWING)), inBody: !!b?.contains(document.getElementById('togsol')) }; })()`);
      assert.deepStrictEqual(sl, { foot: true, after: true, inBody: false }, 'solution button below the solution panel');
      // A correctly answered question shows no wrong option, even when the marked answer was read
      // in another form than the correct one ("2" vs "(B)").
      const cq = store.getTest(t.id).questions.find((x) => x.status === 'correct' && !/numer|integer/i.test(x.type || ''));
      if (cq) {
        await js(`location.hash = '#/test/${t.id}/q/${cq.n}'`); await sleep(800);
        const c = await js(`({ mine: document.querySelector('.answers .box.mine b').textContent, right: document.querySelector('.answers .box.right b').textContent })`);
        assert.strictEqual(c.mine, c.right, 'correct question: both boxes show the same answer');
        assert.strictEqual(await js(`document.querySelector('.answers .box.mine').classList.contains('wrongpick')`), false, 'correct question: answer not highlighted as wrong');
        fs.writeFileSync(path.join(out, 'question-correct-answer.png'), (await win.webContents.capturePage()).toPNG());
      }
      const mixed = await js(`(() => { const d = document.createElement('div'); d.innerHTML = answerBoxes({ yourAnswer: '2', correctAnswer: '(B)', type: 'Single Correct' }, 'correct'); return { mine: d.querySelector('.mine b').textContent, wrongpick: d.querySelector('.mine').classList.contains('wrongpick') }; })()`);
      assert.deepStrictEqual(mixed, { mine: '(B)', wrongpick: false }, 'correct status: You marked matches the correct answer');
      await js(`location.hash = '#/test/${t.id}/q/6'`); await sleep(800);
      await js(`location.hash = '#/test/${t.id}/q/5'`); await sleep(800);
      assert.ok(await js(`document.querySelectorAll('#sol .sol-body img').length >= 1`), 'text solution screenshot shown');
      fs.writeFileSync(path.join(out, 'question-text-solution.png'), (await win.webContents.capturePage()).toPNG());
      await js(`document.getElementById('togsol').click()`); await sleep(200);
      console.log('✓ marked answer and solution checks passed');
    }

    // Movable panels: drag by the title bar to snap to an edge or swap with another panel, drag a shared
    // border to resize both sides, and the arrangement stays for the next question.
    {
      const js = (c) => win.webContents.executeJavaScript(c);
      win.setContentSize(1440, 900); await sleep(400);
      await js(`localStorage.removeItem('jta-panel-layout'); location.hash = '#/test/${t.id}/q/3'`); await sleep(800);
      const rects = () => js(`(() => { const o = {}; for (const p of document.querySelectorAll('.qcols > .panel')) { const r = p.getBoundingClientRect(); o[p.dataset.panel] = { l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom), w: Math.round(r.width), h: Math.round(r.height) }; } const c = document.querySelector('.qcols').getBoundingClientRect(); o.box = { l: Math.round(c.left), t: Math.round(c.top), r: Math.round(c.right), b: Math.round(c.bottom), w: Math.round(c.width), h: Math.round(c.height) }; return o; })()`);
      const headAt = (k) => js(`(() => { const r = document.querySelector('[data-panel="${k}"] .panel-head .grip').getBoundingClientRect(); return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)]; })()`);
      const mouse = (type, x, y) => win.webContents.sendInputEvent({ type, x, y, button: 'left', clickCount: 1 });
      const drag = async ([x0, y0], [x1, y1]) => {
        mouse('mouseMove', x0, y0); mouse('mouseDown', x0, y0); await sleep(50);
        for (let i = 1; i <= 8; i++) { mouse('mouseMove', Math.round(x0 + (x1 - x0) * i / 8), Math.round(y0 + (y1 - y0) * i / 8)); await sleep(30); }
        await sleep(80); mouse('mouseUp', x1, y1); await sleep(300);
      };
      const near = (a, b, d = 3) => Math.abs(a - b) <= d;
      const noOverlap = (R) => { const k = ['question', 'solution', 'images']; for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) { const a = R[k[i]], b = R[k[j]]; if (Math.min(a.r, b.r) - Math.max(a.l, b.l) > 2 && Math.min(a.b, b.b) - Math.max(a.t, b.t) > 2) return false; } return true; };
      let R = await rects();
      assert.ok(near(R.question.l, R.box.l) && near(R.images.r, R.box.r) && near(R.question.t, R.images.t) && R.solution.t > R.question.b && near(R.solution.l, R.question.l), 'default layout: question + solution left, images right ' + JSON.stringify(R));

      // Snap my images to the left half: the question and solution fit into the right half.
      await drag(await headAt('images'), [R.box.l + 10, R.box.t + R.box.h / 2]);
      R = await rects();
      assert.ok(near(R.images.l, R.box.l) && near(R.images.t, R.box.t) && near(R.images.b, R.box.b) && near(R.images.w, R.box.w / 2, 10), 'images snapped to left half ' + JSON.stringify(R));
      assert.ok(R.question.l > R.images.r && R.solution.l > R.images.r && noOverlap(R), 'other panels fill the right half ' + JSON.stringify(R));
      fs.writeFileSync(path.join(out, 'panels-snapped.png'), (await win.webContents.capturePage()).toPNG());

      // Drop the solution on my images: they swap places.
      const before = R;
      await drag(await headAt('solution'), [R.images.l + R.images.w / 2, R.images.t + R.images.h / 2]);
      R = await rects();
      assert.ok(near(R.solution.l, before.images.l) && near(R.solution.w, before.images.w) && near(R.images.l, before.solution.l) && near(R.images.t, before.solution.t), 'solution and images swapped ' + JSON.stringify(R));

      // Drag the border between the left panel and the right ones: both sides resize together.
      const bx = R.solution.r + 3, by = R.solution.t + R.solution.h / 2;
      await drag([bx, by], [bx - 160, by]);
      const R2 = await rects();
      const right = R.question.l < R.images.l ? 'question' : 'images'; // the right-half panel that touches the border
      assert.ok(R2.solution.w < R.solution.w - 120 && R2[right].l < R[right].l - 120 && near(R2[right].r, R[right].r) && noOverlap(R2), 'shared border resizes both sides ' + JSON.stringify(R2));
      R = R2;

      // The next question keeps the same arrangement, and so does a restart (it is saved).
      await js(`location.hash = '#/test/${t.id}/q/4'`); await sleep(800);
      const R3 = await rects();
      for (const k of ['question', 'solution', 'images']) assert.ok(near(R3[k].l, R[k].l) && near(R3[k].t, R[k].t) && near(R3[k].w, R[k].w) && near(R3[k].h, R[k].h), `layout kept on next question (${k})`);
      assert.ok(await js(`!!JSON.parse(localStorage.getItem('jta-panel-layout')).rects.solution`), 'layout saved');
      fs.writeFileSync(path.join(out, 'panels-next-question.png'), (await win.webContents.capturePage()).toPNG());

      // Double-click a title bar fills the space; again puts it back.
      const [hx, hy] = await headAt('question');
      mouse('mouseDown', hx + 30, hy); mouse('mouseUp', hx + 30, hy); await sleep(30);
      win.webContents.sendInputEvent({ type: 'mouseDown', x: hx + 30, y: hy, button: 'left', clickCount: 2 }); win.webContents.sendInputEvent({ type: 'mouseUp', x: hx + 30, y: hy, button: 'left', clickCount: 2 }); await sleep(300);
      let R4 = await rects();
      assert.ok(near(R4.question.w, R4.box.w) && near(R4.question.h, R4.box.h), 'double-click fills the space ' + JSON.stringify(R4.question));
      await js(`document.querySelector('[data-panel="question"] .pmax').click()`); await sleep(300);
      R4 = await rects();
      assert.ok(near(R4.question.w, R3.question.w) && near(R4.question.l, R3.question.l), 'second click restores it');

      // Layout menu: ready-made arrangements.
      await js(`document.getElementById('layout-btn').click()`); await sleep(300);
      assert.strictEqual(await js(`document.querySelectorAll('.layout-menu [data-preset]').length`), 4, 'layout menu lists arrangements');
      fs.writeFileSync(path.join(out, 'panels-layout-menu.png'), (await win.webContents.capturePage()).toPNG());
      await js(`document.querySelector('.layout-menu [data-preset="columns"]').click()`); await sleep(300);
      R = await rects();
      assert.ok(R.question.r < R.solution.l && R.solution.r < R.images.l && near(R.question.h, R.box.h), 'three columns ' + JSON.stringify(R));
      fs.writeFileSync(path.join(out, 'panels-columns.png'), (await win.webContents.capturePage()).toPNG());
      await js(`document.getElementById('layout-btn').click()`); await sleep(200);
      await js(`document.querySelector('.layout-menu [data-preset="default"]').click()`); await sleep(300);
      win.setContentSize(1360, 880); await sleep(400);
      console.log('✓ movable panels: snap, swap, shared-border resize, kept across questions, layout menu');
    }

    // Attempts: a timed retake in a locked full-screen window. The answer, the solution and what was
    // marked before are hidden; results are kept per attempt and combined.
    // Test: Q1, 4, 7 right, Q2, 6 wrong, the rest skipped.
    {
      const js = (c) => win.webContents.executeJavaScript(c);
      const shot = async (name) => fs.writeFileSync(path.join(out, name + '.png'), (await win.webContents.capturePage()).toPNG());
      const visible = (sel) => js(`!!document.querySelector('${sel}')?.offsetParent`);
      const key = async (k) => { win.webContents.sendInputEvent({ type: 'keyDown', keyCode: k }); win.webContents.sendInputEvent({ type: 'keyUp', keyCode: k }); await sleep(250); };
      const go = async (n) => { await js(`location.hash = '#/test/${t.id}/attempt/${n}'`); await sleep(700); };
      const att = () => store.getTest(t.id).attempts;
      // Grading rules.
      const g = (type, right, ans) => js(`gradeAnswer(${JSON.stringify({ type, correctAnswer: right })}, ${JSON.stringify(ans)})`);
      assert.strictEqual(await g('Numeric', '2.5 – 2.7', '2.6'), 'correct'); assert.strictEqual(await g('Numeric', '13', '13.0'), 'correct');
      assert.strictEqual(await g('Numeric', '-3 – -1', '-2'), 'correct'); assert.strictEqual(await g('Numeric', '13', '31'), 'incorrect');
      assert.strictEqual(await g('Single Correct', '(B)', 'B'), 'correct'); assert.strictEqual(await g('Single Correct', '2', 'B'), 'correct');
      assert.strictEqual(await g('Multiple Correct', 'A, C', 'A,C'), 'correct'); assert.strictEqual(await g('Multiple Correct', 'A, C', 'A'), 'partial');
      assert.strictEqual(await g('Multiple Correct', 'A, C', 'A,B'), 'incorrect'); assert.strictEqual(await g('Single Correct', null, 'A'), 'nokey');
      assert.strictEqual(await g('Single Correct', 'B', ''), 'skipped');

      await js(`location.hash = '#/test/${t.id}'`); await sleep(700);
      assert.strictEqual(await js(`document.querySelector('.at-big').textContent`), '33%', 'progress starts from the test');
      assert.strictEqual(await js(`document.querySelectorAll('.atimer:not([hidden]), .qtimer, .ttimer').length`), 0, 'old timers gone');
      await js(`document.querySelector('.page-head [data-new-attempt]').click()`); await sleep(300);
      await shot('attempt-start');
      await js(`document.querySelector('#at-pick [data-min="120"]').click(); document.getElementById('at-go').click()`); await sleep(1500);
      assert.ok(/attempt\/1$/.test(await js('location.hash')), 'attempt opens on question 1');
      assert.ok(/^01:59:5\d$/.test(await js(`document.getElementById('at-clock').textContent`)), 'countdown on top');
      assert.strictEqual(att()[0].durationSec, 7200);
      // Locked: closing, leaving the page and quitting do nothing.
      assert.ok(win.isKiosk() && win.isAlwaysOnTop(), 'full screen and on top');
      win.close(); app.quit(); await sleep(400);
      assert.ok(!win.isDestroyed(), 'window stays open');
      await js(`location.hash = '#/settings'`); await sleep(600);
      assert.ok(/attempt\/1$/.test(await js('location.hash')), 'other pages are not reachable');
      win.setContentSize(1360, 880);
      // Hidden by default, on their own keys.
      await go(2);
      for (const s2 of ['.box.right b', '.box.mine', '.box.time', '.qmeta .status', '#status', '#sol .sol-body']) assert.strictEqual(await visible(s2), false, s2 + ' hidden');
      await shot('attempt-hidden');
      await key('m');
      assert.ok(await visible('.box.mine') && await visible('.qmeta .status') && !(await visible('.box.right b')), 'M shows only what was marked');
      await key('m'); assert.strictEqual(await visible('.box.mine'), false, 'M hides it again');
      await key('s');
      assert.ok(await visible('.box.right b') && await visible('#sol .sol-body') && !(await visible('.box.mine')), 'S shows only the answer and solution');
      await key('s');
      // Q2 numeric (answer already seen), Q1 wrong with a changed mind, Q3 right by keyboard, then S.
      await js(`(() => { const i = document.getElementById('mark-num'); i.value = '13'; i.dispatchEvent(new Event('input', { bubbles: true })); })()`); await sleep(700);
      await go(1); await js(`document.querySelector('[data-l="C"]').click()`); await js(`document.querySelector('[data-l="A"]').click()`); await sleep(300);
      await go(3); assert.strictEqual(await visible('#sol .sol-body'), false, 'solution hidden again on the next question');
      await key('b'); await key('s');
      assert.strictEqual(await js(`document.getElementById('mark-verdict').textContent`), '✓ Right');
      await shot('attempt-shown');
      // The question list is pinned beside the question: it doesn't cover it, and clicks, Esc or Q don't hide it.
      const pin = () => js(`(() => { const d = document.getElementById('qdrawer').getBoundingClientRect(), m = document.querySelector('.qpage').getBoundingClientRect(); return { open: document.getElementById('qdrawer').classList.contains('open'), beside: m.right <= d.left + 1, left: m.left, gap: innerWidth - d.right }; })()`);
      await js(`document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))`); await key('q'); await sleep(500);
      assert.deepStrictEqual(await pin(), { open: true, beside: true, left: 0, gap: 0 }, 'question list pinned, page edge to edge');
      // Also with the student's own layout (chosen in the panel checks above) on a small screen.
      const own = await js(`localStorage.getItem('jta-panel-layout')`);
      for (const [w, h, mine] of [[1366, 768, true], [1366, 768, false], [1920, 1080, false]]) {
        win.setContentSize(w, h); await sleep(300);
        await js(`${mine ? `localStorage.setItem('jta-panel-layout', ${JSON.stringify(own)})` : `localStorage.removeItem('jta-panel-layout')`}; route()`); await sleep(500);
        await key('s'); await shot('attempt-pinned-' + w + (mine ? '-own' : ''));
        assert.ok(await js(`(() => { const m = document.getElementById('markrow').getBoundingClientRect(), p = document.querySelector('[data-panel="question"]').getBoundingClientRect(); return m.top >= p.top && m.bottom <= p.bottom + 1; })()`), `marking row in view at ${w}`);
        const fit = await js(`({ x: document.documentElement.scrollWidth <= innerWidth, y: document.querySelector('.side').getBoundingClientRect().bottom <= innerHeight + 1, img: document.querySelector('.qimgs .qimg').getBoundingClientRect().height, cut: [...document.querySelectorAll('.an-col, .an-foot')].filter((e) => e.scrollWidth > e.clientWidth + 1).length })`);
        assert.ok(fit.x && fit.y && !fit.cut && fit.img > 80, `fits at ${w}: ${JSON.stringify(fit)}`);
      }
      win.setContentSize(1360, 880); await sleep(300);
      assert.deepStrictEqual(await js(`[...document.querySelectorAll('#qd-grid .qchip.answered')].map((x) => +x.getAttribute('href').split('attempt/')[1])`), [1, 2, 3], 'question list shows answered ones');
      assert.strictEqual(await js(`document.querySelector('#qdrawer [data-st="answered"] b').textContent`), '3', 'answered count is live');
      assert.strictEqual(await js(`document.querySelectorAll('#qd-grid .qchip.correct, #qd-grid .qchip.incorrect').length`), 0, 'question list gives nothing away');
      
      await js(`document.getElementById('qd-pin').click()`); await sleep(500);
      assert.strictEqual((await pin()).open, false, 'can be unpinned');
      await key('q'); await sleep(300); await js(`document.getElementById('qd-pin').click()`); await sleep(500);
      assert.ok((await pin()).beside, 'and pinned again');
      assert.deepStrictEqual(att()[0].answers, { 1: 'A', 2: '13', 3: 'B' }); assert.deepStrictEqual(att()[0].seen, { 2: true });
      // A restart carries on with the same clock.
      win.webContents.reload(); await sleep(1800);
      assert.ok(/attempt\/1$/.test(await js('location.hash')) && /^01:5/.test(await js(`document.getElementById('at-clock').textContent`)), 'attempt resumes');
      // Time runs out.
      await js(`attemptRun.current().a.endAt = new Date(Date.now() + 1500).toISOString()`); await sleep(3200);
      assert.ok(!win.isKiosk() && !win.isAlwaysOnTop(), 'unlocked when time ends');
      assert.ok(att()[0].endedAt, 'attempt saved as finished');
      assert.ok(/result\/2$/.test(await js('location.hash')), 'result opens by itself');
      win.setContentSize(1360, 880); await sleep(500);
      const tiles = () => js(`Object.fromEntries([...document.querySelectorAll('.tile')].map((x) => [x.querySelector('.label').textContent, x.querySelector('.value').textContent]))`);
      let T = await tiles();
      assert.deepStrictEqual(T, { Marks: '7 / 36', 'Questions analysed': '3 / 9' }, JSON.stringify(T));
      await shot('attempt-result');
      assert.throws(() => store.answerAttempt(t.id, att()[0].id, 4, 'A'), /ended/, 'no marking after the end');
      // Combined: Q1 stays right although it went wrong this time.
      await js(`location.hash = '#/test/${t.id}/result/all'`); await sleep(600);
      T = await tiles(); assert.deepStrictEqual([T.Completed, T.Right, T.Wrong], ['56%', '5', '1'], JSON.stringify(T));
      await shot('attempt-combined');
      await js(`document.getElementById('go-wrong').click()`); await sleep(800);
      assert.strictEqual(await js(`document.querySelector('.qnav .title').nextElementSibling.textContent`), '1 of 4', 'goes through only the ones not right');
      await js(`location.hash = '#/test/${t.id}/q/1'`); await sleep(700);
      assert.ok(/Attempt 2: A/.test(await js(`document.querySelector('.earlier').textContent`)) && await visible('.box.mine'), 'normal mode shows the later attempts');
      await js(`location.hash = '#/test/${t.id}'`); await sleep(700);
      assert.strictEqual(await js(`document.querySelector('.at-big').textContent`), '56%');
      assert.deepStrictEqual(await js(`[...document.querySelectorAll('#attempt-rows tbody tr')].map((r) => r.children[2].textContent)`), ['4 of 9', '3 of 9'], 'only analysed counts per attempt');
      assert.ok(!/right|wrong/i.test(await js(`document.getElementById('attempt-rows').textContent`)), 'no right/wrong counts per attempt');
      await js(`document.getElementById('attempts-card').scrollIntoView()`); await sleep(200); await shot('attempt-progress');
      // End attempt asks first. An attempt whose time ran out while the app was closed is finished on start.
      await js(`document.querySelector('[data-new-attempt]').click()`); await sleep(200); await js(`document.getElementById('at-go').click()`); await sleep(1200);
      await js(`document.getElementById('at-end').click()`); await sleep(200);
      assert.ok(!att()[1].endedAt && await js(`!!document.getElementById('at-end-yes')`), 'asks before ending');
      await js(`document.getElementById('at-end-yes').click()`); await sleep(900);
      assert.ok(att()[1].endedAt && !win.isKiosk(), 'End attempt ends it and unlocks');
      const late = store.startAttempt(t.id, 60), lt = store.getTest(t.id);
      lt.attempts[2].endAt = new Date(Date.now() - 1000).toISOString(); store.saveTest(lt);
      const act = store.activeAttempt(); assert.ok(act.expired && act.attempt.id === late.id && att()[2].endedAt); assert.strictEqual(store.activeAttempt(), null);
      win.setContentSize(1360, 880); await sleep(300);
      console.log('✓ attempts: lock, hidden answers, marking, result, combined progress');
    }

    // Backup round trip
    const dump = store.exportAll();
    assert.strictEqual(dump.tests.length, 1);
    assert.ok(Object.keys(dump.tests[0].images).length >= fixture.index.length);
    console.log('✓ backup export ok');

    // Re-importing the same link updates the test and keeps notes + your images.
    store.addAttachment(t.id, 2, { data: fs.readFileSync(path.join(__dirname, 'fixture', 'img', fixture.index[0].q + '.png')).toString('base64'), mime: 'image/png', caption: 'kept?' });
    const before = store.getTest(t.id);
    before.name = 'My renamed test'; before.notes = 'reflection'; store.saveTest(before);
    const r2 = await importer.run('http://127.0.0.1:4567/solutions');
    const all = store.listTests();
    assert.strictEqual(all.length, 1, 'no duplicate test after re-import');
    const t2 = store.getTest(r2.id);
    assert.strictEqual(t2.name, 'My renamed test'); assert.strictEqual(t2.notes, 'reflection');
    const q2b = t2.questions[1];
    assert.strictEqual(q2b.analysis.notes, 'Sign error while integrating.', 'notes kept');
    assert.strictEqual(q2b.analysis.attachments.length, 1, 'image kept');
    assert.strictEqual(t2.attempts.length, 3, 'attempts kept');
    assert.ok(fs.existsSync(store.resolveImage(t2.id, q2b.analysis.attachments[0].file)), 'image file moved');
    console.log('✓ re-import keeps notes and images');

    // Import without solutions: the option is on the import page, and the Solution section stays empty.
    {
      const js = (c) => win.webContents.executeJavaScript(c);
      await js(`location.hash = '#/import'`); await sleep(500);
      assert.strictEqual(await js(`document.getElementById('withsol').checked`), true, 'Load solutions ticked by default');
      fs.writeFileSync(path.join(out, 'import-options.png'), (await win.webContents.capturePage()).toPNG());
      const t0 = Date.now();
      const r3 = await importer.run('http://127.0.0.1:4567/solutions', { solutions: false });
      const t3 = store.getTest(r3.id);
      assert.strictEqual(t3.solutionsLoaded, false);
      assert.ok(t3.questions.every((q) => !q.images.solution.length && !(q.images.solutionShots || []).length), 'no solutions loaded');
      assert.strictEqual(t3.questions[1].analysis.notes, 'Sign error while integrating.', 'notes still kept');
      await js(`location.hash = '#/test/${r3.id}/q/2'`); await sleep(800);
      assert.strictEqual(await js(`document.querySelectorAll('#sol img').length`), 0, 'solution section empty');
      assert.ok(await js(`!!document.querySelector('#sol .sol-empty')`), 'says solutions were not loaded');
      fs.writeFileSync(path.join(out, 'question-no-solution.png'), (await win.webContents.capturePage()).toPNG());
      console.log(`✓ import without solutions works (${Math.round((Date.now() - t0) / 1000)}s)`);
    }
    await typedChecks({ importer, store, win, out });
    console.log('Screenshots in', out);
  } catch (e) {
    console.error('✗ E2E FAILED:', e);
    code = 1;
  } finally {
    server.close();
    app.exit(code);
  }
};
