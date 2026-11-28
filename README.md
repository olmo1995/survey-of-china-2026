# Survey of China — Study Hub (Fall 2026)

A static study website for the course **Survey of China (Fall 2026)**, built from the official
*Study Guide 2026 Fall* (88 slides) and the course lecture decks. The question bank covers all
**69 exam key points** across **12 units** and **8 question types**.

**424 questions** · 146 multiple choice · 102 true/false · 62 fill-in-the-blank · 37 essay ·
32 term definitions · 21 matching · 15 classification · 9 ordering.

No framework, no build step, no server. `index.html` + plain files.

---

## 1. Open it on this computer

Double-click **`index.html`**.

That's it — everything works offline, straight from the file system.

Works on desktop and mobile browsers. Progress is saved per-browser (`localStorage`).

---

## 2. Publish it on GitHub Pages

### Option A — brand-new repository (recommended)

1. On GitHub: **New repository** → name it e.g. `survey-of-china-2026` → **Public** → *Create*.
2. Upload the files (two ways, pick one):

   **A1 — from this PC, with git** (open PowerShell in `D:\surveyofChina\site`):

   ```powershell
   git init
   git add .
   git commit -m "Survey of China Fall 2026 study hub"
   git branch -M main
   git remote add origin https://github.com/<YOUR-USER>/survey-of-china-2026.git
   git push -u origin main
   ```

   **A2 — from the browser:** on the empty repo click **Add file → Upload files**, then drag the
   *contents* of the `site` folder (`index.html`, `assets/`, `data/`, this README) into the page and
   press **Commit changes**.

3. In the repository: **Settings → Pages** → *Build and deployment* → Source: **Deploy from a branch**
   → Branch: **main** / folder **/(root)** → **Save**.
4. Wait 1–2 minutes. Your site is live at:

   ```
   https://<YOUR-USER>.github.io/survey-of-china-2026/
   ```

### Option B — update your existing repository

If you want to keep the same URL (`https://olmo1995.github.io/survey-of-china-study/`), copy the contents
of this `site` folder over the repository root (replacing `index.html` and `questions.js`), commit and push.
GitHub Pages redeploys automatically.

---

## 3. What is inside

```
index.html            app shell (loads everything below)
assets/styles.css     dark / light theme, China-red identity
assets/app.js         quiz engine: 8 modes, mock exam, progress, key points
data/meta.js          12 units, 69 key points, exam blueprint
data/unit-01..12.js   the question bank, one file per unit
```

### Question types

| Type | What it trains | Exam section |
|---|---|---|
| `mc` | Multiple choice, 4 options | I (20 × 2 pts) |
| `tf` | True / false | II (10 × 2 pts) |
| `def` | Term definition, self-check | III (2 of 4 × 5 pts) |
| `exp` | Essay / long answer, self-check | IV (3 of 6 × 10 pts) |
| `fill` | Fill in the blank | extra |
| `match` | Matching pairs | extra |
| `order` | Ordering / chronology | extra |
| `cat` | Classification | extra |

### Adding or editing questions

Append an object to the right `data/unit-XX.js` file and reload the page. Schema:

```js
{ id: "U07-MC-21", type: "mc", kp: 48, ref: "Study Guide, slides 46-48",
  q: "…question…",
  options: ["A", "B", "C", "D"], answer: 1,
  exp: "…why…" }
```

Every item needs `id`, `type`, `kp` (1–69), `ref` (source). Check your edits with the validator in the
working folder (`node ../_analysis/validate_unit.js data/unit-07.js`) — it is a development tool and is not
needed by the site itself.

---

## 4. Study features

- **Practice** — pick a question type (or the mixed drill), filter by unit and by source
  (*All sources* = 424 items · *Study Guide only* = 232 items), choose a session length.
  Instant feedback with the source key point on every question.
- **Mock exam** — generates a paper with the real blueprint (20 MCQ · 10 T/F · 4 terms choose 2 ·
  6 essays choose 3), 90-minute timer, instant grading of the objective sections and model answers for
  the written ones.
- **Key points** — all 69 key points with a summary and a one-click drill for each.
- **Progress** — accuracy by type, missed-answer list, reset.

---

## 5. Content rules

Every question is written from the course material only (Study Guide 2026 Fall + lecture decks), and
carries a `ref` pointing to the key point and slides it comes from. Nothing is invented: where a lecture
deck or the Study Guide does not state a fact, no question was written about it.

Chinese terms keep their characters and pinyin, e.g. `Ren (仁, benevolence)`, because the exam paper uses them.
