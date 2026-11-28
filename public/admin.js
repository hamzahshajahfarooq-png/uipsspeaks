import { readXlsx, qrImage, writeResultsXlsx } from "/vendor/admin-tools.js";
import { englishStudentName } from "/student-name.js";

export const adminViews = {
  years: ["Academic Years", "Set up the years used to organize exams and enrollments."],
  grades: ["Grades & Sections", "Expand a grade to see its students by section."],
  teachers: ["Teachers", "Assign subjects and classes, and prepare staff access."],
  imports: ["Students & Imports", "Review the student roster and preview imports before saving."],
  exams: ["Exams", "Schedule exams, generate section QR codes, and issue private student codes."],
  results: ["Recordings & Results", "Access current exam results and export submission and marking data."],
  archive: ["Archive", "Find closed exams and export their results."],
};

const formats = {
  teachers: ["teacher ID", "full name", "school email"],
  students: ["student ID", "full name", "academic year", "grade", "section"],
};

function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (char === '"' && quoted && text[i + 1] === '"') {
      field += '"';
      i += 1;
    } else if (char === '"') quoted = !quoted;
    else if (!quoted && (char === "," || char === "\n")) {
      row.push(field.trim());
      field = "";
      if (char === "\n") { rows.push(row); row = []; }
    } else if (char !== "\r" || quoted) field += char;
  }
  if (quoted) throw new Error("The CSV has an unfinished quoted field.");
  if (field || row.length) rows.push([...row, field.trim()]);
  return rows;
}

const stamp = (v) => v ? new Intl.DateTimeFormat("en-AE", {
  dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Dubai",
}).format(new Date(v)) : "";

function saveCsv(name, rows, headers = Object.keys(rows[0] ?? {})) {
  const quote = (entry) => {
    const value = String(entry ?? "");
    const safe = /^[\s]*[=+\-@\t\r]/.test(value) ? "'" + value : value;
    return '"' + safe.replaceAll('"', '""') + '"';
  };
  const lines = [headers.map(quote).join(","), ...rows.map((row) => headers.map((key) => quote(row[key])).join(","))];
  saveDownload(name, new Blob(["\uFEFF", lines.join("\r\n")], { type: "text/csv;charset=utf-8" }));
}

function saveDownload(name, blob) {
  const url = URL.createObjectURL(blob);
  const download = document.createElement("a");
  download.href = url;
  download.download = name;
  download.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function actionButton(label, run) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = label;
  button.className = "secondary";
  button.addEventListener("click", async () => {
    button.disabled = true;
    try { await run(); } finally { button.disabled = false; }
  });
  return button;
}

