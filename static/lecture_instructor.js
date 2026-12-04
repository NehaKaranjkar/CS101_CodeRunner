"use strict";
/* lecture_instructor.js - instructor pages of the CS101 lecture system (only for the instructor's account;
   the server checks every request). Each page has its own address and the menu opens them in new tabs:
     #/instructor                 Lectures: Start / Close, password, add a topic, Mark as taught, Preview
     #/instructor/live/<session>  dashboard of one lecture: open questions, Final submit, bars, and (with
                                  "Details", off by default, for the instructor's own device) names
     #/instructor/attendance      Attendance: the sheet (+ CSV download), manual lectures included
     #/instructor/labs            Labs: online labs (Start with a deadline, Close, move the deadline, Restart)
     #/instructor/lab/<id>        one online lab instance: every student's best score (+ CSV download)
     #/instructor/project         Team project: open/close submissions, schedule, PDFs, rubric grading, contributions, release
     #/instructor/survey          Survey: release, deadline, submissions so far, CSV of all responses, preview of the form
     #/instructor/marks           Marks: the gradebook (items, categories, weighted total, attendance flags)
     #/instructor/student/<email> one student: their "My marks" page as they see it, and attendance details
     #/instructor/questions       Questions: the active lecture with "Open for students" and "Show answer"
     #/instructor/preview/<id>    any bundle with "Show answer"
   Uses the helpers of lecture.js (api, el, $, state, fresh, store, setBar, fmt, fmt1, questions, fullTitle,
   CFG, enterLive, renderLecture, showList, modal, openPdf). */

