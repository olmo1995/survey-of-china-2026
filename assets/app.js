/* ==========================================================================
   Survey of China · Study Hub — application engine
   No dependencies. Works from file:// and GitHub Pages.
   ========================================================================== */
(function () {
  "use strict";

  var META = window.SOC_META || { units: [], kps: [], exam: {} };
  var Q = (window.SOCQ || []).slice();
  var STORE_KEY = "soc26.v1";

  /* Deterministic per-question option shuffling: keeps the authored content but removes
     answer-position bias (e.g. too many "A"). Stable across reloads because the seed is the id. */
  function hashStr(s) {
    var h = 2166136261;
    for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  Q.forEach(function (q) {
    if (q.type !== "mc" || !Array.isArray(q.options) || q.options.length !== 4) return;
    var rnd = mulberry32(hashStr(String(q.id)));
    var idx = [0, 1, 2, 3];
    for (var i = 3; i > 0; i--) {
      var j = Math.floor(rnd() * (i + 1));
      var t = idx[i]; idx[i] = idx[j]; idx[j] = t;
    }
    q.options = idx.map(function (k) { return q.options[k]; });
    q.answer = idx.indexOf(q.answer);
  });

  /* ---------------------------------------------------------------- state */
  var store = loadStore();
  var view = "practice";
  var session = null;      // {items:[], idx, answered, correct, mode, labels}
  var exam = null;         // {paper, start, end, mins, submitted}
  var practiceFilter = { unit: 0, source: "all" }; // unit 0 = all; source: all | guide
  var pendingExam = false;

  /* ---------------------------------------------------------------- types */
  var TYPES = {
    mc:    { name: "Multiple choice",      icon: "🅰",  desc: "Four options, one correct answer. The format of section I of the exam." },
    tf:    { name: "True or false",        icon: "✓✗", desc: "Judge the statement. The format of section II of the exam." },
    def:   { name: "Term definitions",     icon: "📖", desc: "Write the definition, then reveal the model answer. Section III." },
    exp:   { name: "Essay & explanations", icon: "✍",  desc: "Draft the essay, then reveal the key points. Section IV." },
    fill:  { name: "Fill in the blank",    icon: "▭",  desc: "Type the missing name, date or figure." },
    match: { name: "Matching",             icon: "🔗", desc: "Link each item on the left to the right partner." },
    order: { name: "Ordering",             icon: "🔢", desc: "Rebuild the correct sequence: dynasties, reforms, cycles." },
    cat:   { name: "Classification",       icon: "🗂", desc: "Put every item into the right group." }
  };
  var SELF_GRADED = { def: 1, exp: 1 };

  /* ------------------------------------------------------------- helpers */
  function $(s, r) { return (r || document).querySelector(s); }
  function $$(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }
  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }
  function shuffle(a) {
    a = a.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }
  function unitOf(n) {
    for (var i = 0; i < META.units.length; i++) if (META.units[i].kps.indexOf(n) >= 0) return META.units[i];
    return { id: 0, title: "Other", short: "Other" };
  }
  function unitById(id) { return META.units.filter(function (u) { return u.id === id; })[0] || null; }
  function kpOf(n) { return META.kps.filter(function (k) { return k.n === n; })[0] || null; }
  function qById(id) { return Q.filter(function (q) { return q.id === id; })[0] || null; }
  function shortTitle(t) {
    if (!t) return "";
    var s = String(t).split(/[(（?:—]/)[0].replace(/\s+/g, " ").trim();
    s = s.replace(/[?,.;]+$/, "");
    if (s.length > 44) {
      s = s.slice(0, 44);
      s = s.slice(0, s.lastIndexOf(" ") > 20 ? s.lastIndexOf(" ") : 44) + "…";
    }
    return s;
  }
  function cleanTitle(t) {
    return String(t == null ? "" : t).replace(/\s+/g, " ").replace(/\(\s+/g, "(").replace(/\s+\)/g, ")").trim();
  }
  function kpLabel(q) {
    var k = kpOf(q.kp);
    return "Key point " + q.kp + (k ? " · " + shortTitle(k.title) : "");
  }
  function pct(a, b) { return b ? Math.round(100 * a / b) : 0; }

  /* ------------------------------------------------------------- storage */
  function loadStore() {
    try {
      var raw = localStorage.getItem(STORE_KEY);
      if (raw) {
        var s = JSON.parse(raw);
        s.answers = s.answers || {};
        s.exams = s.exams || [];
        return s;
      }
    } catch (e) { /* ignore */ }
    return { answers: {}, exams: [], theme: "dark" };
  }
  function saveStore() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(store)); } catch (e) { /* ignore */ }
  }
  function record(id, ok) {
    store.answers[id] = ok ? 1 : 0;
    saveStore();
  }

  /* -------------------------------------------------------------- theme */
  function applyTheme() {
    document.documentElement.setAttribute("data-theme", store.theme === "light" ? "light" : "dark");
  }

  /* --------------------------------------------------------------- views */
  function go(v) {
    view = v;
    session = null;
    $$("#tabs .tab").forEach(function (t) { t.classList.toggle("active", t.dataset.view === v); });
    render();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function render() {
    var v = $("#view");
    if (view === "practice") v.innerHTML = session ? renderSession() : renderPracticeHome();
    else if (view === "exam") v.innerHTML = renderExam();
    else if (view === "guide") v.innerHTML = renderGuide();
    else if (view === "progress") v.innerHTML = renderProgress();
    document.body.classList.toggle("exam-mode", view === "exam" && !!exam && !exam.submitted);
    wire();
  }

  /* ============================================================ PRACTICE */
  function sourceOk(q) {
    return practiceFilter.source !== "guide" || /study guide/i.test(String(q.ref || ""));
  }
  function countBy(type, unit) {
    return Q.filter(function (q) {
      return q.type === type && (!unit || unitOf(q.kp).id === unit) && sourceOk(q);
    }).length;
  }
  function renderPracticeHome() {
    var modes = Object.keys(TYPES).map(function (k) {
      var n = countBy(k, practiceFilter.unit);
      return '<button class="mode-card" data-mode="' + k + '">' +
        '<span class="mc-top"><span class="mc-ico">' + TYPES[k].icon + '</span>' +
        '<span class="mc-name">' + esc(TYPES[k].name) + '</span></span>' +
        '<span class="mc-desc">' + esc(TYPES[k].desc) + '</span>' +
        '<span class="mc-count">' + n + ' question' + (n === 1 ? "" : "s") + ' available</span></button>';
    }).join("");

    var total = Q.filter(function (q) { return (!practiceFilter.unit || unitOf(q.kp).id === practiceFilter.unit) && sourceOk(q); }).length;

    var chips = '<button class="chip' + (practiceFilter.unit === 0 ? " active" : "") + '" data-unit="0">All units</button>' +
      META.units.map(function (u) {
        return '<button class="chip' + (practiceFilter.unit === u.id ? " active" : "") + '" data-unit="' + u.id + '">' +
          esc(u.short || u.title) + '</button>';
      }).join("");

    var seen = Object.keys(store.answers).length;
    var ok = Object.keys(store.answers).filter(function (k) { return store.answers[k]; }).length;

    return '' +
      '<div class="page-head"><span class="eyebrow">Practice</span>' +
      '<h1>Train for the exam</h1>' +
      '<p>' + Q.length + ' questions across ' + META.kps.length + ' key points and ' + META.units.length + ' units. ' +
      'Pick a question type, or mix everything.</p></div>' +
      (seen ? '<div class="meta-row"><span>Overall accuracy</span><span class="dot"></span><span class="score">' +
        pct(ok, seen) + '%</span><span class="dot"></span><span>' + seen + ' of ' + Q.length + ' answered once</span></div>' +
        '<div class="bar" style="margin-bottom:18px"><i style="width:' + pct(seen, Q.length) + '%"></i></div>' : "") +
      '<div class="section-title"><h2>Question type</h2><span class="hint">' + total + ' in scope</span></div>' +
      '<div class="mode-grid">' +
      '<button class="mode-card mixed" data-mode="mixed">' +
      '<span class="mc-top"><span class="mc-ico">🎲</span><span class="mc-name">Mixed drill</span></span>' +
      '<span class="mc-desc">Random questions of every type — the closest thing to the real paper.</span>' +
      '<span class="mc-count">' + total + ' questions available</span></button>' + modes + '</div>' +
      '<div class="section-title"><h2>Filter by unit</h2></div>' +
      '<div class="chips">' + chips + '</div>' +
      '<div class="section-title"><h2>Source</h2><span class="hint">deck-based items fill the key points the Study Guide only lists</span></div>' +
      '<div class="chips">' +
      '<button class="chip' + (practiceFilter.source !== "guide" ? " active" : "") + '" data-src="all">All sources · ' + Q.length + '</button>' +
      '<button class="chip' + (practiceFilter.source === "guide" ? " active" : "") + '" data-src="guide">Study Guide only · ' +
      Q.filter(function (q) { return /study guide/i.test(String(q.ref || "")); }).length + '</button></div>' +
      '<div class="section-title"><h2>Session length</h2></div>' +
      '<div class="field" style="max-width:260px"><select id="size-select">' +
      '<option value="10">10 questions</option><option value="20" selected>20 questions</option>' +
      '<option value="30">30 questions</option><option value="50">50 questions</option>' +
      '<option value="0">All available</option></select></div>';
  }

  function startSession(opts) {
    var pool = Q.filter(function (q) {
      if (opts.type && opts.type !== "mixed" && q.type !== opts.type) return false;
      if (opts.unit && unitOf(q.kp).id !== opts.unit) return false;
      if (opts.kp && q.kp !== opts.kp) return false;
      if (!sourceOk(q)) return false;
      return true;
    });
    if (!pool.length) { alert("No questions match that filter yet."); return; }
    pool = shuffle(pool);
    if (opts.size) pool = pool.slice(0, opts.size);
    session = { items: pool, idx: 0, correct: 0, answered: 0, done: 0, mode: opts.type || "mixed", graded: [] };
    view = "practice";
    $$("#tabs .tab").forEach(function (t) { t.classList.toggle("active", t.dataset.view === "practice"); });
    render();
    window.scrollTo({ top: 0 });
  }

  function renderSession() {
    var q = session.items[session.idx];
    if (!q) return renderSessionSummary();
    return '<div class="meta-row"><span>' + esc(TYPES[session.mode] ? TYPES[session.mode].name : "Mixed drill") + '</span>' +
      '<span class="dot"></span><span>Question ' + (session.idx + 1) + ' of ' + session.items.length + '</span>' +
      '<span class="dot"></span><span class="score">' + (session.answered ? pct(session.correct, session.answered) + "%" : "—") + '</span></div>' +
      '<div class="bar" style="margin-bottom:16px"><i style="width:' + (100 * session.idx / session.items.length) + '%"></i></div>' +
      renderQuestion(q, false) +
      '<div class="btn-row" style="margin-top:16px">' +
      '<button class="btn ghost" id="session-end">End practice</button></div>';
  }

  function renderSessionSummary() {
    var acc = pct(session.correct, session.answered);
    var items = session.items.map(function (q) {
      return '<li><span class="badge soft">' + esc(TYPES[q.type] ? TYPES[q.type].name : q.type) + '</span>' +
        '<span class="rl-q">' + esc(q.q || q.term || q.prompt || "") + '</span></li>';
    }).join("");
    return '<div class="page-head"><span class="eyebrow">Session complete</span><h1>' +
      session.answered + ' answered · ' + session.correct + ' correct</h1>' +
      '<p>Accuracy ' + acc + '% across ' + session.items.length + ' questions.</p></div>' +
      '<div class="stat-grid">' +
      '<div class="stat"><b>' + session.items.length + '</b><span>Questions</span></div>' +
      '<div class="stat good"><b>' + session.correct + '</b><span>Correct</span></div>' +
      '<div class="stat bad"><b>' + (session.answered - session.correct) + '</b><span>Missed</span></div>' +
      '<div class="stat"><b>' + acc + '%</b><span>Accuracy</span></div></div>' +
      '<div class="btn-row" style="margin-top:18px"><button class="btn" id="again">Practise again</button>' +
      '<button class="btn ghost" id="back-home">Back to practice menu</button></div>' +
      '<div class="section-title"><h2>Questions in this session</h2></div><ul class="review-list">' + items + '</ul>';
  }

  /* -------------------------------------------------------- question view */
  function blankify(t) {
    return esc(t).replace(/_{2,}/g, '<span class="blank">＿＿＿＿</span>');
  }

  function renderQuestion(q, examMode) {
    var out = '<div class="qcard">';
    out += '<div class="q-top"><span class="badge">' + esc(TYPES[q.type] ? TYPES[q.type].name : q.type) + '</span>' +
      '<span class="badge soft">' + esc(kpLabel(q)) + '</span></div>';
    out += '<div class="q-body" data-qid="' + esc(q.id) + '" data-type="' + esc(q.type) + '">';
    out += innerQuestion(q);
    out += '</div></div>';
    return out;
  }

  function innerQuestion(q) {
    var h = "";
    switch (q.type) {
      case "mc":
        h += '<div class="q-text">' + blankify(q.q) + '</div><ul class="options">';
        q.options.forEach(function (o, i) {
          h += '<li><button class="opt" data-opt="' + i + '"><span class="key">' + "ABCD"[i] + '</span><span>' + esc(o) + '</span></button></li>';
        });
        h += '</ul>';
        break;
      case "tf":
        h += '<div class="q-text">' + blankify(q.q) + '</div><div class="tf-row">' +
          '<button class="btn" data-tf="1">True</button><button class="btn" data-tf="0">False</button></div>';
        break;
      case "fill":
        h += '<div class="q-text">' + blankify(q.q) + '</div>' +
          '<div class="field"><input type="text" id="fill-input" autocomplete="off" spellcheck="false" placeholder="Type the missing words…"></div>' +
          '<button class="btn" id="fill-check" style="margin-top:12px">Check answer</button>';
        break;
      case "def":
        h += '<div class="q-hint">Define the following term:</div>' +
          '<div class="q-text" style="color:var(--primary);font-size:1.35rem;font-weight:800">' + esc(q.term) + '</div>' +
          '<textarea id="def-input" placeholder="Draft your definition here before revealing the model answer…"></textarea>' +
          '<button class="btn" id="reveal" style="margin-top:12px">Reveal model definition</button>';
        break;
      case "exp":
        h += '<div class="q-hint">Essay question:</div><div class="q-text">' + esc(q.q) + '</div>' +
          '<textarea id="exp-input" placeholder="Draft your essay here, then reveal the key points…"></textarea>' +
          '<button class="btn" id="reveal" style="margin-top:12px">Reveal key points</button>';
        break;
      case "match":
        var rights = shuffle(q.pairs.map(function (p) { return p[1]; }));
        h += '<div class="q-hint">' + esc(q.prompt || "Match each item with the correct partner.") + '</div>';
        q.pairs.forEach(function (p, i) {
          h += '<div class="match-row" data-i="' + i + '"><span class="left">' + esc(p[0]) + '</span>' +
            '<select data-i="' + i + '"><option value="">— choose —</option>' +
            rights.map(function (r) { return '<option value="' + esc(r) + '">' + esc(r) + '</option>'; }).join("") +
            '</select></div>';
        });
        h += '<button class="btn" id="match-check" style="margin-top:12px">Check matches</button>';
        break;
      case "order":
        var pool = shuffle(q.items.map(function (it, i) { return { t: it, i: i }; }));
        h += '<div class="q-hint">' + esc(q.prompt || "Click the items in the correct order.") + '</div>' +
          '<div class="order-answer" id="order-answer"><span class="empty">Your order appears here…</span></div>' +
          '<div class="order-pool" id="order-pool">' +
          pool.map(function (o) { return '<button class="order-item" data-i="' + o.i + '">' + esc(o.t) + '</button>'; }).join("") +
          '</div><div class="btn-row" style="margin-top:12px"><button class="btn ghost small" id="order-undo">Undo</button>' +
          '<button class="btn" id="order-check">Check order</button></div>';
        break;
      case "cat":
        h += '<div class="q-hint">' + esc(q.prompt || "Assign every item to the correct group.") + '</div>';
        q.groups.forEach(function (g) {
          g.items.forEach(function (it) {
            h += '<div class="cat-row" data-item="' + esc(it) + '"><span class="left">' + esc(it) + '</span>' +
              '<select data-item="' + esc(it) + '"><option value="">— group —</option>' +
              q.groups.map(function (g2) { return '<option value="' + esc(g2.name) + '">' + esc(g2.name) + '</option>'; }).join("") +
              '</select></div>';
          });
        });
        h += '<button class="btn" id="cat-check" style="margin-top:12px">Check classification</button>';
        break;
    }
    return h;
  }

  /* --------------------------------------------------------- grading UI */
  function feedback(ok, text, src) {
    return '<div class="feedback ' + (ok ? "ok" : "bad") + '">' +
      '<span class="fb-title">' + (ok ? "✓ Correct" : "✗ Not quite") + '</span>' +
      (text ? '<p>' + text + '</p>' : "") +
      (src ? '<span class="src">Source: ' + esc(src) + '</span>' : "") + '</div>';
  }
  function afterAnswer(ok, html) {
    if (session) {
      session.answered++;
      if (ok) session.correct++;
    }
    var body = $(".q-body");
    body.insertAdjacentHTML("beforeend", html);
    var card = $(".qcard");
    if (card && !$("#next-q")) {
      card.insertAdjacentHTML("beforeend", '<div class="btn-row" style="margin-top:16px"><button class="btn" id="next-q">Next question →</button></div>');
    }
    $$(".opt", body).forEach(function (b) { b.disabled = true; });
    $$("[data-tf]", body).forEach(function (b) { b.disabled = true; });
    var fi = $("#fill-input"); if (fi) fi.disabled = true;
    var fc = $("#fill-check"); if (fc) fc.disabled = true;
    var mc = $("#match-check"); if (mc) mc.disabled = true;
    var oc = $("#order-check"); if (oc) oc.disabled = true;
    var cc = $("#cat-check"); if (cc) cc.disabled = true;
    var rv = $("#reveal"); if (rv) rv.disabled = true;
  }
  function nextQ() {
    if (!session) return;
    session.idx++;
    render();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function normalise(s) {
    return String(s).toLowerCase().replace(/[.,;:!?'"“”‘’()\[\]\s\-–—]/g, "");
  }
  function checkFill(q) {
    var v = $("#fill-input").value;
    if (!v.trim()) return;
    var alts = [q.answer].concat(q.alt || []);
    var ok = alts.some(function (a) { return normalise(a) === normalise(v); });
    record(q.id, ok);
    afterAnswer(ok, feedback(ok, '<strong>Answer:</strong> ' + esc(q.answer) +
      (q.exp ? '<br>' + esc(q.exp) : ""), q.ref));
  }

  function checkMatch(q) {
    var rows = $$(".match-row");
    var allOk = true, anyEmpty = false;
    rows.forEach(function (row, i) {
      var sel = row.querySelector("select");
      if (!sel.value) anyEmpty = true;
      var ok = sel.value === q.pairs[i][1];
      row.classList.add(ok ? "ok" : "bad");
      if (!ok) allOk = false;
      sel.disabled = true;
    });
    if (anyEmpty) { rows.forEach(function (r) { r.classList.remove("ok", "bad"); }); alert("Choose a partner for every item first."); return; }
    record(q.id, allOk);
    var sol = q.pairs.map(function (p) { return esc(p[0]) + " → " + esc(p[1]); }).join("<br>");
    afterAnswer(allOk, feedback(allOk, '<strong>Correct pairs:</strong><br>' + sol + (q.exp ? "<br>" + esc(q.exp) : ""), q.ref));
  }

  function checkOrder(q, chosen) {
    var ok = chosen.length === q.items.length && chosen.every(function (v, i) { return v === i; });
    record(q.id, ok);
    afterAnswer(ok, feedback(ok, '<strong>Correct order:</strong><br>' + q.items.map(function (t, i) { return (i + 1) + ". " + esc(t); }).join("<br>"), q.ref));
  }

  function checkCat(q) {
    var rows = $$(".cat-row");
    var allOk = true, anyEmpty = false;
    rows.forEach(function (row) {
      var item = row.dataset.item, sel = row.querySelector("select");
      if (!sel.value) anyEmpty = true;
      var group = q.groups.filter(function (g) { return g.items.indexOf(item) >= 0; })[0];
      var ok = group && group.name === sel.value;
      row.classList.add(ok ? "ok" : "bad");
      if (!ok) allOk = false;
      sel.disabled = true;
    });
    if (anyEmpty) { rows.forEach(function (r) { r.classList.remove("ok", "bad"); }); alert("Assign every item to a group first."); return; }
    record(q.id, allOk);
    var sol = q.groups.map(function (g) { return "<strong>" + esc(g.name) + ":</strong> " + g.items.map(esc).join(", "); }).join("<br>");
    afterAnswer(allOk, feedback(allOk, sol, q.ref));
  }

  function revealSelf(q) {
    var txt, title;
    if (q.type === "def") {
      txt = esc(q.def) + (q.exp ? "<p>" + esc(q.exp) + "</p>" : "");
      title = "Model definition";
    } else {
      var pts = Array.isArray(q.ans) ? q.ans : [q.ans];
      txt = "<ul>" + pts.map(function (p) { return "<li>" + esc(p) + "</li>"; }).join("") + "</ul>";
      title = "Key points expected";
    }
    var body = $(".q-body");
    body.insertAdjacentHTML("beforeend",
      '<div class="reveal-box"><h4>' + title + '</h4>' + txt +
      '<span class="src">' + esc(kpLabel(q)) + " · " + esc(q.ref) + '</span></div>' +
      '<div class="q-hint" style="margin-top:14px">How did you do? Mark it honestly — it drives your progress.</div>' +
      '<div class="tf-row"><button class="btn" data-self="1">✓ I got it</button>' +
      '<button class="btn ghost" data-self="0">✗ Needs review</button></div>');
    var rv = $("#reveal"); if (rv) rv.disabled = true;
    $$("[data-self]", body).forEach(function (b) {
      b.addEventListener("click", function () {
        var ok = b.dataset.self === "1";
        record(q.id, ok);
        if (session) { session.answered++; if (ok) session.correct++; }
        $$("[data-self]", body).forEach(function (x) { x.disabled = true; });
        if (!$("#next-q")) {
          $(".qcard").insertAdjacentHTML("beforeend", '<div class="btn-row" style="margin-top:16px"><button class="btn" id="next-q">Next question →</button></div>');
        }
      });
    });
  }

  /* ================================================================ EXAM */
  function examBlueprint() {
    return META.exam || { mc: 20, tf: 10, def: 4, defPick: 2, exp: 6, expPick: 3, minutes: 90, defPts: 5, expPts: 10, objPts: 2 };
  }
  function renderExam() {
    if (exam && exam.submitted) return renderExamResult();
    if (exam && exam.paper) return renderExamPaper();
    var b = examBlueprint();
    var mcN = Math.min(b.mc, countBy("mc", 0)), tfN = Math.min(b.tf, countBy("tf", 0));
    var defN = Math.min(b.def, countBy("def", 0)), expN = Math.min(b.exp, countBy("exp", 0));
    var best = store.exams.length ? Math.max.apply(null, store.exams.map(function (e) { return e.score; })) : null;
    return '<div class="page-head"><span class="eyebrow">Mock exam</span><h1>Simulate the real paper</h1>' +
      '<p>Same structure as the official exam: objective sections are graded instantly, the written sections are self-graded against the model answers.</p></div>' +
      '<div class="card"><h2 style="margin-bottom:10px">Exam blueprint</h2>' +
      '<ul class="review-list">' +
      '<li><b>I. Multiple choice</b> — ' + mcN + ' questions × 2 points</li>' +
      '<li><b>II. True or false</b> — ' + tfN + ' questions × 2 points</li>' +
      '<li><b>III. Term definitions</b> — choose ' + b.defPick + ' of ' + defN + ' × 5 points each</li>' +
      '<li><b>IV. Essays</b> — choose ' + b.expPick + ' of ' + expN + ' × 10 points each</li></ul>' +
      '<p class="tiny muted" style="margin-top:10px">Suggested time: ' + b.minutes + ' minutes · total 100 points</p></div>' +
      (best !== null ? '<div class="card"><h3>Previous attempt: best score ' + best + ' / 100</h3>' +
        '<p class="tiny muted">' + store.exams.length + ' attempt(s) recorded on this device.</p></div>' : "") +
      '<div class="btn-row" style="margin-top:18px"><button class="btn" id="exam-start">Generate a new mock exam</button></div>';
  }

  function renderExamPaper() {
    var p = exam.paper, b = examBlueprint();
    var h = '<div class="page-head"><span class="eyebrow">Mock exam · in progress</span><h1>Survey of China — Fall 2026</h1>' +
      '<p>Answer the objective sections, then write the two definitions and three essays you choose.</p></div>';

    h += '<div class="sec-head"><h2>I. Multiple choice</h2><span>' + b.objPts + ' points each</span></div>';
    p.mc.forEach(function (q, i) { h += examItem(q, "mc-" + i, i + 1); });

    h += '<div class="sec-head"><h2>II. True or false</h2><span>' + b.objPts + ' points each</span></div>';
    p.tf.forEach(function (q, i) { h += examItem(q, "tf-" + i, b.mc + i + 1); });

    h += '<div class="sec-head"><h2>III. Term definitions</h2><span>choose ' + b.defPick + ' of ' + p.def.length + ' · 5 points each</span></div>';
    p.def.forEach(function (q, i) { h += examItem(q, "def-" + i, i + 1); });

    h += '<div class="sec-head"><h2>IV. Essays</h2><span>choose ' + b.expPick + ' of ' + p.exp.length + ' · 10 points each</span></div>';
    p.exp.forEach(function (q, i) { h += examItem(q, "exp-" + i, i + 1); });

    h += '<div class="exam-bar"><div class="exam-bar-inner">' +
      '<span class="timer" id="timer">--:--</span><span class="grow" id="exam-progress"></span>' +
      '<button class="btn small ghost" id="exam-abandon">Abandon</button>' +
      '<button class="btn small" id="exam-submit">Submit exam</button></div></div>';
    return h;
  }

  function examItem(q, key, num) {
    var h = '<div class="qitem" data-key="' + key + '">';
    h += '<div class="qnum">' + (key.indexOf("def") === 0 ? "Term " : key.indexOf("exp") === 0 ? "Essay " : "Question ") + num + '</div>';
    if (q.type === "mc") {
      h += '<div class="q-text">' + esc(q.q) + '</div><ul class="options">';
      q.options.forEach(function (o, i) {
        h += '<li><button class="opt" data-pick="' + i + '"><span class="key">' + "ABCD"[i] + '</span><span>' + esc(o) + '</span></button></li>';
      });
      h += '</ul>';
    } else if (q.type === "tf") {
      h += '<div class="q-text">' + esc(q.q) + '</div><div class="tf-row">' +
        '<button class="opt" data-pick="1" style="justify-content:center"><span>True</span></button>' +
        '<button class="opt" data-pick="0" style="justify-content:center"><span>False</span></button></div>';
    } else if (q.type === "def") {
      h += '<div class="q-text" style="color:var(--primary);font-weight:800">' + esc(q.term) + '</div>' +
        '<textarea placeholder="Write your definition…"></textarea>';
    } else {
      h += '<div class="q-text">' + esc(q.q) + '</div><textarea placeholder="Write your essay…"></textarea>';
    }
    return h + "</div>";
  }

  function startExam() {
    var b = examBlueprint();
    var paper = {
      mc: shuffle(Q.filter(function (q) { return q.type === "mc"; })).slice(0, b.mc),
      tf: shuffle(Q.filter(function (q) { return q.type === "tf"; })).slice(0, b.tf),
      def: shuffle(Q.filter(function (q) { return q.type === "def"; })).slice(0, b.def),
      exp: shuffle(Q.filter(function (q) { return q.type === "exp"; })).slice(0, b.exp)
    };
    exam = { paper: paper, start: Date.now(), mins: b.minutes, submitted: false, answers: {}, done: 0 };
    render();
    startTimer();
    window.scrollTo({ top: 0 });
  }

  var timerId = null;
  function startTimer() {
    if (timerId) clearInterval(timerId);
    function tick() {
      if (!exam || exam.submitted) return;
      var left = exam.mins * 60 - Math.floor((Date.now() - exam.start) / 1000);
      var t = $("#timer");
      if (!t) return;
      if (left < 0) left = 0;
      var m = Math.floor(left / 60), s = left % 60;
      t.textContent = (m < 10 ? "0" : "") + m + ":" + (s < 10 ? "0" : "") + s;
      t.classList.toggle("low", left < 300);
      if (left === 0) { clearInterval(timerId); submitExam(true); }
    }
    tick();
    timerId = setInterval(tick, 1000);
  }

  function submitExam(auto) {
    if (!exam || exam.submitted) return;
    if (!auto) {
      var answered = Object.keys(exam.answers).length;
      if (answered < 5 && !confirm("You have only " + answered + " answers. Submit anyway?")) return;
    }
    exam.submitted = true;
    if (timerId) clearInterval(timerId);
    var b = examBlueprint();
    var score = 0, detail = [];
    exam.paper.mc.concat(exam.paper.tf).forEach(function (q, i) {
      var ans = exam.answers[(q.type === "mc" ? "mc-" : "tf-") + i];
      var ok = ans !== undefined && String(ans) === String(q.type === "mc" ? q.answer : (q.a ? 1 : 0));
      score += ok ? b.objPts : 0;
      detail.push({ q: q, ok: ok });
    });
    store.exams = (store.exams || []).slice(-9);
    store.exams.push({ ts: Date.now(), score: score });
    saveStore();
    exam.autoScore = score;
    exam.detail = detail;
    render();
    window.scrollTo({ top: 0 });
  }

  function renderExamResult() {
    var b = examBlueprint(), p = exam.paper;
    var objTotal = (p.mc.length + p.tf.length) * b.objPts;
    var objScore = exam.autoScore || 0;
    var h = '<div class="page-head"><span class="eyebrow">Mock exam · results</span><h1>Objective score: ' + objScore + ' / ' + objTotal + '</h1>' +
      '<p>Now self-grade the written sections with the model answers below.</p></div>' +
      '<div class="stat-grid"><div class="stat good"><b>' + objScore + '</b><span>Section I + II</span></div>' +
      '<div class="stat"><b>' + (p.def.length * b.defPts + p.exp.length * b.expPts) + '</b><span>Available in III + IV</span></div>' +
      '<div class="stat"><b>' + b.minutes + ' min</b><span>Suggested time</span></div></div>';

    h += '<div class="sec-head"><h2>I + II · Objective review</h2><span>' + exam.detail.length + ' questions</span></div>';
    exam.detail.forEach(function (d, i) {
      h += '<div class="qitem"><div class="qnum">' + (i + 1) + ' · ' + (d.ok ? "✓ correct" : "✗ missed") + '</div>' +
        '<div class="q-text">' + esc(d.q.q) + '</div>' +
        '<div class="reveal-box"><h4>Answer</h4>' + esc(d.q.type === "mc" ? d.q.options[d.q.answer] : (d.q.a ? "True" : "False")) +
        (d.q.exp ? '<p>' + esc(d.q.exp) + '</p>' : "") + '</div></div>';
    });

    h += '<div class="sec-head"><h2>III · Term definitions</h2><span>self-grade</span></div>';
    p.def.forEach(function (q, i) {
      h += '<div class="qitem"><div class="qnum">Term ' + (i + 1) + ' · ' + esc(q.term) + '</div>' +
        '<div class="reveal-box"><h4>Model definition</h4>' + esc(q.def) + '</div></div>';
    });

    h += '<div class="sec-head"><h2>IV · Essays</h2><span>self-grade</span></div>';
    p.exp.forEach(function (q, i) {
      var pts = Array.isArray(q.ans) ? q.ans : [q.ans];
      h += '<div class="qitem"><div class="qnum">Essay ' + (i + 1) + '</div><div class="q-text">' + esc(q.q) + '</div>' +
        '<div class="reveal-box"><h4>Key points expected</h4><ul>' + pts.map(function (t) { return "<li>" + esc(t) + "</li>"; }).join("") + '</ul></div></div>';
    });

    h += '<div class="btn-row" style="margin-top:16px"><button class="btn" id="exam-retry">New mock exam</button>' +
      '<button class="btn ghost" id="back-home">Back to practice menu</button></div>';
    return h;
  }

  /* =============================================================== GUIDE */
  function renderGuide() {
    var totalKp = META.kps.length;
    var h = '<div class="page-head"><span class="eyebrow">Key points</span><h1>All ' + totalKp + ' exam key points</h1>' +
      '<p>Grouped into ' + META.units.length + ' units. Open one to read the summary, then drill exactly those questions.</p>' +
      '<div class="btn-row" style="margin-top:14px">' +
      '<a class="btn small ghost" href="study_guide.pdf" target="_blank" rel="noopener">📄 Open the Study Guide PDF (88 slides)</a>' +
      '</div></div>';
    META.units.forEach(function (u) {
      var kps = u.kps.map(kpOf).filter(Boolean);
      h += '<div class="kp-unit"><h3>' + esc(u.title) + ' <span class="n">' + kps.length + ' key points</span></h3>';
      kps.forEach(function (k) {
        var n = Q.filter(function (q) { return q.kp === k.n; }).length;
        var body = '';
        if (Array.isArray(k.summary)) {
          body += '<ul class="kp-list">' +
            k.summary.map(function (s) { return "<li>" + esc(s) + "</li>"; }).join("") + '</ul>';
        } else if (k.summary) {
          body += '<p class="kp-prose">' + esc(k.summary) + '</p>';
        } else {
          body += '<p class="muted">No summary yet.</p>';
        }
        if (Array.isArray(k.points) && k.points.length) {
          body += '<ul class="kp-list">' +
            k.points.map(function (s) { return "<li>" + esc(s) + "</li>"; }).join("") + '</ul>';
        }
        h += '<details class="kp"><summary><span class="kp-n">' + k.n + '</span><span>' + esc(cleanTitle(k.title)) + '</span></summary>' +
          '<div class="kp-body">' + body +
          (k.note ? '<p class="kp-note">' + esc(k.note) + '</p>' : '') +
          '<p class="src muted">' + esc(k.src || "") + ' · ' + n + ' questions available</p>' +
          (n ? '<button class="btn small ghost" data-kp="' + k.n + '">Practise these ' + n + ' questions</button>' : "") +
          '</div></details>';
      });
      h += '</div>';
    });
    return h;
  }

  /* ============================================================ PROGRESS */
  function renderProgress() {
    var ids = Object.keys(store.answers);
    var ok = ids.filter(function (k) { return store.answers[k]; }).length;
    var byType = {}, byUnit = {};
    ids.forEach(function (id) {
      var q = qById(id); if (!q) return;
      var t = byType[q.type] || (byType[q.type] = { n: 0, ok: 0 });
      t.n++; if (store.answers[id]) t.ok++;
      var u = byUnit[q.kp] || (byUnit[q.kp] = { n: 0, ok: 0 });
      u.n++; if (store.answers[id]) u.ok++;
    });
    var h = '<div class="page-head"><span class="eyebrow">Progress</span><h1>Your training record</h1>' +
      '<p>Saved on this device only (localStorage).</p></div>' +
      '<div class="stat-grid"><div class="stat"><b>' + ids.length + '</b><span>Answered</span></div>' +
      '<div class="stat good"><b>' + ok + '</b><span>Correct</span></div>' +
      '<div class="stat bad"><b>' + (ids.length - ok) + '</b><span>Missed</span></div>' +
      '<div class="stat"><b>' + pct(ok, ids.length) + '%</b><span>Accuracy</span></div></div>' +
      '<div class="section-title"><h2>By question type</h2></div><div class="card">';
    Object.keys(TYPES).forEach(function (k) {
      var t = byType[k];
      h += '<div class="meta-row" style="margin-bottom:10px"><span style="flex:0 0 150px">' + esc(TYPES[k].name) + '</span>' +
        '<span class="bar" style="flex:1 1 auto"><i style="width:' + (t ? pct(t.ok, t.n) : 0) + '%"></i></span>' +
        '<span class="score" style="flex:0 0 90px;text-align:right">' + (t ? t.ok + "/" + t.n : "—") + '</span></div>';
    });
    h += '</div><div class="section-title"><h2>Missed questions</h2><span class="hint">Review these first</span></div>';
    var wrong = ids.filter(function (id) { return !store.answers[id]; }).map(qById).filter(Boolean);
    if (!wrong.length) h += '<p class="muted tiny">Nothing missed yet — start practising.</p>';
    else {
      h += '<ul class="review-list">';
      wrong.slice(0, 40).forEach(function (q) {
        h += '<li><span class="badge soft">' + esc(TYPES[q.type].name) + '</span>' +
          '<span class="rl-q">' + esc(q.q || q.term || q.prompt || "") + '</span>' +
          '<button class="btn small ghost" data-drill="' + esc(q.id) + '">Drill this one</button></li>';
      });
      h += '</ul>';
    }
    h += '<div class="btn-row" style="margin-top:18px"><button class="btn ghost" id="reset-progress">Reset all progress</button></div>';
    return h;
  }

  /* ================================================================ wire */
  function wire() {
    var v = $("#view");

    $$("#tabs .tab").forEach(function (t) {
      t.onclick = function () { go(t.dataset.view); };
    });

    // practice home
    $$("[data-mode]", v).forEach(function (b) {
      b.onclick = function () {
        var size = parseInt(($("#size-select") || {}).value || "20", 10);
        startSession({ type: b.dataset.mode, unit: practiceFilter.unit, size: size });
      };
    });
    $$("[data-unit]", v).forEach(function (b) {
      b.onclick = function () {
        practiceFilter.unit = parseInt(b.dataset.unit, 10);
        render();
      };
    });
    $$("[data-src]", v).forEach(function (b) {
      b.onclick = function () {
        practiceFilter.source = b.dataset.src;
        render();
      };
    });

    // session navigation
    var end = $("#session-end"); if (end) end.onclick = function () { session = null; render(); };
    var again = $("#again"); if (again) again.onclick = function () { startSession({ type: session.mode, unit: practiceFilter.unit, size: session.items.length }); };
    var bh = $("#back-home"); if (bh) bh.onclick = function () { session = null; exam = null; go("practice"); };
    wireAnswers(v);

    // exam
    var es = $("#exam-start"); if (es) es.onclick = startExam;
    var ea = $("#exam-abandon"); if (ea) ea.onclick = function () { if (confirm("Abandon this exam?")) { exam = null; if (timerId) clearInterval(timerId); render(); } };
    var esub = $("#exam-submit"); if (esub) esub.onclick = function () { submitExam(false); };
    var er = $("#exam-retry"); if (er) er.onclick = function () { exam = null; render(); };
    $$("#view .qitem").forEach(function (item) {
      var key = item.dataset.key;
      var opts = $$(".opt", item);
      opts.forEach(function (o) {
        o.onclick = function () {
          if (!exam || exam.submitted) return;
          opts.forEach(function (x) { x.classList.remove("sel"); });
          o.classList.add("sel");
          exam.answers[key] = parseInt(o.dataset.pick, 10);
          updateExamProgress();
        };
      });
    });
    var ab = $$("#view .qitem textarea");
    // (answers for written sections are typed into the textarea; nothing to store)

    // guide
    $$("[data-kp]", v).forEach(function (b) {
      b.onclick = function () { startSession({ kp: parseInt(b.dataset.kp, 10), size: 0 }); };
    });

    // progress
    $$("[data-drill]", v).forEach(function (b) {
      b.onclick = function () {
        var q = qById(b.dataset.drill);
        if (!q) return;
        session = { items: [q], idx: 0, correct: 0, answered: 0, mode: q.type };
        go("practice");
      };
    });
    var rp = $("#reset-progress");
    if (rp) rp.onclick = function () {
      if (!confirm("Delete all saved answers and exam history on this device?")) return;
      store = { answers: {}, exams: [], theme: store.theme };
      saveStore(); render();
    };
  }

  function updateExamProgress() {
    if (!exam) return;
    var b = examBlueprint();
    var n = Object.keys(exam.answers).length, total = exam.paper.mc.length + exam.paper.tf.length;
    var e = $("#exam-progress");
    if (e) e.textContent = n + " / " + total + " objective answers";
  }

  /* -------------------------------------------------- per-question wiring */
  function wireAnswers(root) {
    var body = $(".q-body", root);
    if (!body) return;
    var id = body.dataset.qid;
    var q = qById(id);
    if (!q) return;
    var answered = false;

    $$("[data-opt]", body).forEach(function (btn) {
      btn.onclick = function () {
        if (answered) return;
        var pick = parseInt(btn.dataset.opt, 10);
        var ok = pick === q.answer;
        $$("[data-opt]", body).forEach(function (b) {
          var i = parseInt(b.dataset.opt, 10);
          if (i === q.answer) b.classList.add("ok");
          else if (i === pick) b.classList.add("bad");
          else b.classList.add("dim");
        });
        answered = true;
        record(q.id, ok);
        afterAnswer(ok, feedback(ok, (q.exp ? esc(q.exp) : ""), "Key point " + q.kp + " · " + q.ref));
      };
    });

    $$("[data-tf]", body).forEach(function (btn) {
      btn.onclick = function () {
        if (answered) return;
        var pick = btn.dataset.tf === "1";
        var ok = pick === !!q.a;
        var other = $$("[data-tf]", body).filter(function (b) { return b !== btn; })[0];
        if (ok) { btn.style.borderColor = "var(--correct-border)"; btn.style.background = "var(--correct-bg)"; }
        else { btn.style.borderColor = "var(--incorrect-border)"; btn.style.background = "var(--incorrect-bg)"; }
        if (!ok && other) { other.style.borderColor = "var(--correct-border)"; other.style.background = "var(--correct-bg)"; }
        answered = true;
        record(q.id, ok);
        afterAnswer(ok, feedback(ok, esc(q.exp || ""), "Key point " + q.kp + " · " + q.ref));
      };
    });

    var fc = $("#fill-check", body);
    if (fc) {
      fc.onclick = function () { if (!answered) { answered = true; checkFill(q); } };
      var inp = $("#fill-input", body);
      inp.onkeydown = function (e) { if (e.key === "Enter") { e.preventDefault(); fc.click(); } };
    }

    var mc2 = $("#match-check", body);
    if (mc2) mc2.onclick = function () { if (!answered) { answered = true; checkMatch(q); } };

    var cc = $("#cat-check", body);
    if (cc) cc.onclick = function () { if (!answered) { answered = true; checkCat(q); } };

    // ordering
    var pool = $("#order-pool", body);
    if (pool) {
      var chosen = [];
      var ansBox = $("#order-answer", body);
      function paint() {
        if (!chosen.length) { ansBox.innerHTML = '<span class="empty">Your order appears here…</span>'; return; }
        ansBox.innerHTML = chosen.map(function (i, k) { return '<span class="pill">' + (k + 1) + ". " + esc(q.items[i]) + '</span>'; }).join("");
      }
      $$(".order-item", pool).forEach(function (b) {
        b.onclick = function () {
          if (answered) return;
          chosen.push(parseInt(b.dataset.i, 10));
          b.classList.add("used"); b.disabled = true;
          paint();
        };
      });
      var undo = $("#order-undo", body);
      if (undo) undo.onclick = function () {
        if (answered || !chosen.length) return;
        var i = chosen.pop();
        var btn = $$(".order-item", pool).filter(function (b) { return parseInt(b.dataset.i, 10) === i; })[0];
        if (btn) { btn.classList.remove("used"); btn.disabled = false; }
        paint();
      };
      var oc = $("#order-check", body);
      if (oc) oc.onclick = function () {
        if (answered) return;
        if (chosen.length !== q.items.length) { alert("Place all the items first."); return; }
        answered = true;
        checkOrder(q, chosen);
      };
    }

    var rv = $("#reveal", body);
    if (rv) rv.onclick = function () { revealSelf(q); };

    var nq = $("#next-q", body.parentNode);
    var nextBtn = $("#next-q");
    if (nextBtn) nextBtn.onclick = nextQ;
  }

  /* deferred: wire Next buttons created dynamically */
  document.addEventListener("click", function (e) {
    if (e.target && e.target.id === "next-q") nextQ();
    if (e.target && e.target.id === "theme-btn") { /* handled below */ }
  });

  /* --------------------------------------------------------------- boot */
  (function pdfViewer() {
    var fab = $("#pdf-fab"), modal = $("#pdf-modal");
    if (!fab || !modal) return;
    var frame = modal.querySelector("iframe");
    function open() {
      var isMobile = window.matchMedia("(max-width: 720px)").matches ||
        /iPhone|iPad|iPod|Android/i.test(navigator.userAgent || "");
      if (isMobile) { window.open("study_guide.pdf", "_blank"); return; }
      if (frame && frame.getAttribute("src") === "about:blank") frame.src = frame.dataset.src;
      modal.classList.add("open");
      document.body.style.overflow = "hidden";
    }
    function close() {
      modal.classList.remove("open");
      document.body.style.overflow = "";
    }
    fab.onclick = open;
    $("#pdf-close").onclick = close;
    modal.addEventListener("click", function (e) { if (e.target === modal) close(); });
    document.addEventListener("keydown", function (e) { if (e.key === "Escape") close(); });
  })();

  $("#theme-btn").onclick = function () {
    store.theme = store.theme === "light" ? "dark" : "light";
    saveStore(); applyTheme();
  };
  document.addEventListener("keydown", function (e) {
    if (!session || !$(".q-body")) return;
    var body = $(".q-body");
    if (e.key === "Enter" && $("#next-q")) { e.preventDefault(); nextQ(); return; }
    if (e.target && (e.target.tagName === "TEXTAREA" || e.target.tagName === "INPUT")) return;
    var idx = parseInt(e.key, 10);
    if (!isNaN(idx) && idx >= 1 && idx <= 4) {
      var btns = $$("[data-opt]", body);
      if (btns[idx - 1]) btns[idx - 1].click();
    }
  });

  applyTheme();
  render();
})();
