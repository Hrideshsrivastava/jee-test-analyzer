# JEE Test Analyzer

A desktop app for JEE students to analyse their online test papers question by question.

Paste the link to a test's **Solutions** page. The app opens it, clicks through every question,
and saves the question image, the solution image, your answer, the correct answer, the
status (correct / incorrect / skipped), marks, time and topic **on your computer**. Then you
go through each question and record what went wrong.

- **One question at a time.** Each question is shown on its own, with your answer next to the correct one. The solution stays hidden until you press **S**, so you can try the question again first.
- **Your own images per question:** paste screenshots with Ctrl+V, drag in photos of your rough work, or pick image files. Each image gets its own note, and you can click it to view full size.
- **What went wrong:** mistake types (concept gap, silly mistake, calculation error, time pressure, …), how sure you were, difficulty, tags, free-text notes, a key takeaway, a "revisit" star, and whether you re-solved it on your own.
- **Test overview:** score, accuracy, time spent, a subject-wise table, why marks were lost, and your weakest chapters.
- **Revision bank:** every question from every test, filtered by subject, status, mistake type, tag, or the revisit star, plus a text search.
- **Local and private:** everything stays in a folder on your computer. You can export and import a backup file to move it to another computer.

Built with Electron. The interface is plain HTML, CSS and JavaScript with no framework.

---

## For students: install it

Download the installer for your computer from the project's **Releases** / **Actions → Build installers** artifacts:

| Computer | File | What happens |
|---|---|---|
| Windows | `JEE Test Analyzer Setup x.y.z.exe` | Installs and puts a **desktop shortcut** + Start-menu entry |
| macOS | `JEE Test Analyzer-x.y.z.dmg` | Drag to Applications |
| Linux | `.AppImage` or `.deb` | Run the AppImage or install the deb |

Double-click **JEE Test Analyzer**. No servers or terminals are needed.

> The app isn't code-signed, so Windows SmartScreen may say "unknown publisher". Click **More info → Run anyway**.
> On macOS, right-click the app and choose **Open** the first time.

## Run from the source code (with a desktop shortcut)

Needs [Node.js](https://nodejs.org) 24 (see `.nvmrc`).

```bash
npm install
```

```bash
npm run shortcut
```

`npm run shortcut` puts a **JEE Test Analyzer** shortcut on your desktop that opens the app directly, without a terminal window. Or run `npm start`.

## Importing a test

1. On the test website, open the test's **Solutions** page and copy the address from the browser.
2. In the app, click **+ Import test**, paste the link, and click **Start import**.
3. A browser window opens. **The first time, log in there**; the app remembers the login. If you land on a different page, go to the test's Solutions page in that window.
4. Once the questions show, the app clicks through every question on its own. Leave the window open until the progress bar finishes. A 75-question test takes about 1–2 minutes.
5. You land on the test overview. Click **Start analysis**.

Subjects (Physics/Chemistry/Maths) and chapters are read from the data the test page loads. If they
aren't found, use **Assign subjects** on the overview. It has presets such as "JEE Main (25 each)" and
custom number ranges.

### Keyboard shortcuts on a question

| Key | Action |
|---|---|
| ← / → | Previous / next question (follows the filter chosen on the overview) |
| S | Show / hide the solution |

## Where is my data?

**Settings → Your data** shows the folder and has **Export backup** / **Import backup** buttons.
The default locations are:

- Windows: `%APPDATA%\JEE Test Analyzer\data`
- macOS: `~/Library/Application Support/JEE Test Analyzer/data`
- Linux: `~/.config/JEE Test Analyzer/data`

Set the `JTA_DATA_DIR` environment variable to use another folder (for example a USB stick).

---

## For developers

```
src/
  main/main.js         app window, local image protocol (jta://), IPC
  main/importer.js     opens the link in a logged-in window, clicks each question, saves it
  main/subjects.js     finds subject/chapter/topic in the JSON the test page loads
  main/store.js        JSON + image file storage, backup export/import
  main/preload.js      safe bridge between the UI and the main process
  scraper/page-reader.js   runs inside the test page: reads the DOM, clicks the chips
  ui/                  index.html, styles.css, app.js (plain JS, hash routing)
test/
  fixture/server.js    fake solutions page with the same structure as the real one
  e2e.js, run-e2e.js   imports the fixture in the real app, checks data, takes screenshots
scripts/create-shortcut.js
```

```bash
npm test
```

```bash
npm run fixture
```

`npm test` runs the end-to-end test (Linux needs `xvfb`); screenshots go to `test/output/`.
`npm run fixture` serves the fake page at http://localhost:4567/solutions so you can try an import without an account.

```bash
npm run dist
```

`npm run dist` builds an installer for the current OS into `dist/`. Building a Windows installer
from Linux needs Wine, so let the GitHub Actions workflow (`.github/workflows/build.yml`)
build all three: run it from the Actions tab, or push a tag like `v1.0.0`.

### If the test website changes its layout

All page-specific selectors are at the top of `src/scraper/page-reader.js`:

| What | Selector |
|---|---|
| Question list | `#solutionItem-N button[aria-label="Question N, Status"]` |
| Current question area | `#questionDescriptionSection` |
| Question / solution image | `img[alt^="Question"]`, `img[alt^="Solution"]` |
| Status, answers | `#solution-status-result`, `#solution-question-correct-answer-label`, `#solution-question-input-box` |
| Marks / type / topic | the rounded chips in the question header |

Each import also saves the page's own data to `<data>/debug/<test-id>-network.json`. That file
stays on your computer, and it's useful for improving subject/chapter detection.
