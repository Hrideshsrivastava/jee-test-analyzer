# JEE Test Analyzer

A desktop app for JEE students to analyse their online test papers question by question.

Paste the link to a test's **Solutions** page. The app opens it, clicks through every question,
and saves the question image, your answer, the correct answer, the status
(correct / incorrect / skipped), marks, time and topic **on your computer**. Then you go
through each question and record what went wrong.

The solution is imported with each question. The app gives every question up to 15 seconds for its
solution to load (it moves on as soon as it's there), scrolls to it and opens a "View solution"
toggle if there is one. If the page never shows it, the solution image is taken from the page's
own data; a solution written as text or formulas is saved as a screenshot. Tests whose questions are typed
instead of images work too: each question with its options, and its whole solution, is saved as a picture. Press **S** on a
question to show or hide it. Untick **Load solutions** on the import page for a faster import;
the Solution section then stays empty.

- **One question at a time.** Each question is shown on its own, with what you marked next to the correct answer. A wrong answer is highlighted in red, and for option questions the options A–D show which one you picked and which one was right.
- **Attempts (timed retakes):** open a test and click **▶ New attempt**, choose how long (3 hours by default), and retake the paper on the same question page with a countdown on top. The app stays full screen until the time ends or you press **End attempt** (system keys such as Ctrl+Alt+Del always work, and the clock keeps running if you close or restart the app). The question list stays pinned on the right (**📌 Unpin** hides it). Mark answers with the buttons or the keys **A**–**D** (**1**–**4** when the options are numbered). The correct answer and solution stay hidden until you press **S**; what you marked before stays hidden until you press **M**.
- **Progress across attempts:** the original test is Attempt 1. A question counts as done once it was right in any attempt, and is counted once, so 5 right in the test and 2 more in the next attempt show as 7. The list of attempts shows only how many questions you analysed in each one (marked an answer, opened the solution, or wrote an analysis). Each attempt's own page has its marks and every question coloured by result; **Combined** shows where you stand overall. Marks use the paper's own marking (+4 / −1 if it can't be read from the test).
- **Arrange the question page your way:** on a wide window the question, the solution and *My screenshots & images* are panels. Drag one by its title bar and drop it at an edge or corner to snap it there (the other two fill the rest), or drop it on another panel to swap them. Drag any edge, or the gap between two panels, to resize; double-click a title bar to fill the space. **▦ Layout** has ready-made arrangements. Your layout stays the same on every question and after restarting until you change it.
- **Question drawer:** on a question page, move the mouse to the right edge (or press Q) and a panel slides in with every question number coloured by status. Filter by subject, chapter, topic, difficulty and status (All / Correct / Incorrect / Skipped / Review, with counts); Prev/Next then walk only through those questions.
- **Your own images per question:** paste screenshots with Ctrl+V, drag in photos of your rough work, or pick image files. Each image gets its own note, and you can click it to view full size.
- **Copy any image:** right-click a question image or one of your own images and choose **Copy image** to paste it into notes, WhatsApp or a doc, or **Save image as…** to save it.
- **What went wrong:** mistake types (concept gap, silly mistake, calculation error, time pressure, …), how sure you were, difficulty, tags, free-text notes, a key takeaway, a "revisit" star, and whether you re-solved it on your own.
- **Test overview:** score, accuracy, time spent, a subject-wise table, why marks were lost, and your weakest chapters.
- **Revision bank:** every question from every test, filtered by subject, status, difficulty (your own Easy/Medium/Hard rating), mistake type, tag, or the revisit star, plus a text search.
- **Local and private:** everything stays in a folder on your computer. You can export and import a backup file to move it to another computer.

Built with Electron. The interface is plain HTML, CSS and JavaScript with no framework.

---

## For students: install it

Download the installer for your computer from the
[latest release](https://github.com/Hrideshsrivastava/jee-test-analyzer/releases/latest):

| Computer | File | What happens |
|---|---|---|
| Windows | `JEE-Test-Analyzer-Setup-x.y.z.exe` | Installs and puts a **desktop shortcut** + Start-menu entry. **Updates itself.** |
| macOS | `JEE-Test-Analyzer-x.y.z-*.dmg` | Drag to Applications. Update by downloading the new version. |
| Linux | `.AppImage` (updates itself) or `.deb` | Run the AppImage or install the deb |

Double-click **JEE Test Analyzer**. No servers or terminals are needed.

### Updates

On Windows and with the Linux AppImage, the app checks for a new version when it starts and every
few hours, and downloads it in the background. When it's ready, a bar at the top says
**Restart now**. If you just close the app, the update installs then. Your tests, notes and
images are never touched. **Settings → About & updates** shows your version and has a
**Check for updates** button.

> Version 1.x had no auto-update. If you have 1.x, install 2.0.0 once by hand; updates are automatic from then on.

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
| ← / → | Previous / next question (follows the filter chosen on the overview or in the question drawer) |
| Q | Open / close the question drawer |
| Esc | Close the question drawer |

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
  main/main.js         app window, local image protocol (jta://), right-click menu, IPC
  main/updater.js      automatic updates from GitHub Releases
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
`npm run fixture` serves the fake page at http://localhost:4567/solutions (or `/typed`, with typed questions and formulas) so you can try an import without an account.

```bash
npm run dist
```

`npm run dist` builds an installer for the current OS into `dist/`. Building a Windows installer
from Linux needs Wine, so let the GitHub Actions workflow (`.github/workflows/build.yml`)
build all three.

### Releasing an update

1. Raise `version` in `package.json` (e.g. `2.0.0` → `2.0.1`).
2. Commit and push to `main`.

On every push the workflow runs the tests. When the version in `package.json` has no release
yet, it also builds Windows, macOS and Linux and publishes a GitHub Release `v<version>` with all
installers and the `latest*.yml` update files (it creates the tag itself). Installed apps pick it
up within a few hours, or immediately with **Check for updates**. Pushes that don't change the
version only run the tests.

Running the workflow by hand from the Actions tab always builds the installers as downloadable
artifacts.

### If the test website changes its layout

All page-specific selectors are at the top of `src/scraper/page-reader.js`:

| What | Selector |
|---|---|
| Question list | `#solutionItem-N button[aria-label="Question N, Status"]` |
| Current question area | `#questionDescriptionSection` |
| Question / solution image | `img[alt^="Question"]`, `img[alt^="Solution"]` |
| Typed questions and solutions | `[class*="htmlContent"]`, options `#solution-question-option-N` |
| Status, answers | `#solution-status-result`, `#solution-question-correct-answer-label`, `#solution-question-input-box` |
| Marks / type / topic | the rounded chips in the question header |

Each import also saves the page's own data to `<data>/debug/<test-id>-network.json`. That file
stays on your computer, and it's useful for improving subject/chapter detection.