(() => {
  let timer = null;
  const newTab = (href, text, cls = "") => el("a", { class: "btn " + cls, href, target: "_blank", rel: "noopener", text: text + " ↗" });
  const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
  const DETAILS_KEY = "lec:details";       // per device: names on the dashboard (never on the projector)

  function nav(current) {
    const link = (href, text, key) => el("a", { href, class: current === key ? "on" : "", target: "_blank", rel: "noopener", text });
    return el("nav", { class: "inav" }, link("#/instructor", "Lectures", "home"), link("#/instructor/attendance", "Attendance", "att"),
      link("#/instructor/labs", "Labs", "labs"), link("#/instructor/project", "Team project", "project"), link("#/instructor/survey", "Survey", "survey"), link("#/instructor/marks", "Marks", "marks"),
      link("#/instructor/questions", "Questions", "questions"));
  }

  function pageStart(current) {
    state.lec = null;
    setBar();
    $("view").className = "view wide";
    $("view").replaceChildren(nav(current));
  }

  const act = async (path, body) => { try { const r = await api("POST", path, body); return r; } catch (e) { alert(e.message); return null; } };

  /* ---------------------------------------------------------------- lectures (home) */
  async function home(g) {
    pageStart("home");
    const ov = await api("GET", "/api/admin/overview");
    if (!fresh(g)) return;
    const view = $("view");
    const off = ov.offering;
    const nextNo = Math.max(ov.first_lec_no - 1, ...ov.sessions.map((s) => s.lec_no)) + 1;
    view.append(el("p", { class: "muted", text: off
      ? `${off.title} · ${ov.roster_size} students on the roster · next lecture will be Lec ${nextNo} · auto-close after ${ov.auto_close_minutes} min (can be changed)`
      : "No course offering set up yet (upload a roster)." }));
    const active = ov.sessions.find((s) => s.active);
    if (active) {
      const closeAt = whenInput(active.closes_at);
      view.append(el("section", { class: "activebox" },
        el("div", { class: "ab-title", text: `Now: Lec ${active.lec_no} · ${active.title}` }),
        el("div", { class: "ab-meta", text: `started ${active.start} · ${active.n_open} question${active.n_open === 1 ? "" : "s"} open · ${active.present} present so far`
          + (active.submit_open ? " · Final submit open" : "") + ` · closes by itself ${active.closes}` }),
        el("div", { class: "ab-pass" }, el("span", { text: "Password" }), el("b", { text: active.password })),
        el("div", { class: "actions" },
          newTab(`#/instructor/live/${active.id}`, "Open dashboard", "primary"),
          newTab("#/instructor/questions", "Questions"),
          el("button", { class: "danger", text: "Close lecture", onclick: () => closeLecture(active) })),
        el("div", { class: "actions" }, el("label", { class: "small" }, "Closes by itself at ", closeAt),
          el("button", { class: "small", text: "Change close time", onclick: async () => {
            const t = new Date(closeAt.value).getTime();
            if (confirm(`Lec ${active.lec_no} will stay open until ${new Date(t).toLocaleString()} (unless you close it earlier).`)
              && await act("/api/admin/close-at", { session: active.id, close_at: t })) route();
          } }))));
    }
    const rows = ov.bundles.map((b) => {
      const inActive = active && active.parts.some((p) => p.bundle === b.id);
      const held = b.sessions.map((s) => el("a", { class: "held", href: `#/instructor/live/${s.id}`, target: "_blank", rel: "noopener",
        text: `Lec ${s.lec_no} (${s.day} ${s.date}) · ${s.opened_here} q · ${s.present} present${s.active ? " · ACTIVE" : ""}` }));
      if (b.released) held.unshift(el("span", { class: "muted", text: "taught before the system" }));
      const acts = [];
      if (!active) acts.push(el("button", { class: "small primary", text: b.sessions.length ? "Start again" : "Start", onclick: () => startLecture(b, nextNo) }));
      else if (!inActive && !active.submit_open) acts.push(el("button", { class: "small primary", text: "Add to Lec " + active.lec_no, title: "Continue the running lecture with this topic",
        onclick: async () => { if (confirm(`Add ${fullTitle(b)} to Lec ${active.lec_no}?`) && await act("/api/admin/add-bundle", { session: active.id, bundle: b.id })) route(); } }));
      acts.push(el("button", { class: "small", text: b.released ? "Unmark taught" : "Mark as taught",
        title: "Taught before the system: show it to students as a past lecture (practice), without attendance",
        onclick: async () => { await api("POST", "/api/admin/release", { bundles: [b.id], released: !b.released }); route(); } }));
      acts.push(newTab(`#/instructor/preview/${encodeURIComponent(b.id)}`, "Preview", "small"));
      return el("tr", { class: inActive ? "rowactive" : "" },
        el("td", { class: "num", text: b.number || String(b.ord) }),
        el("td", {}, el("div", { class: "bt", text: b.title }),
          el("div", { class: "muted small", text: `${b.id} · ${b.n_questions} questions` + (b.covered && !b.released ? ` · ${b.covered} opened so far` : "") })),
        el("td", {}, held.length ? el("div", { class: "heldlist" }, held) : el("span", { class: "muted", text: "not yet" })),
        el("td", { class: "acts" }, acts));
    });
    view.append(el("h2", { text: "Lecture bundles" }),
      ov.bundles.length ? el("div", { class: "tablewrap" }, el("table", { class: "grid" },
        el("thead", {}, el("tr", {}, el("th", { text: "Topic" }), el("th", { text: "Bundle" }), el("th", { text: "Held" }), el("th", { text: "" }))),
        el("tbody", {}, rows))) : el("p", { class: "muted", text: "No bundles uploaded yet (tools/lecture_upload.py bundle ...)." }));

    // every lecture instance, with Delete for ones started by mistake
    const held = ov.sessions.slice().reverse();
    view.append(el("h2", { text: "Lectures held" }),
      held.length ? el("div", { class: "tablewrap" }, el("table", { class: "grid" },
        el("thead", {}, el("tr", {}, ["Lec", "Topics", "Date", "Start - close", "Questions", "Present", ""].map((h) => el("th", { text: h })))),
        el("tbody", {}, held.map((s) => el("tr", { class: s.active ? "rowactive" : "" },
          el("td", { class: "num", text: String(s.lec_no) }),
          el("td", { text: s.title }),
          el("td", { text: `${s.day} ${s.date}` }),
          el("td", { text: `${s.start} - ${s.close || "now (active)"}` }),
          el("td", { class: "num", text: String(s.n_open) }),
          el("td", { class: "num", text: String(s.present) }),
          el("td", { class: "acts" }, newTab(`#/instructor/live/${s.id}`, "Dashboard", "small"),
            el("button", { class: "small danger", text: "Delete", onclick: () => deleteLecture(s) })))))))
        : el("p", { class: "muted", text: "None yet." }));
  }

  async function deleteLecture(s) {
    if (!confirm(`Delete Lec ${s.lec_no} (${s.title}, ${s.day} ${s.date}, ${s.present} present)?\n\n`
      + "Its attendance, joins and results are removed for good. Use this only for a lecture started by mistake.")) return;
    if (await act("/api/admin/delete-session", { session: s.id })) route();
  }

  async function startLecture(b, nextNo) {
    if (!confirm(`Start Lec ${nextNo}: ${fullTitle(b)}?\n\nA password is generated; students can join with it. Questions open only when you open them.`)) return;
    const r = await act("/api/admin/start", { bundle: b.id });
    if (!r) return;
    route();
    window.open(`#/instructor/live/${r.session}`, "_blank", "noopener");
  }

  async function closeLecture(s) {
    if (!confirm(`Close Lec ${s.lec_no}: ${s.title}?\n\nResults after this are not recorded; the questions opened become practice for everyone.`)) return;
    if (await act("/api/admin/close", { session: s.id })) route();
  }

  /* ---------------------------------------------------------------- questions: the active lecture with answers */
  async function questionsPage(g) {
    const ov = await api("GET", "/api/admin/overview");
    if (!fresh(g)) return;
    const active = ov.sessions.find((s) => s.active);
    if (!active) return showList();
    await enterLive(active.password, g);
  }

  /* ---------------------------------------------------------------- live dashboard */
  async function live(sessionId, g) {
    pageStart("live");
    const holder = el("div");
    $("view").append(holder);
    const draw = async () => {
      let d;
      try { d = await api("GET", "/api/admin/live?session=" + sessionId); }
      catch (e) { if (fresh(g)) holder.replaceChildren(el("p", { class: "err", text: e.message })); return; }
      if (!fresh(g)) return;
      // keep the expanded lists expanded across refreshes
      const open = new Set([...holder.querySelectorAll("details[open]")].map((x) => x.dataset.key));
      holder.replaceChildren(...dashboard(d, draw));
      holder.querySelectorAll("details").forEach((x) => { if (open.has(x.dataset.key)) x.open = true; });
      clearTimeout(timer);
      if (d.session.active) timer = setTimeout(draw, 4000);
    };
    await draw();
  }

  function dashboard(d, redraw) {
    const s = d.session;
    const details = !!store.get(DETAILS_KEY, false);
    const elapsed = Math.max(0, Math.round(((s.closed_at || d.server_now) - s.started_at) / 60000));
    const frac = d.roster_size ? d.present / d.roster_size : 0;
    const presentTile = el("div", { class: "tile wide" }, el("div", { class: "t-label", text: "Present" }),
      el("div", { class: "t-value" }, `${d.present}`, el("span", { class: "t-of", text: ` / ${d.roster_size}` })),
      el("div", { class: "pbar", role: "img", "aria-label": `${Math.round(100 * frac)}% of the roster present`, title: `${Math.round(100 * frac)}% of the students on the roster` },
        el("span", { style: `width:${100 * frac}%` })),
      el("div", { class: "t-sub", text: `${Math.round(100 * frac)}% of the roster` + (d.guests_present ? ` · + ${plural(d.guests_present, "guest")}` : "") }));
    const post = (path, body) => async () => { if (await act(path, body)) redraw(); };
    const controls = s.active ? el("div", { class: "dh-acts" },
      s.submit_open ? null : el("button", { class: "primary", text: "Open next question", onclick: post("/api/admin/open-next", { session: s.id }) }),
      s.submit_open ? el("span", { class: "chip ok", text: `Final submit open since ${s.submit_opened}` })
        : el("button", { text: "Open Final submit", onclick: async () => {
          if (confirm("Open Final submit now?\n\nAfter this no more questions or topics can be opened in this lecture.")) await post("/api/admin/open-submit", { session: s.id })();
        } }),
      el("button", { class: "danger", text: "Close lecture", onclick: async () => {
        if (confirm(`Close Lec ${s.lec_no}?\n\nResults after this are not recorded.`) && await act("/api/admin/close", { session: s.id })) redraw();
      } })) : null;
    const head = el("section", { class: "dhead" },
      el("div", { class: "dh-left" },
        el("div", { class: "dh-title", text: s.title }),
        el("div", { class: "dh-lec" }, el("b", { text: `Lec ${s.lec_no}` }),
          s.other_lec_nos.length ? el("span", { class: "muted", text: ` · these topics also in Lec ${s.other_lec_nos.join(", ")}` }) : null),
        el("div", { class: "muted", text: `${s.date} · started ${s.start}${s.close ? ` · closed ${s.close}` : ""} · ${s.active ? `ACTIVE (closes by itself ${s.closes})` : "closed"}` })),
      el("div", { class: "tiles" },
        presentTile,
        tile("Joined", `${d.joined}`, d.guests.length ? `+ ${plural(d.guests.length, "guest")}` : "students"),
        tile("Open", `${s.n_open}`, "questions"),
        s.submit_open || d.submitted ? tile("Submitted", `${d.submitted}`, "students") : null,
        tile("Time", `${elapsed} min`, s.active ? "since start" : "lecture length")),
      controls);

    const toggle = el("label", { class: "toggle" }, el("input", { type: "checkbox", checked: details, onchange: (ev) => { store.set(DETAILS_KEY, ev.target.checked); redraw(); } }), "Details");
    const legend = el("div", { class: "legend" }, el("span", {}, el("i", { class: "sw right" }), "✓ right"),
      el("span", {}, el("i", { class: "sw wrong" }), "✗ wrong (not yet right)"), el("span", {}, el("i", { class: "sw none" }), "○ not attempted (of those who joined)"), toggle);
    const names = (key, title, list) => el("details", { "data-key": key }, el("summary", { text: `${title} (${list.length})` }),
      list.length ? el("p", { class: "names", text: list.join(", ") }) : el("p", { class: "muted small", text: "none" }));
    const blocks = [];
    for (const p of d.parts) {
      if (d.parts.length > 1) blocks.push(el("h3", { class: "dpart", text: fullTitle(p) }));
      for (const q of p.questions) {
        const total = Math.max(q.right + q.wrong + q.not_attempted, 1);
        const seg = (n, cls) => (n ? el("span", { class: "seg " + cls, style: `width:${(100 * n) / total}%` }) : null);
        const tip = `${q.right} right, ${q.wrong} wrong, ${q.not_attempted} not attempted`;
        const k = q.bundle + "/" + q.qid;
        const status = q.open ? el("span", { class: "chip ok", text: `open ${q.opened}` })
          : s.active && !s.submit_open ? el("button", { class: "small", text: "Open", onclick: post("/api/admin/open", { session: s.id, bundle: q.bundle, qid: q.qid }) })
            : el("span", { class: "chip", text: "not opened" });
        blocks.push(el("div", { class: "qrow" + (q.open ? "" : " closedq") },
          el("div", { class: "qr-head" }, el("b", { text: `Q${q.no}` }), el("span", { class: "muted", text: q.type }), el("span", { class: "qr-text", text: q.text }),
            q.earlier.length ? el("span", { class: "chip", text: `done in Lec ${q.earlier.join(", ")}` }) : null, status),
          q.open ? el("div", { class: "qr-bar" },
            el("div", { class: "bar", title: tip, role: "img", "aria-label": tip }, seg(q.right, "right"), seg(q.wrong, "wrong"), seg(q.not_attempted, "none")),
            el("div", { class: "counts", text: `✓ ${q.right}   ✗ ${q.wrong}   ○ ${q.not_attempted}` })) : null,
          q.open && details ? el("div", { class: "lists" }, names("r-" + k, "Correct", q.names.right), names("w-" + k, "Wrong", q.names.wrong),
            names("n-" + k, "Not attempted", q.names.not_attempted)) : null));
      }
    }
    const extra = details ? [el("div", { class: "lists bottom" }, names("inactive", "Inactive", d.inactive),
      d.guests.length ? names("guests", "Guests", d.guests.map((x) => `${x.name} <${x.email}>`)) : null)] : [];
    return [head, el("h2", { text: "Questions" }), legend, ...blocks, ...extra].filter(Boolean);
  }

  const tile = (label, value, sub) => el("div", { class: "tile" }, el("div", { class: "t-label", text: label }), el("div", { class: "t-value", text: value }), el("div", { class: "t-sub", text: sub }));

  /* ---------------------------------------------------------------- attendance */
  let sheetCache = null;
  async function attendance(g) {
    pageStart("att");
    const sheet = sheetCache = await api("GET", "/api/admin/attendance");
    if (!fresh(g)) return;
    const view = $("view");
    const nGuests = sheet.students.filter((st) => st.guest).length, nRoster = sheet.students.length - nGuests;
    const filter = el("input", { type: "text", placeholder: "Filter by name, roll number or email", class: "filter" });
    const dl = el("button", { class: "primary", text: "Download CSV", onclick: downloadCsv });
    view.append(el("div", { class: "actions" }, filter, dl,
      el("span", { class: "muted", text: `${nRoster} students${nGuests ? ` + ${plural(nGuests, "guest")}` : ""} · ${sheet.lectures.length} lectures recorded (Lec ${sheet.lectures.map((l) => l.lec_no).join(", ") || "none yet"})` })));
    const L = sheet.lectures;
    const head = el("tr", {}, el("th", { class: "sticky", text: "Roll" }), el("th", { class: "sticky2", text: "Name" }),
      L.map((l) => el("th", { class: "lcol" + (l.manual ? " manual" : ""), title: l.title }, l.manual ? el("span", { text: `Lec ${l.lec_no}` })
        : el("a", { href: `#/instructor/live/${l.session}`, target: "_blank", rel: "noopener", text: `Lec ${l.lec_no}` }),
        el("div", { class: "small muted", text: `${l.day} ${l.date}` }), el("div", { class: "small", text: l.manual ? `${l.present} present · paper` : `${l.present} present · ${l.questions} q` }),
        l.guests ? el("div", { class: "small muted", text: `+ ${plural(l.guests, "guest")}` }) : null)),
      el("th", { text: "Attended" }), el("th", { text: "Lecture score" }));
    const body = el("tbody");
    const draw = () => {
      const f = filter.value.trim().toLowerCase();
      body.replaceChildren(...sheet.students.filter((st) => !f || st.name.toLowerCase().includes(f) || st.roll.includes(f) || st.email.includes(f)).map((st) =>
        el("tr", { class: st.guest ? "guestrow" : "" }, el("td", { class: "sticky num", text: st.guest ? "guest" : st.roll }),
          el("td", { class: "sticky2" }, el("a", { href: `#/instructor/student/${encodeURIComponent(st.email)}`, text: st.guest ? st.email : st.name, title: st.guest ? st.name : st.email })),
          st.cells.map((c) => el("td", { class: "cell " + (c.present ? "p" : "a"),
            title: c.manual ? "paper attendance (before the lecture system)" : c.joined ? `joined ${c.joined_at}, last ${c.last_seen}${c.submitted ? `, submitted ${c.submitted}` : ", not submitted"}, IP ${c.ip}, solved ${c.solved}`
              : c.manual_only ? "present in the paper record only" : "did not join",
            text: c.manual ? (c.present ? "P" : "A") : c.manual_only ? "P*" : c.present ? `P ${fmt(c.score)}/${c.out_of}` : "A" })),
          el("td", { class: "num", text: `${st.attended}/${L.length}` }), el("td", { class: "num", text: `${fmt(st.total_score)}/${st.total_possible}` }))));
    };
    filter.addEventListener("input", draw);
    draw();
    view.append(el("div", { class: "tablewrap sheet" }, el("table", { class: "grid att" }, el("thead", {}, head), body)),
      el("p", { class: "muted small", text: "P = present (answered at least one question before the lecture closed), with the score (penalties applied) out of the questions opened; A = absent; P* = present in the paper record only. Lectures marked \"paper\" were before the lecture system. Hover a cell for join, last-seen and submit times and the IP address. Guests (iitgoa accounts not on the roster) are listed at the end by email." }));
  }

  async function downloadCsv() {
    const r = await fetch(CFG.backend + "/api/admin/attendance.csv", { headers: { Authorization: "Bearer " + store.get("lec:token") } });
    if (!r.ok) return alert("Download failed.");
    const a = el("a", { href: URL.createObjectURL(await r.blob()), download: `attendance_${(sheetCache || {}).offering || "lectures"}.csv` });
    document.body.append(a); a.click(); a.remove();
  }

  // One student: what they see on "My marks" (roster students), then their lecture attendance details.
  async function student(email, g) {
    pageStart("att");
    const [sheet, mine] = await Promise.all([sheetCache || api("GET", "/api/admin/attendance"),
      api("GET", "/api/admin/student-marks?email=" + encodeURIComponent(email)).catch(() => null)]);
    if (!fresh(g)) return;
    const st = sheet.students.find((s) => s.email === email);
    if (!st) return $("view").append(el("p", { class: "err", text: "Not on the roster and never joined: " + email }));
    $("view").append(el("p", {}, el("a", { href: "#/instructor/marks", text: "← Marks" }), " · ", el("a", { href: "#/instructor/attendance", text: "Attendance" })),
      el("h2", { text: st.guest ? `${st.name} (guest, not on the roster)` : `${st.name} (${st.roll})` }),
      mine ? el("section", { class: "studentview" }, el("p", { class: "svlabel", text: "What this student sees on \"My marks\"" }), ...marksParts(mine)) : null,
      el("h3", { text: "Lecture attendance details" }),
      el("p", { class: "muted", text: `${st.email} · attended ${st.attended} of ${sheet.lectures.length} · lecture score ${fmt(st.total_score)} / ${st.total_possible}` }),
      el("div", { class: "tablewrap" }, el("table", { class: "grid" },
        el("thead", {}, el("tr", {}, ["Lecture", "Date", "Present", "Score", "Solved", "Joined", "Last seen", "Submitted", "IP"].map((h) => el("th", { text: h })))),
        el("tbody", {}, sheet.lectures.map((l, i) => {
          const c = st.cells[i];
          return el("tr", {}, el("td", {}, l.manual ? `Lec ${l.lec_no} (paper)` : el("a", { href: `#/instructor/live/${l.session}`, text: `Lec ${l.lec_no}: ${l.title}` })),
            el("td", { text: `${l.day} ${l.date}` }), el("td", { class: "cell " + (c.present ? "p" : "a"), text: c.present ? "P" : "A" }),
            el("td", { class: "num" + (mine && (mine.dropped_lectures || []).includes(l.lec_no) ? " dropped" : ""),
              title: mine && (mine.dropped_lectures || []).includes(l.lec_no) ? "dropped from the lecture score (one of the lowest)" : "",
              text: `${fmt(c.score)}/${c.out_of}` }), el("td", { class: "num", text: String(c.solved) }),
            el("td", { text: c.joined_at }), el("td", { text: c.last_seen }), el("td", { text: c.submitted }), el("td", { class: "small", text: c.ip }));
        })))));
  }

  /* ---------------------------------------------------------------- marks (gradebook) */
  const COLS_KEY = "lec:markcols";         // per device: hidden columns of the Marks page
  async function marks(g) {
    pageStart("marks");
    const ms = await api("GET", "/api/admin/marks");
    if (!fresh(g)) return;
    const view = $("view");
    if (!ms.items.length) return view.append(el("p", { class: "muted", text: "No gradebook uploaded yet (tools/marks_upload.py)." }));
    const filter = el("input", { type: "search", placeholder: "Search student (name or roll)", class: "filter" });
    const dl = el("button", { class: "primary", text: "Download CSV", onclick: async () => {
      const r = await fetch(CFG.backend + "/api/admin/marks.csv", { headers: { Authorization: "Bearer " + store.get("lec:token") } });
      if (!r.ok) return alert("Download failed.");
      const a = el("a", { href: URL.createObjectURL(await r.blob()), download: `marks_${ms.offering}.csv` });
      document.body.append(a); a.click(); a.remove();
    } });
    const low = ms.rows.filter((r) => r.attendance.low).length;
    const cats = ms.categories.filter((c) => ms.rows.some((r) => r.categories.some((x) => x.id === c.id)));
    // columns: [key, heading, title, sort value, class, cell]
    const itemCell = (r, it) => {
      const x = r.items.find((i) => i.id === it.id);
      const cat = r.categories.find((c) => c.id === it.category);
      const src = x.parts.map((p) => p.src).filter(Boolean).join("/");
      return el("td", { class: "num" + (cat && cat.dropped.includes(it.id) ? " dropped" : "") + (x.graded ? "" : " missing"),
        title: x.parts.map((p) => `${p.title}: ${p.m ?? "-"} / ${p.max}${p.src ? " (" + p.src + ")" : ""}${p.rem ? " - " + p.rem : ""}`).join("\n"),
        text: (x.graded ? fmt(x.marks) : "-") + (src ? " " + src.split("/").map((v) => (v === "late" ? "L" : v[0].toUpperCase())).join("") : "") });
    };
    const cols = [
      ...ms.items.map((it) => ({ key: "i:" + it.id, head: it.title.split(":")[0], title: `${it.title} (out of ${it.parts.reduce((a, p) => a + p.max, 0)})`,
        val: (r) => { const x = r.items.find((i) => i.id === it.id); return x.graded ? x.marks : -1; }, cls: "num", cell: (r) => itemCell(r, it) })),
      ...cats.map((c) => ({ key: "c:" + c.id, head: `${c.name} (${c.weight})`, title: `${c.name}: weighted points out of ${c.weight}`, cls: "num cat",
        val: (r) => { const x = r.categories.find((y) => y.id === c.id); return x ? x.points : 0; },
        cell: (r) => { const x = r.categories.find((y) => y.id === c.id); return el("td", { class: "num cat", title: x ? `${x.percent}%${x.note ? " (" + x.note + ")" : ""}` : "", text: x ? fmt(x.points) : "" }); } })),
      { key: "total", head: "Total", title: "weighted total", val: (r) => r.total, cls: "num total",
        cell: (r) => el("td", { class: "num total", text: fmt(r.total), title: `out of ${r.available} (categories with marks so far)` }) },
      { key: "att", head: "Att. %", title: "lecture attendance", val: (r) => r.attendance.percent, cls: "num",
        cell: (r) => el("td", { class: "num " + (r.attendance.exempt ? "exempt" : r.attendance.low ? "low" : ""),
          title: `${r.attendance.attended} of ${r.attendance.held} lectures` + (r.attendance.exempt ? " (exempt: full marks in the midsem)" : ""),
          text: `${r.attendance.percent}` + (r.attendance.exempt ? " ex" : "") }) },
    ];
    let hidden = new Set(store.get(COLS_KEY, []));
    let sortKey = "name", dir = 1;
    // column picker: a checkbox per column, with its own search
    const boxes = cols.map((c) => {
      const cb = el("input", { type: "checkbox" });
      cb.checked = !hidden.has(c.key);
      cb.addEventListener("change", () => { cb.checked ? hidden.delete(c.key) : hidden.add(c.key); save(); });
      return { c, row: el("label", { class: "colopt", title: c.title }, cb, " " + (c.title.split(" (out of")[0])), cb };
    });
    const colFilter = el("input", { type: "search", placeholder: "Search activity", class: "filter" });
    colFilter.addEventListener("input", () => {
      const f = colFilter.value.trim().toLowerCase();
      for (const b of boxes) b.row.hidden = !!f && !b.c.title.toLowerCase().includes(f) && !b.c.head.toLowerCase().includes(f);
    });
    const setAll = (on, onlyShown) => { for (const b of boxes) if (!onlyShown || !b.row.hidden) { b.cb.checked = on; on ? hidden.delete(b.c.key) : hidden.add(b.c.key); } save(); };
    const summary = el("summary");
    const picker = el("details", { class: "colpick" }, summary,
      el("div", { class: "colpanel" }, colFilter,
        el("div", { class: "colbtns" }, el("button", { class: "small", text: "Show all", onclick: () => setAll(true, false) }),
          el("button", { class: "small", text: "Only these", title: "show only the activities matching the search", onclick: () => { setAll(false, false); setAll(true, true); } }),
          el("button", { class: "small", text: "Hide all", onclick: () => setAll(false, false) })),
        el("div", { class: "collist" }, boxes.map((b) => b.row))));
    function save() { store.set(COLS_KEY, [...hidden]); draw(); }
    const table = el("table", { class: "grid att marksheet" });
    const wrap = el("div", { class: "tablewrap sheet" }, table);
    const count = el("span", { class: "muted small" });
    function draw() {
      const shown = cols.filter((c) => !hidden.has(c.key));
      summary.textContent = `Activities: ${shown.length} of ${cols.length} shown`;
      const f = filter.value.trim().toLowerCase();
      const val = sortKey === "name" ? (r) => r.name.toLowerCase() : sortKey === "roll" ? (r) => r.roll : (cols.find((c) => c.key === sortKey) || cols[0]).val;
      const rows = ms.rows.filter((r) => !f || r.name.toLowerCase().includes(f) || r.roll.includes(f) || r.email.includes(f))
        .sort((a, b) => { const x = val(a), y = val(b); return (x < y ? -1 : x > y ? 1 : 0) * dir; });
      count.textContent = `${rows.length} of ${ms.rows.length} students`;
      const th = (key, text, cls, title) => el("th", { class: cls + " sortable" + (sortKey === key ? " sorted" : ""), title,
        text: text + (sortKey === key ? (dir > 0 ? " ▲" : " ▼") : ""),
        onclick: () => { dir = sortKey === key ? -dir : (key === "name" || key === "roll" ? 1 : -1); sortKey = key; draw(); } });
      table.replaceChildren(
        el("thead", {}, el("tr", {}, th("name", "Student", "sticky", "sort by name"), th("roll", "Roll", "num", "sort by roll number"),
          shown.map((c) => th(c.key, c.head, c.cls, c.title)))),
        el("tbody", {}, rows.map((r) => el("tr", {},
          el("td", { class: "sticky sname" }, el("a", { href: `#/instructor/student/${encodeURIComponent(r.email)}`, text: r.name, title: `${r.email}: what this student sees` })),
          el("td", { class: "num muted", text: r.roll }),
          shown.map((c) => c.cell(r))))));
    }
    filter.addEventListener("input", draw);
    view.append(el("div", { class: "actions marksbar" }, filter, picker, dl),
      el("p", { class: "muted small" }, count, ` · uploaded ${ms.uploaded} · ${low} below ${ms.rows[0] ? ms.rows[0].attendance.min_percent : 80}% attendance (not exempt)`),
      wrap,
      el("p", { class: "muted small", text: `Click a name to see that student's "My marks" page. Item columns: marks (hover for parts, batch and remarks; M / T / L = Mon batch, Tue batch, late submission); struck out = the dropped lowest lab. Category columns: weighted points (hover for the percentage). Lecture Participation: each lecture with questions as a percentage, all lectures weighing the same, the 2 lowest dropped (hover to see which; struck out on the student's page); students see only the plain average. Total: out of ${ms.rows[0] ? ms.rows[0].available : ""} (the weights of categories with marks so far). Att. %: red = below the minimum; "ex" = exempt. Click a heading to sort. Never show this page on the projector.` }));
    draw();
  }

  /* ---------------------------------------------------------------- online labs */
  // datetime-local value <-> epoch ms (in this browser's time zone)
  const pad2 = (n) => String(n).padStart(2, "0");
  const localValue = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`; };
  const whenInput = (ms) => el("input", { type: "datetime-local", value: localValue(ms) });
  const nextWeek2300 = () => { const d = new Date(Date.now() + 7 * 86400000); d.setHours(23, 0, 0, 0); return d.getTime(); };

  async function labs(g) {
    pageStart("labs");
    const r = await api("GET", "/api/admin/labs");
    if (!fresh(g)) return;
    const view = $("view");
    view.append(el("p", { class: "muted small", text: "Online labs are attempted on the practice site and graded in the student's browser; " +
      "only each student's best total is recorded (any number of Final submits until the lab closes). Students see open labs on their lecture page " +
      "and need the instance's password (share it with them; guests and TAs may attempt with it, nothing is recorded for them). " +
      "Upload a lab with: python3 tools/lab_upload.py practice/Lab8/Lab8.xml" }));
    if (!r.banks.length) return view.append(el("p", { class: "muted", text: "No lab uploaded yet." }));
    for (const b of r.banks) {
      const open = b.instances.find((i) => i.open);
      const when = whenInput(open ? open.close_epoch * 1000 : nextWeek2300());
      const startBtn = el("button", { class: open ? "" : "primary", text: open ? "Restart (new, empty instance)" : "Start", onclick: async () => {
        const t = new Date(when.value).getTime();
        const msg = open ? `Restart ${b.title}? The open instance closes now and a new, empty one opens until ${new Date(t).toLocaleString()}. Scores already recorded stay (the best counts).`
          : `Start ${b.title} now, open until ${new Date(t).toLocaleString()}?`;
        if (!confirm(msg)) return;
        const res = await act("/api/admin/lab-start", { bank: b.bank, close_at: t });
        if (res) { alert(`${b.title} is open. Password: ${res.password}\nShare it with the students (and guests or TAs who want to attempt it).`); route(++state.gen); }
      } });
      const rows = b.instances.map((i) => {
        const dl = whenInput(i.close_epoch * 1000);
        return el("tr", {},
          el("td", {}, el("a", { href: `#/instructor/lab/${i.id}`, text: `#${i.id}` })),
          el("td", { text: i.started }), el("td", { text: i.closes }),
          el("td", { class: "cell " + (i.open ? "p" : "a"), text: i.open ? "Open" : i.closed_early ? "Closed early" : "Closed" }),
          el("td", { class: "pw", text: i.password || "" }),
          el("td", { class: "num", text: `${i.submitted} / ${r.students}` }),
          el("td", { class: "num", text: i.average === null ? "" : `${fmt(i.average)} / ${fmt(b.max_marks)}` }),
          el("td", { class: "acts" },
            i.open ? el("button", { class: "small", text: "Close now", onclick: async () => {
              if (confirm(`Close ${b.title} (#${i.id}) now? Students can no longer submit.`) && await act("/api/admin/lab-close", { lab: i.id })) route(++state.gen);
            } }) : null,
            dl, el("button", { class: "small", text: i.open ? "Change deadline" : "Reopen until", onclick: async () => {
              const t = new Date(dl.value).getTime();
              if (confirm(`${b.title} (#${i.id}) will be open until ${new Date(t).toLocaleString()}.`) && await act("/api/admin/lab-deadline", { lab: i.id, close_at: t })) route(++state.gen);
            } })));
      });
      view.append(el("section", { class: "card labcard" },
        el("h2", {}, b.title, el("span", { class: "muted small", text: `  ${b.bank} · ${b.questions} questions · ${fmt(b.max_marks)} marks · uploaded ${b.uploaded}` })),
        el("div", { class: "actions" }, el("label", { class: "small" }, "Open until ", when), startBtn),
        rows.length ? el("div", { class: "tablewrap" }, el("table", { class: "grid labtable" },
          el("thead", {}, el("tr", {}, ["Instance", "Started", "Closes", "Status", "Password", "Submitted", "Average", ""].map((h) => el("th", { text: h })))),
          el("tbody", {}, rows))) : el("p", { class: "muted small", text: "Not started yet." })));
    }
  }

  async function labPage(id, g) {
    pageStart("labs");
    const r = await api("GET", "/api/admin/lab?id=" + id);
    if (!fresh(g)) return;
    const L = r.lab, done = r.rows.filter((x) => x.best !== null);
    const filter = el("input", { type: "search", placeholder: "Search student (name or roll)", class: "filter" });
    const dl = el("button", { class: "primary", text: "Download CSV", onclick: async () => {
      const res = await fetch(CFG.backend + "/api/admin/lab.csv?id=" + id, { headers: { Authorization: "Bearer " + store.get("lec:token") } });
      if (!res.ok) return alert("Download failed.");
      const a = el("a", { href: URL.createObjectURL(await res.blob()), download: `${L.bank}_lab${L.id}.csv` });
      document.body.append(a); a.click(); a.remove();
    } });
    const body = el("tbody");
    const draw = () => {
      const f = filter.value.trim().toLowerCase();
      body.replaceChildren(...r.rows.filter((x) => !f || x.name.toLowerCase().includes(f) || x.roll.includes(f)).map((x) => el("tr", {},
        el("td", { class: "num muted", text: x.roll }), el("td", { text: x.name }),
        el("td", { class: "num" + (x.best === null ? " missing" : ""), text: x.best === null ? "-" : `${fmt(x.best)} / ${fmt(L.max_marks)}` }),
        el("td", { class: "num", text: String(x.submits) }), el("td", { class: "small", text: x.first }), el("td", { class: "small", text: x.last }))));
    };
    filter.addEventListener("input", draw);
    draw();
    $("view").append(el("p", {}, el("a", { href: "#/instructor/labs", text: "← Labs" })),
      el("h2", { text: `${L.title} (#${L.id})` }),
      el("p", { class: "muted", text: `${L.open ? "Open" : "Closed"} · password: ${L.password || "none"} · started ${L.started} · closes ${L.closes} · ${done.length} of ${r.rows.length} students submitted` +
        (done.length ? ` · average ${fmt(done.reduce((a, x) => a + x.best, 0) / done.length)} / ${fmt(L.max_marks)}` : "") }),
      el("div", { class: "actions" }, filter, dl),
      el("div", { class: "tablewrap" }, el("table", { class: "grid" },
        el("thead", {}, el("tr", {}, ["Roll", "Name", "Best", "Submits", "First submit", "Last submit"].map((h) => el("th", { text: h })))), body)));
  }

  /* ---------------------------------------------------------------- surveys */
  async function surveys(g) {
    pageStart("survey");
    const r = await api("GET", "/api/admin/surveys");
    if (!fresh(g)) return;
    const view = $("view");
    if (!r.surveys.length) {
      view.append(el("p", { class: "muted", text: "No survey uploaded yet (tools/survey_upload.py)." }));
      return;
    }
    for (const s of r.surveys) {
      const when = whenInput(s.deadline_ms);
      const csv = el("button", { text: "Download responses (CSV)", onclick: async () => {
        const res = await fetch(CFG.backend + "/api/admin/survey.csv?id=" + encodeURIComponent(s.id), { headers: { Authorization: "Bearer " + store.get("lec:token") } });
        if (!res.ok) return alert("Download failed.");
        const a = el("a", { href: URL.createObjectURL(await res.blob()), download: `survey_${s.id}.csv` });
        document.body.append(a); a.click(); a.remove();
      } });
      const rel = el("button", { class: s.released ? "" : "primary", text: s.released ? "Unrelease (hide from students)" : "Release to students", onclick: async () => {
        const msg = s.released ? `Hide "${s.title}" from students? Their answers are kept.`
          : `Release "${s.title}" to all students now? They can fill it in until ${s.deadline}.`;
        if (confirm(msg) && await act("/api/admin/survey-state", { id: s.id, released: !s.released })) route(++state.gen);
      } });
      const setDl = el("button", { class: "small", text: "Change deadline", onclick: async () => {
        const t = new Date(when.value).getTime();
        if (Number.isFinite(t) && confirm(`The survey will be open until ${new Date(t).toLocaleString()}.`) && await act("/api/admin/survey-state", { id: s.id, deadline: t })) route(++state.gen);
      } });
      view.append(el("section", { class: "card labcard" },
        el("h2", {}, s.title, el("span", { class: "muted small", text: `  ${s.id} · ${s.questions} questions · ${s.marks} marks for submitting · form uploaded ${s.updated}` })),
        el("p", {}, el("strong", { text: s.released ? "Released to students. " : "Not released (only you can open it). " }),
          `${s.open ? "Open" : "Closed"}: deadline ${s.deadline}.`),
        el("p", { text: `${s.submitted} of ${r.students} students submitted; ${plural(s.started - s.submitted, "more student")} with a draft only.` + (s.last ? ` Last saved ${s.last}.` : "") }),
        el("div", { class: "actions" }, newTab(`#/survey/${encodeURIComponent(s.id)}`, "Preview the form", "primary"), rel, csv),
        el("div", { class: "actions" }, el("label", { class: "small" }, "Deadline ", when), setDl)));
    }
    view.append(el("p", { class: "muted small", text: "The CSV has one row per student who saved anything (roll, times, edits after submitting, device) and one column per answer, with option codes (several joined by ;). Completion marks come from a gradebook part with the source {\"survey\": id}." }));
  }

  /* ---------------------------------------------------------------- team project */
  async function project(g) {
    pageStart("project");
    const r = await api("GET", "/api/admin/project");
    if (!fresh(g)) return;
    const view = $("view"), st = r.state;
    if (!r.teams.length) return view.append(el("p", { class: "muted", text: "No teams uploaded yet: python3 tools/project_upload.py" }));
    const defaultDeadline = () => { const d = new Date(2026, 10, 15, 23, 59); return d.getTime(); };
    const when = whenInput(st.deadline_epoch ? st.deadline_epoch * 1000 : defaultDeadline());
    const setState = async (body, msg) => { if ((!msg || confirm(msg)) && await act("/api/admin/project-state", body)) route(++state.gen); };
    const all = r.teams.flatMap((t) => t.members);
    const multi = r.teams.filter((t) => !t.individual);
    const count = (k) => r.teams.filter((t) => t.files[k]).length;
    const csv = el("button", { text: "Download CSV", onclick: async () => {
      const res = await fetch(CFG.backend + "/api/admin/project.csv", { headers: { Authorization: "Bearer " + store.get("lec:token") } });
      if (!res.ok) return alert("Download failed.");
      const a = el("a", { href: URL.createObjectURL(await res.blob()), download: `team_project_${r.offering}.csv` });
      document.body.append(a); a.click(); a.remove();
    } });
    view.append(el("section", { class: "card" },
      el("h2", { text: "Team project" }),
      el("p", { text: st.accepting ? `Submissions OPEN until ${st.deadline}.` : st.open ? `Submissions closed (deadline ${st.deadline} passed).` : "Submissions are not open." }),
      el("p", { class: "muted small", text: `${r.teams.filter((t) => t.title).length} of ${r.teams.length} titles, ${count("slides")} slides, ${count("report")} reports; ` +
        `contribution splits from ${multi.flatMap((t) => t.members).filter((m) => m.split).length} of ${multi.flatMap((t) => t.members).length} students; ` +
        `${r.teams.filter((t) => t.grade && t.grade.mark !== null).length} of ${r.teams.length} teams graded. ` +
        `Grades are ${st.released ? "RELEASED (students see their individual marks under My marks)" : "not released"}.` }),
      el("div", { class: "ptools" },
        el("label", { class: "small" }, "Deadline ", when),
        el("button", { class: st.open ? "" : "primary", text: st.open ? "Close submissions" : "Open submissions", onclick: () => {
          const d = new Date(when.value).getTime();
          if (st.open) setState({ open: false }, "Close submissions now? Students can no longer upload or change their title and splits.");
          else setState({ open: true, deadline: d }, `Open submissions until ${new Date(d).toLocaleString()}?`);
        } }),
        el("button", { text: "Save deadline", onclick: () => setState({ deadline: new Date(when.value).getTime() }) }),
        el("button", { text: st.released ? "Hide grades" : "Release grades", onclick: () => setState({ released: !st.released },
          st.released ? "Hide the project marks from students?" : "Release the project marks? Students see their individual marks under My marks.") }),
        csv),
      el("p", { class: "muted small", text: `Team mark (out of ${r.out_of}) = ` + r.rubric.map((c) => `${Math.round(c.weight * 100)}% ${c.title}`).join(" + ") +
        ` (each 0-${r.out_of}). Individual contribution (0-100) = the member's share of the team's work from the teammates' splits ` +
        "(without their own share); the shares of a team add up to 100, and members nobody rated get an equal share. " +
        `Effort = min(100, share x team size), so an equal share or more is 100. Individual mark = ${Math.round(r.team_weight * 100)}% team mark + ` +
        `${Math.round((1 - r.team_weight) * 100)}% effort. ` +
        "Final mark (out of " + r.out_of + ") = the individual mark unless overridden; it goes to the gradebook. " +
        "For the gradebook add {\"project\": true} as the source of the Team project item (max " + r.out_of + ") and run tools/marks_upload.py once." })));
    // One "Save all" for every team's rubric scores and comment and every final mark: nothing is saved
    // (and nothing re-drawn) until it is clicked, so marks can be entered for all teams, compared and adjusted.
    const teamEds = [], finalEds = [];
    const status = el("span", { class: "small" });
    const dirtyCount = () => [teamEds.filter((e) => e.changed()).length, finalEds.filter((e) => e.changed()).length];
    const refresh = () => {
      const [nt, nf] = dirtyCount();
      status.textContent = nt + nf ? `Unsaved: ${plural(nt, "team")}, ${plural(nf, "final mark")}` : "All saved";
      status.className = nt + nf ? "missing small" : "muted small";
    };
    const saveAll = el("button", { class: "primary", text: "Save all", onclick: async () => {
      const bad = teamEds.map((e) => e.problem()).find((x) => x);
      if (bad) return alert(bad);
      const todo = [...teamEds.filter((e) => e.changed()), ...finalEds.filter((e) => e.changed())];
      if (!todo.length) return;
      saveAll.disabled = true;
      for (const e of todo) {
        status.textContent = `Saving ${e.label}...`;
        if (!(await act(e.path, e.body()))) { saveAll.disabled = false; e.mark(); refresh(); return; }
        e.saved();
      }
      window.onbeforeunload = null;
      route(++state.gen);
    } });
    window.onbeforeunload = () => (location.hash === "#/instructor/project" && dirtyCount().some((x) => x) ? "unsaved" : undefined);
    view.append(el("div", { class: "savebar" }, saveAll, status));
    for (const batch of [...new Set(r.teams.map((t) => t.batch))]) {
      const ts = r.teams.filter((t) => t.batch === batch);
      view.append(el("h2", { text: `${batch}: ${ts[0].slot_date}` }), ...ts.map(teamCard));
    }
    refresh();

    // Final mark (goes to the gradebook): a copy of the individual mark until the instructor overrides it.
    // Typing a value makes it an override; a value equal to the computed mark (or Reset) removes the override,
    // so later rubric changes flow through. computed() is the live individual mark from the rubric inputs.
    function finalCell(m, computed) {
      const inp = el("input", { type: "number", min: "0", max: String(r.out_of), step: "0.01", class: "rub", value: m.final === null ? "" : String(m.final) });
      let edited = false, reset = false;
      const note = el("span", { class: "missing small", text: m.overridden ? " overridden" : "" });
      const ed = { label: m.roll, path: "/api/admin/project-override",
        target: () => {                                   // what to send: null = no override
          if (reset) return null;
          const v = inp.value.trim(), c = computed();
          return v === "" || (c !== null && Math.abs(Number(v) - c) < 0.005) ? null : Number(v);
        },
        changed: () => (edited || reset) && (ed.target() !== null || m.overridden),
        body: () => ({ roll: m.roll, mark: ed.target() }),
        mark: () => inp.classList.add("err"), saved: () => {},
        follow: () => { if (!edited && !reset && !m.overridden) { const c = computed(); inp.value = c === null ? "" : String(c); } } };
      inp.addEventListener("input", () => { edited = true; reset = false; inp.classList.remove("err"); refresh(); });
      finalEds.push(ed);
      const parts = [inp];
      if (m.overridden) parts.push(" ", el("button", { text: "Reset", title: "Back to the computed individual mark (saved with Save all)", onclick: () => {
        reset = true; edited = false; const c = computed(); inp.value = c === null ? "" : String(c); note.textContent = " reset (not saved)"; refresh();
      } }));
      parts.push(note);
      return { cell: el("span", {}, ...parts), ed };
    }

    function teamCard(t) {
      const sc = (t.grade && t.grade.scores) || {};
      const ins = Object.fromEntries(r.rubric.map((c) => [c.key, el("input", { type: "number", min: "0", max: String(r.out_of), step: "0.5", class: "rub",
        value: sc[c.key] !== undefined ? String(sc[c.key]) : "" })]));
      const comment = el("textarea", { rows: "2", placeholder: "Comment (private)" });
      comment.value = t.grade ? t.grade.comment : "";
      const markEl = el("strong", { text: t.grade && t.grade.mark !== null ? `${fmt(t.grade.mark)} / ${r.out_of}` : `- / ${r.out_of}` });
      const init = JSON.stringify([r.rubric.map((c) => ins[c.key].value), comment.value]);
      const cur = () => JSON.stringify([r.rubric.map((c) => ins[c.key].value), comment.value]);
      const tmark = () => r.rubric.every((c) => ins[c.key].value !== "")
        ? Math.round(100 * r.rubric.reduce((a, c) => a + c.weight * Number(ins[c.key].value), 0)) / 100 : null;
      const indOf = (m) => { const T = tmark(); return T === null ? null : Math.round(100 * (r.team_weight * T + (1 - r.team_weight) * m.effort)) / 100; };
      const rows = [];
      const live = () => {
        const T = tmark(), dirty = cur() !== init;
        markEl.textContent = T === null ? `- / ${r.out_of}` : `${fmt(T)} / ${r.out_of}${dirty ? " (not saved)" : ""}`;
        for (const x of rows) { const c = indOf(x.m); x.indEl.textContent = c === null ? "-" : fmt(c); x.ed.follow(); }
        refresh();
      };
      Object.values(ins).forEach((i) => i.addEventListener("input", () => { i.classList.remove("err"); live(); }));
      comment.addEventListener("input", live);
      teamEds.push({ label: t.team, path: "/api/admin/project-grade", changed: () => cur() !== init,
        problem: () => {
          for (const c of r.rubric) {
            const v = ins[c.key].value.trim();
            if (v !== "" && !(Number(v) >= 0 && Number(v) <= r.out_of)) { ins[c.key].classList.add("err"); return `${t.team}, ${c.title}: give a score from 0 to ${r.out_of}.`; }
          }
          return null;
        },
        body: () => ({ team: t.team, scores: Object.fromEntries(r.rubric.map((c) => [c.key, ins[c.key].value])), comment: comment.value }),
        mark: () => markEl.classList.add("missing"), saved: () => {} });
      const fileLink = (k) => t.files[k] ? el("span", {}, el("a", { href: "#", text: r.limits[k].label, onclick: (ev) => { ev.preventDefault(); openPdf(`/api/project/file?kind=${k}&team=${encodeURIComponent(t.team)}`); } }),
        el("span", { class: "muted small", text: ` (${t.files[k].pages} p., ${t.files[k].by_name}, ${t.files[k].uploaded})` }))
        : el("span", { class: "missing", text: `no ${r.limits[k].label.toLowerCase()}` });
      const members = el("table", { class: "grid" },
        el("thead", {}, el("tr", {}, ["Roll", "Name", "Individual contribution (0-100)", `Individual mark (/${r.out_of})`, `Final mark (/${r.out_of})`, "Split given", "Comment"].map((h) => el("th", { text: h })))),
        el("tbody", {}, t.members.map((m) => el("tr", {},
          el("td", { class: "num muted", text: m.roll }),
          el("td", {}, el("a", { href: `#/instructor/student/${encodeURIComponent(m.email)}`, target: "_blank", rel: "noopener", text: m.name })),
          el("td", { class: "num", title: `effort ${fmt(m.effort)}`, text: t.individual ? "100" : `${fmt(m.share)} (${m.raters} rater${m.raters === 1 ? "" : "s"})` }),
          (() => { const indEl = el("td", { class: "num", text: m.mark === null ? "-" : fmt(m.mark) });
            const f = finalCell(m, () => indOf(m)); rows.push({ m, indEl, ed: f.ed });
            return [indEl, el("td", { class: "nowrap" }, f.cell)]; })(),
          el("td", { class: "small", text: m.split ? t.members.map((x) => `${x.roll.slice(-3)}: ${fmt(m.split.split[x.roll] || 0)}`).join(", ") : (t.individual ? "" : "not given") }),
          el("td", { class: "small", text: m.split ? m.split.comment : "" })))));
      return el("section", { class: "card" },
        el("h3", {}, `${t.slot}  ·  ${t.team}${t.individual ? " (individual)" : ""}  ·  `, t.title ? t.title : el("span", { class: "missing", text: "no title" })),
        el("p", { class: "small" }, fileLink("slides"), " · ", fileLink("report"), ` · ${t.members.length} member${t.members.length === 1 ? "" : "s"}`,
          t.individual ? "" : `, ${t.members.filter((m) => m.split).length} splits`),
        el("div", { class: "tablewrap" }, el("table", { class: "grid ptable" },
          el("thead", {}, el("tr", {}, [...r.rubric.map((c) => `${c.title} (${Math.round(c.weight * 100)}%, 0-${r.out_of})`), "Team mark", "Comment"].map((h) => el("th", { text: h })))),
          el("tbody", {}, el("tr", {}, ...r.rubric.map((c) => el("td", {}, ins[c.key])), el("td", { class: "num" }, markEl), el("td", {}, comment))))),
        el("details", {}, el("summary", { text: "Members and contributions" }), el("div", { class: "tablewrap" }, members)));
    }
  }

  /* ---------------------------------------------------------------- preview a bundle (any state) */
  async function preview(bundleId, g) {
    const full = (await api("GET", "/api/admin/bundle?id=" + encodeURIComponent(bundleId))).content;
    if (!fresh(g)) return;
    const key = `lec:prog:${bundleId}:preview`;
    const saved = store.get(key, { answers: {}, status: {} });
    state.lec = { mode: "preview", parts: [{ id: bundleId, number: full.number || "", title: full.title, content: full, full }],
      answers: saved.answers || {}, status: saved.status || {}, cur: saved.cur, key };
    await renderLecture(g);
  }

  /* ---------------------------------------------------------------- routing */
  async function route(g) {
    clearTimeout(timer);
    if (g === undefined) g = ++state.gen;
    const h = location.hash;
    let m;
    if ((m = h.match(/^#\/instructor\/live\/(\d+)$/))) return live(Number(m[1]), g);
    if (h === "#/instructor/attendance") return attendance(g);
    if (h === "#/instructor/marks") return marks(g);
    if (h === "#/instructor/labs") return labs(g);
    if (h === "#/instructor/project") return project(g);
    if (h === "#/instructor/survey") return surveys(g);
    if ((m = h.match(/^#\/instructor\/lab\/(\d+)$/))) return labPage(Number(m[1]), g);
    if (h === "#/instructor/questions") return questionsPage(g);
    if ((m = h.match(/^#\/instructor\/student\/(.+)$/))) return student(decodeURIComponent(m[1]), g);
    if ((m = h.match(/^#\/instructor\/preview\/(.+)$/))) return preview(decodeURIComponent(m[1]), g);
    return home(g);
  }

  window.Instructor = { route };
  window.addEventListener("hashchange", () => { if (!location.hash.startsWith("#/instructor")) clearTimeout(timer); });
})();