export async function mountAdmin(container, action, refreshRoster) {
  container.innerHTML = `
    <p id="admin-status" role="status"></p>
    <section data-admin-view="years" hidden>
      <ul id="year-list"></ul>
      <form id="year-form">
        <label>Academic year label<input name="label" required maxlength="40"></label>
        <label>Start date<input type="date" name="startsOn"></label>
        <label>End date<input type="date" name="endsOn"></label>
        <button class="primary">Add Academic Year</button>
      </form>
    </section>
    <section data-admin-view="grades" hidden>
      <label>Academic year<select id="grade-year"></select></label>
      <p class="grade-note">English spellings are transliterations. Use the ESIS number to verify a student’s identity.</p>
      <div id="grade-roster" class="grade-roster"></div>
    </section>
    <section data-admin-view="teachers" hidden>
      <ul id="teacher-list"></ul>
      <label id="teacher-link-label" hidden>Private teacher setup link
        <input id="teacher-link" type="url" readonly autocomplete="off">
      </label>
      <form id="assign-form">
        <label>Teacher<select name="teacherId" required></select></label>
        <label>Academic year<select name="yearId" required></select></label>
        <label>Section<select name="sectionId" required></select></label>
        <label>Subject<select name="subject"><option>English</option></select></label>
        <button class="primary">Add Assignment</button>
      </form>
    </section>
    <section data-admin-view="imports" hidden>
      <form id="import-form">
        <label>Roster type<select name="kind"><option value="teachers">Teachers</option><option value="students">Students</option></select></label>
        <label>Roster file<input name="file" type="file" accept=".csv,.xlsx" required></label>
        <button class="secondary" type="button" id="template">Download CSV Template</button>
        <button class="primary">Preview Import</button>
        <ul id="import-preview"></ul>
        <button id="confirm-import" class="primary" type="button" hidden>Confirm Import</button>
      </form>
    </section>
    <section data-admin-view="exams" hidden>
      <ul id="exam-list"></ul>
      <form id="rubric-form" hidden>
        <label>Rubric criteria, one per line (label | maximum)
          <textarea name="rubric" rows="4" placeholder="Clarity | 10"></textarea>
        </label>
        <button class="primary">Save Rubric</button>
      </form>
      <form id="new-exam">
        <label>Exam title<input name="title" required maxlength="120"></label>
        <label>Subject<select name="subject"><option>English</option></select></label>
        <label>Academic year<select name="yearId" required></select></label>
        <fieldset><legend>Participating sections</legend><div id="exam-sections"></div></fieldset>
        <label>Opens (Dubai time)<input name="opensAt" type="datetime-local" required></label>
        <label>Closes (Dubai time)<input name="closesAt" type="datetime-local" required></label>
        <label>Instructions<textarea name="instructions" dir="auto" rows="3"></textarea></label>
        <label>Speaking prompt<textarea name="prompt" dir="auto" rows="3"></textarea></label>
        <label>Maximum mark<input name="maximumMark" type="number" min=".01" step=".01" value="20" required></label>
        <label>Minimum recording seconds<input name="minimumSeconds" type="number" min="1" max="360" value="120" required></label>
        <label>Maximum recording seconds<input name="maximumSeconds" type="number" min="1" max="360" value="240" required></label>
        <label class="check"><input name="teacherRetakes" type="checkbox"> Allow assigned teachers to open retakes</label>
        <button class="primary">Save Exam Draft</button>
      </form>
    </section>
    <section data-admin-view="results" hidden><p>Open Exam Roster to filter and play recordings.</p><ul id="current-results"></ul></section>
    <section data-admin-view="archive" hidden>
      <ul id="archive"></ul>
      <h2>Recording Retention</h2>
      <p id="retention-summary">No school retention policy is configured.</p>
      <form id="retention-form" method="post">
        <label>Days to keep audio after exam closing<input type="number" name="days" min="1" max="3650" required></label>
        <label>School policy reference<input name="reference" maxlength="200" required></label>
        <label class="check"><input type="checkbox" name="approved" required> The school has approved this policy.</label>
        <button class="secondary">Save Retention Policy</button>
      </form>
    </section>
    <section id="qr-print" hidden></section>
  `;

  const get = (id) => container.querySelector("#" + id);
  const report = (message) => { get("admin-status").textContent = message; };
  const admin = (operation, data) => action({ action: "admin", operation, data });
  const list = (id, values, render) => get(id).replaceChildren(...values.map((value) => {
    const item = document.createElement("li");
    render(item, value);
    return item;
  }));
  let catalog;
  let staged;
  let rubricExam;

  function options(select, entries) {
    const old = select.value;
    select.replaceChildren(new Option("Choose…", ""), ...entries.map(([id, label]) => new Option(label, id)));
    if (entries.some(([key]) => key === old)) select.value = old;
  }

  async function op(operation, data, success) {
    try {
      const result = await admin(operation, data);
      if (success) report(success);
      return result;
    } catch (error) {
      report(error.message);
      return null;
    }
  }

  function showGrades() {
    const selectedYear = get("grade-year").value;
    const container = get("grade-roster");
    const expanded = new Set(Array.from(container.querySelectorAll("details[open]"), (group) => group.dataset.grade));
    const grades = new Map();
    const students = new Map();
    for (const section of catalog.sections) {
      if (!grades.has(section.grade)) grades.set(section.grade, []);
      grades.get(section.grade).push(section);
    }
    for (const student of catalog.students) {
      if (student.year !== selectedYear) continue;
      if (!students.has(student.section)) students.set(student.section, []);
      students.get(student.section).push(student);
    }
    container.replaceChildren(...Array.from(grades, ([grade, sections]) => {
      const group = document.createElement("details");
      group.setAttribute("name", "grade-roster");
      group.dataset.grade = grade;
      group.open = expanded.has(grade);
      const summary = document.createElement("summary");
      const total = sections.reduce((count, section) => count + (students.get(section.id)?.length ?? 0), 0);
      summary.textContent = `${grade} · ${total} ${total === 1 ? "student" : "students"}`;
      group.append(summary);
      const table = document.createElement("table");
      table.className = "grade-table";
      table.setAttribute("aria-label", `${grade} students`);
      const headers = table.createTHead().insertRow();
      for (const heading of ["Student name", "ESIS number", "Section"]) {
        const cell = document.createElement("th");
        cell.scope = "col";
        cell.textContent = heading;
        headers.append(cell);
      }
      const body = table.createTBody();
      for (const section of sections) {
        for (const student of students.get(section.id) ?? []) {
          const row = body.insertRow();
          row.insertCell().textContent = englishStudentName(student.name);
          row.insertCell().textContent = student.number;
          row.insertCell().textContent = section.section;
        }
      }
      if (!total) {
        const cell = body.insertRow().insertCell();
        cell.colSpan = 3;
        cell.textContent = "No students enrolled for this year.";
      }
      group.append(table);
      return group;
    }));
  }

  async function qrLinks(exam) {
    const print = get("qr-print");
    print.hidden = false;
    print.replaceChildren();
    try {
      for (const id of exam.sections) {
        const section = catalog.sections.find((entry) => entry.id === id);
        const origin = ["127.0.0.1", "localhost"].includes(location.hostname)
          ? location.origin : "https://uipsspeaks.online";
        const url = new URL("/exam", origin);
        url.search = new URLSearchParams({ exam: exam.id, section: id });
        const block = document.createElement("article");
        const title = document.createElement("h3");
        title.textContent = `${exam.title} · ${section.grade} · ${section.section}`;
        const img = document.createElement("img");
        img.alt = "QR code for " + title.textContent;
        img.src = await qrImage(url.href, { width: 240, margin: 2 });
        const link = document.createElement("a");
        link.href = url.href;
        link.textContent = "Open Exam Link";
        block.append(title, img, link, actionButton("Copy Link", async () => {
          try { await navigator.clipboard.writeText(url.href); report("Exam link copied."); }
          catch { report("Copy was blocked. Open the link to copy its address."); }
        }));
        print.append(block);
      }
      print.append(actionButton("Print QR Codes", () => window.print()));
      print.scrollIntoView({ block: "nearest" });
    } catch (error) { report(error.message); }
  }

  async function exportResults(exam, format) {
    const rows = await op("export", { id: exam.id });
    if (!rows) return;
    const results = rows.map((row) => ({ ...row, "Submission time": stamp(row["Submission time"]) }));
    const headers = [
      "Student ID", "Name", "Grade", "Section", "Exam", "Subject", "Submission status", "Submission time",
      "Duration (seconds)", "Mark", "Maximum mark", "Marking teacher",
    ];
    if (format === "xlsx") {
      saveDownload("uips-exam-results.xlsx", new Blob([writeResultsXlsx(headers, results)], {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      }));
    } else saveCsv("uips-exam-results.csv", results, headers);
  }

  async function render() {
    catalog = await admin("catalog");
    const years = catalog.years.map((y) => [y.id, y.label]);
    const sections = catalog.sections.map((s) => [s.id, `${s.grade} · ${s.section}`]);
    container.querySelectorAll('select[name="yearId"]').forEach((select) => options(select, years));
    options(get("assign-form").elements.sectionId, sections);
    options(get("assign-form").elements.teacherId, catalog.teachers.map((t) => [t.id, t.name]));
    const gradeYear = get("grade-year");
    options(gradeYear, years);
    if (!gradeYear.value && years.length) gradeYear.value = years[0][0];
    gradeYear.options[0].disabled = true;
    list("year-list", catalog.years, (item, year) => { item.textContent = year.label; });
    list("teacher-list", catalog.teachers, (item, teacher) => {
      item.textContent = [teacher.name, teacher.email || "Email not available"].join(" · ");
      if (teacher.email && !teacher.linked) item.append(actionButton("Send Invitation", async () => {
        if (!confirm(`Send a school account invitation to ${teacher.email}?`)) return;
        if (await op("invite_teacher", { id: teacher.id }, "Invitation sent.")) await render();
      }));
      if (teacher.email) item.append(actionButton(teacher.linked ? "Create Password Reset Link" : "Create Setup Link", async () => {
        if (!confirm(`Create a private password link for ${teacher.name}?`)) return;
        const result = await op("invite_teacher", { id: teacher.id, mode: "link" },
          "Share this link privately with the named teacher.");
        if (!result?.link) return;
        get("teacher-link").value = result.link;
        get("teacher-link-label").hidden = false;
        get("teacher-link").focus();
        get("teacher-link").select();
        await render();
      }));
      const assignments = catalog.assignments.filter((assignment) => assignment.teacher_id === teacher.id);
      if (assignments.length) {
        const assignmentList = document.createElement("ul");
        for (const assignment of assignments) {
          const entry = document.createElement("li");
          const section = sections.find(([id]) => id === assignment.section_id)?.[1];
          const year = years.find(([id]) => id === assignment.academic_year_id)?.[1];
          entry.textContent = [year, section, assignment.subject].filter(Boolean).join(" · ");
          entry.append(actionButton("Remove Assignment", async () => {
            if (!confirm(`Remove this assignment for ${teacher.name}? This also removes access to its archived recordings.`)) return;
            if (await op("remove_assignment", {
              teacherId: teacher.id, yearId: assignment.academic_year_id,
              sectionId: assignment.section_id, subject: assignment.subject,
            }, "Teacher assignment removed.")) await render();
          }));
          assignmentList.append(entry);
        }
        item.append(assignmentList);
      }
    });
    showGrades();
    get("exam-sections").replaceChildren(...sections.map(([id, label]) => {
      const tag = document.createElement("label");
      tag.className = "check";
      const check = document.createElement("input");
      check.type = "checkbox";
      check.name = "sections";
      check.value = id;
      tag.append(check, label);
      return tag;
    }));
    const closed = (e) => e.state === "closed" || Date.parse(e.closes_at) <= Date.now();
    const upcoming = catalog.exams.filter((e) => e.state === "scheduled" && !closed(e))
      .sort((a, b) => Date.parse(a.opens_at) - Date.parse(b.opens_at));
    document.querySelector("#upcoming-exams").replaceChildren(...upcoming.map((exam) => {
      const row = document.createElement("li");
      const title = document.createElement("strong");
      title.textContent = exam.title;
      const date = document.createElement("span");
      date.textContent = `${exam.subject} · ${Date.parse(exam.opens_at) > Date.now() ? stamp(exam.opens_at) : "Open"}`;
      row.append(title, date);
      return row;
    }));
    if (!upcoming.length) {
      const empty = document.createElement("li");
      empty.textContent = "There are no open or upcoming exams.";
      document.querySelector("#upcoming-exams").append(empty);
    }
    list("exam-list", catalog.exams.filter((e) => e.state === "draft" || !closed(e)), (item, exam) => {
      const state = exam.state === "draft" ? "Draft" : Date.parse(exam.opens_at) > Date.now() ? "Scheduled" : "Open";
      item.textContent = `${exam.title} · ${exam.subject} · ${state} · ${stamp(exam.opens_at)}`;
      item.append(actionButton(exam.state === "draft" ? "Schedule Exam" : "Close Exam", async () => {
        const operation = exam.state === "draft" ? "schedule_exam" : "close_exam";
        if (!confirm(exam.state === "draft" ? "Use the current roster for this exam?" : "Close this exam to new recordings?")) return;
        if (await op(operation, { id: exam.id }, "Exam updated.")) { await render(); await refreshRoster(); }
      }));
      if (exam.state !== "draft") {
        item.append(actionButton("Section Links and QR Codes", () => qrLinks(exam)));
        item.append(actionButton("Generate Student Codes", async () => {
          if (!confirm("Generate new private codes for this exam? Any previous codes for it will stop working.")) return;
          const codes = await op("generate_codes", { id: exam.id }, "Codes downloaded. Give each student only their own code.");
          if (codes) saveCsv("uips-private-exam-codes.csv", codes.map(({ name, number, grade, section, code }) =>
            ({ name, number, grade, section, code })));
        }));
      } else {
        item.append(actionButton("Edit Rubric", () => {
          rubricExam = exam;
          const form = get("rubric-form");
          form.hidden = false;
          form.elements.rubric.value = (exam.rubric ?? []).map((criterion) =>
            `${criterion.label} | ${criterion.max}`).join("\n");
          form.elements.rubric.focus();
        }));
      }
    });
    for (const [id, include] of [["archive", closed], ["current-results", (e) => !closed(e)]]) {
      list(id, catalog.exams.filter((e) => e.state !== "draft" && include(e)), (item, exam) => {
        item.textContent = `${exam.title} · ${exam.subject}`;
        item.append(actionButton("Export CSV", () => exportResults(exam, "csv")),
          actionButton("Export XLSX", () => exportResults(exam, "xlsx")));
      });
    }
  }

  get("grade-year").addEventListener("change", showGrades);
  async function showRetention() {
    const policy = await op("get_retention");
    if (!policy?.keep_days) return;
    get("retention-summary").textContent = `${policy.keep_days} days · ${policy.reference}`;
    get("retention-form").elements.days.value = policy.keep_days;
    get("retention-form").elements.reference.value = policy.reference;
  }
  get("retention-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const fields = event.currentTarget.elements;
    const data = { days: fields.days.valueAsNumber, reference: fields.reference.value, approved: fields.approved.checked };
    if (await op("configure_retention", data, "School retention policy saved.")) {
      fields.approved.checked = false;
      await showRetention();
    }
  });
  get("rubric-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const rubric = form.elements.rubric.value.split("\n").map((line) => line.trim()).filter(Boolean).map((line) => {
      const [label, max] = line.split("|");
      return { label: label.trim(), max: Number(max) };
    });
    if (rubric.some((criterion) => !criterion.label || !Number.isFinite(criterion.max) || criterion.max <= 0)) {
      report("Each rubric line needs a label and positive maximum separated by |.");
      return;
    }
    if (rubric.length && Math.round(rubric.reduce((sum, criterion) => sum + criterion.max, 0) * 100) !==
        Math.round(Number(rubricExam.max_mark) * 100)) {
      report("Rubric maximums must add up to the exam's maximum mark.");
      return;
    }
    event.submitter.disabled = true;
    try {
      if (await op("configure_rubric", { id: rubricExam.id, rubric }, "Rubric saved.")) {
        form.hidden = true;
        await render();
      }
    } finally { event.submitter.disabled = false; }
  });
  for (const [id, operation] of [["year-form", "create_year"], ["assign-form", "assign"], ["new-exam", "create_exam"]]) {
    get(id).addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      const data = new FormData(form);
      const fields = Object.fromEntries(data);
      if (id === "new-exam") {
        fields.sections = data.getAll("sections");
        fields.opensAt += ":00+04:00";
        fields.closesAt += ":00+04:00";
        fields.teacherRetakes = data.has("teacherRetakes");
      }
      event.submitter.disabled = true;
      try {
        if (await op(operation, fields, "Saved.")) { form.reset(); await render(); }
      } finally { event.submitter.disabled = false; }
    });
  }

  const importForm = get("import-form");
  const confirmImport = get("confirm-import");
  importForm.addEventListener("change", () => { confirmImport.hidden = true; staged = undefined; });
  get("template").addEventListener("click", () => {
    const kind = importForm.elements.kind.value;
    saveCsv(`uips-${kind}-template.csv`, [], formats[kind]);
  });
  importForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    staged = undefined;
    confirmImport.hidden = true;
    try {
      const file = importForm.elements.file.files[0];
      const kind = importForm.elements.kind.value;
      if (file.size > 2_000_000) throw new Error("Choose a roster file smaller than 2 MB.");
      const cells = /\.xlsx$/i.test(file.name) ? await readXlsx(file) : parseCsv(await file.text());
      const clean = cells.map((row) => row.map((cell) => String(cell ?? "").trim()));
      const [header, ...body] = clean;
      if (!header || !formats[kind].every((field, index) => header[index]?.toLowerCase() === field.toLowerCase())) {
        throw new Error("The headers do not match the roster template.");
      }
      const seen = new Set();
      let invalid = false;
      const yearIds = new Map(catalog.years.map((year) => [year.label, year.id]));
      const existing = kind === "teachers" ? catalog.teachers : catalog.students;
      const rows = [];
      const preview = [];
      for (const [index, cells] of body.entries()) {
        if (!cells.some(Boolean)) continue;
        const [id, name, third, grade, section] = cells;
        const email = third?.toLowerCase() || null;
        const key = kind === "teachers" ? id : `${id}|${third}`;
        let error = !id || !name ? "ID and name are required." : seen.has(key) ? "Duplicate ID in file." : "";
        if (!error && kind === "teachers" && email) {
          if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) error = "School email is invalid.";
          if (seen.has(email) || existing.some((t) => t.email === email && t.id !== id)) error = "Email is already used.";
          seen.add(email);
        }
        if (!error && kind === "students" && (!yearIds.has(third) ||
            !catalog.sections.some((entry) => entry.grade === grade && entry.section === section))) {
          error = "Year, grade, or section does not match school labels.";
        }
        seen.add(key);
        const update = kind === "teachers" ? existing.some((t) => t.id === id)
          : existing.some((s) => s.number === id && s.year === yearIds.get(third));
        preview.push(`Row ${index + 2} · ${name || "Unnamed"} · ${error || (update ? "Update" : "Add")}`);
        if (error) invalid = true;
        rows.push(kind === "teachers" ? { id, name, email } : { id, name, year: third, grade, section });
      }
      list("import-preview", preview, (item, line) => { item.textContent = line; });
      if (!rows.length || rows.length > 1000) throw new Error("A file must contain 1–1,000 roster rows.");
      if (invalid) throw new Error("Correct the highlighted rows in the file and preview it again.");
      staged = { kind, rows };
      confirmImport.hidden = false;
      report(`${rows.length} rows ready to import.`);
    } catch (error) { report(error.message); }
  });
  confirmImport.addEventListener("click", async () => {
    if (!staged) return;
    confirmImport.disabled = true;
    try {
      if (await op("import_" + staged.kind, staged.rows, "Roster imported.")) {
        staged = undefined;
        confirmImport.hidden = true;
        get("import-preview").replaceChildren();
        importForm.reset();
        await render();
      }
    } finally { confirmImport.disabled = false; }
  });
  await render();
  return (view) => {
    for (const panel of container.querySelectorAll("[data-admin-view]")) panel.hidden = panel.dataset.adminView !== view;
    if (view !== "exams") get("qr-print").hidden = true;
    if (view !== "teachers") {
      get("teacher-link").value = "";
      get("teacher-link-label").hidden = true;
    }
    report("");
    if (view === "archive") void showRetention();
  };
}
