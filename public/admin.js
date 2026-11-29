import { qrImage, resultsHeaders, writeResultsXlsx } from "/vendor/admin-tools.js";
import { mountTeacherCards } from "/teacher-cards.js";
import { schoolSections, classLabel, termLabels } from "/workspace.js";
import { englishStudentName } from "/student-name.js";

export const adminViews = {
  years: ["Academic Years", "Set up the years used to organize exams and enrollments."],
  grades: ["Grades & Sections", "Expand a grade to see its students by section."],
  teachers: ["Teachers", "Assign subjects and classes, and prepare staff access."],
  exams: ["Exams", "Schedule exams and generate one QR code and link per section."],
  results: ["Recordings & Results", "Access current exam results and export submission and marking data."],
  archive: ["Archive", "Find closed exams and export their results."],
};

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
        <button type="reset" class="secondary">Clear</button>
      </form>
    </section>
    <section data-admin-view="grades" hidden>
      <label>Academic year<select id="grade-year"></select></label>
      <div id="grade-roster" class="grade-roster"></div>
    </section>
    <section data-admin-view="teachers" hidden>
      <section class="teacher-card-panel" aria-labelledby="teacher-accounts-title">
        <h2 id="teacher-accounts-title">Teacher Sign-In Cards</h2>
        <p>Preview an individual card, or select several teachers to print together.</p>
        <div class="teacher-card-toolbar">
          <label><input id="select-teachers" type="checkbox"> Select All</label>
          <span id="selected-teachers" aria-live="polite"></span>
          <button type="button" class="primary" id="preview-selected">Print Selected Cards</button>
        </div>
        <ul id="teacher-accounts" class="teacher-card-list"></ul>
        <p id="teacher-selection-note" role="status"></p>
      </section>
      <dialog id="teacher-card-dialog" aria-labelledby="teacher-card-title">
        <div class="teacher-card-dialog-header">
          <h2 id="teacher-card-title">Preview Sign-In Card</h2>
          <button id="close-cards" class="secondary" type="button" autofocus>Close</button>
        </div>
        <p id="teacher-card-note"></p>
        <ul id="teacher-card-previews" class="teacher-card-previews"></ul>
        <p id="teacher-card-status" role="status"></p>
        <div class="teacher-card-dialog-actions">
          <button id="generate-cards" class="primary" type="button">Generate Card</button>
          <button id="print-cards" class="primary" type="button" hidden>Print Card</button>
          <button id="bulk-card-pdf" class="secondary" type="button" hidden>Bulk Download PDF</button>
        </div>
      </dialog>
      <h2>Class Assignments</h2>
      <ul id="teacher-list"></ul>
      <form id="assign-form">
        <label>Teacher<select name="teacherId" required></select></label>
        <label>Academic year<select name="yearId" required></select></label>
        <label>Section<select name="sectionId" required></select></label>
        <label>Subject<select name="subject"><option>English</option><option>Arabic</option></select></label>
        <button class="primary">Add Assignment</button>
      </form>
    </section>
    <section data-admin-view="exams" hidden>
      <h2>Created Exams</h2>
      <div class="exam-list-filters">
        <label>Academic year<select id="exam-admin-year"></select></label>
        <label>Exam status<select id="exam-admin-state">
          <option value="">All Statuses</option>
          <option>Draft</option><option>Upcoming</option><option>Open</option>
          <option>Closed</option><option>Submitted</option><option>Deleted</option>
        </select></label>
      </div>
      <ul id="exam-list"></ul>
      <p id="empty-exam-list" hidden>No exams match the selected year and status.</p>
      <form id="exam-window" hidden>
        <h3 id="exam-window-title">Edit Exam Dates</h3>
        <label>Opens (Dubai time)<input name="opensAt" type="datetime-local" required></label>
        <label>Closes (Dubai time)<input name="closesAt" type="datetime-local" required></label>
        <label class="check" id="reopen-exam-option" hidden><input name="reopen" type="checkbox"> Reopen this exam with these dates</label>
        <button class="primary">Save Exam Dates</button>
        <button class="secondary" type="button" id="cancel-exam-window">Cancel</button>
      </form>
      <button type="button" class="primary" id="create-exam">Create New Exam</button>
      <form id="rubric-form" hidden>
        <label>Rubric criteria, one per line (label | maximum)
          <textarea name="rubric" rows="4" placeholder="Clarity | 10"></textarea>
        </label>
        <button class="primary">Save Rubric</button>
      </form>
      <form id="new-exam">
        <h3 id="exam-form-title">Create Exam Draft</h3>
        <label>Term<select name="term" required></select></label>
        <label>Exam title<input name="title" required maxlength="120"></label>
        <label>Subject<select name="subject"><option>English</option><option>Arabic</option></select></label>
        <label>Academic year<select name="yearId" required></select></label>
        <fieldset><legend>Participating sections</legend><button type="button" class="secondary" id="select-sections">Select All Sections</button><div id="exam-sections"></div></fieldset>
        <label>Opens (Dubai time)<input name="opensAt" type="datetime-local"></label>
        <label>Closes (Dubai time)<input name="closesAt" type="datetime-local"></label>
        <label>Instructions<textarea name="instructions" dir="auto" rows="3"></textarea></label>
        <label>Speaking prompt<textarea name="prompt" dir="auto" rows="3"></textarea></label>
        <label>Maximum mark<input name="maximumMark" type="number" min=".01" step=".01" value="5" required></label>
        <label>Minimum recording seconds<input name="minimumSeconds" type="number" min="1" max="360" value="120" required></label>
        <label>Maximum recording seconds<input name="maximumSeconds" type="number" min="1" max="360" value="240" required></label>
        <label class="check"><input name="teacherRetakes" type="checkbox"> Allow assigned teachers to open retakes</label>
        <button class="primary">Save Exam Draft</button>
        <button type="reset" class="secondary">Clear</button>
      </form>
    </section>
    <section data-admin-view="results" hidden><ul id="current-results"></ul></section>
    <section data-admin-view="archive" hidden>
      <ul id="archive"></ul>
    </section>
    <section id="qr-print" hidden></section>
  `;

  const get = (id) => container.querySelector("#" + id);
  const report = (message) => { get("admin-status").textContent = message; };
  const admin = (operation, data) => action({ action: "admin", operation, data });
  const showTeacherAccounts = mountTeacherCards(container.querySelector('[data-admin-view="teachers"]'), admin);
  const list = (id, values, render) => get(id).replaceChildren(...values.map((value) => {
    const item = document.createElement("li");
    render(item, value);
    return item;
  }));
  let catalog;
  let rubricExam;
  let qrRequest = 0;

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
    for (const section of schoolSections(catalog.sections)) {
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
        const sectionStudents = students.get(section.id) ?? [];
        const summaryCell = body.insertRow().insertCell();
        summaryCell.colSpan = 3;
        summaryCell.textContent = classLabel(section) + " · " + sectionStudents.length + " enrolled";
        for (const student of sectionStudents) {
          const row = body.insertRow();
          row.insertCell().textContent = englishStudentName(student.name);
          row.insertCell().textContent = student.number.startsWith("UIPS-TEST-") ? "" : student.number;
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
    const request = ++qrRequest;
    const links = await op("section_links", { id: exam.id });
    if (!links || request !== qrRequest) return;
    if (!links.length) { report("This exam has no participating sections."); return; }
    const print = get("qr-print");
    print.hidden = false;
    print.replaceChildren();
    report(exam.state === "draft" ? "These section links will become available to students after you schedule the exam."
      : "Share each link only with its class.");
    try {
      const bySection = new Map(links.map(entry => [entry.section, entry.link]));
      for (const section of schoolSections(catalog.sections.filter(entry => bySection.has(entry.id)))) {
        const origin = ["127.0.0.1", "localhost"].includes(location.hostname)
          ? location.origin : "https://uipsspeaks.online";
        const url = new URL("/exam", origin);
        url.hash = new URLSearchParams({ section: bySection.get(section.id) });
        const block = document.createElement("article");
        const title = document.createElement("h3");
        title.textContent = `${exam.title} · ${section.grade} · ${section.section}`;
        const img = document.createElement("img");
        img.alt = "QR code for " + title.textContent;
        img.src = await qrImage(url.href, { width: 240, margin: 2 });
        if (request !== qrRequest || print.hidden) return;
        const link = document.createElement("a");
        link.href = url.href;
        link.textContent = "Open Exam Link";
        const address = document.createElement("p");
        address.className = "section-qr-address";
        address.textContent = url.href;
        block.append(title, img, address, link, actionButton("Copy Link", async () => {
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
    if (format === "xlsx") {
      saveDownload("uips-exam-results.xlsx", new Blob([writeResultsXlsx(resultsHeaders, results)], {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      }));
    } else saveCsv("uips-exam-results.csv", results, resultsHeaders);
  }

  async function removeExam(exam, notify = report) {
    if (!confirm('Delete "' + exam.title + '" from the exam list? Saved recordings and results will stay in Archive.')) return;
    try {
      await admin("remove_exam", { id: exam.id });
      if (get("new-exam").dataset.id === exam.id) get("new-exam").reset();
      if (get("exam-window").dataset.id === exam.id) get("exam-window").hidden = true;
      if (rubricExam?.id === exam.id) get("rubric-form").hidden = true;
      get("qr-print").hidden = true;
      await render();
      await refreshRoster();
      notify("Exam deleted from the list.");
    } catch (error) {
      notify(error.message);
    }
  }

  function filterExamList() {
    const year = get("exam-admin-year").value;
    const state = get("exam-admin-state").value;
    let visible = 0;
    for (const item of get("exam-list").children) {
      const matchesState = state === "Submitted" ? item.dataset.submitted === "true" && item.dataset.state !== "Deleted"
        : state ? item.dataset.state === state : item.dataset.state !== "Deleted";
      item.hidden = Boolean((year && item.dataset.year !== year) || !matchesState);
      if (!item.hidden) visible += 1;
    }
    get("empty-exam-list").hidden = visible > 0;
  }

  const localTime = (time) => time ? new Date(Date.parse(time) + 4 * 3600000).toISOString().slice(0,16) : "";

  function editExam(exam) {
    exam = catalog.exams.find(entry => entry.id === exam.id);
    if (!exam || exam.removed_at) return;
    if (exam.state !== "draft") {
      const form = get("exam-window");
      form.dataset.id = exam.id;
      form.elements.opensAt.value = localTime(exam.opens_at);
      form.elements.closesAt.value = localTime(exam.closes_at);
      form.elements.reopen.checked = false;
      get("reopen-exam-option").hidden = exam.state !== "closed";
      get("exam-window-title").textContent = "Edit Dates · " + exam.title;
      form.hidden = false;
      form.elements.opensAt.focus();
      return;
    }
    const form = get("new-exam");
    form.dataset.id = exam.id;
    form.elements.term.required = Boolean(exam.term);
    get("exam-form-title").textContent = "Edit Draft · " + exam.title;
    form.querySelector(".primary").textContent = "Save Draft Changes";
    for (const [field, value] of Object.entries({term: exam.term, title: exam.title, subject: exam.subject,
      yearId: exam.academic_year_id, instructions: exam.instructions, prompt: exam.prompt,
      opensAt: localTime(exam.opens_at), closesAt: localTime(exam.closes_at),
      maximumMark: exam.max_mark, minimumSeconds: exam.min_seconds, maximumSeconds: exam.max_seconds})) {
      form.elements[field].value = value ?? "";
    }
    form.elements.teacherRetakes.checked = exam.teacher_retakes;
    form.querySelectorAll("[name=sections]").forEach(check => { check.checked = exam.sections.includes(check.value); });
    form.elements.title.focus();
  }

  async function render() {
    catalog = await admin("catalog");
    const accounts = await admin("teacher_accounts");
    showTeacherAccounts(catalog.teachers, Array.isArray(accounts) ? accounts : []);
    const years = catalog.years.map((y) => [y.id, y.label]);
    const sections = catalog.sections.map((s) => [s.id, `${s.grade} · ${s.section}`]);
    container.querySelectorAll('select[name="yearId"]').forEach((select) => options(select, years));
    options(get("assign-form").elements.sectionId, sections);
    options(get("assign-form").elements.teacherId, catalog.teachers.map((t) => [t.id, t.name]));
    const gradeYear = get("grade-year");
    options(gradeYear, years);
    const schoolYear = catalog.years.find(y => /^2026[-–/]2027$/.test(y.label)) ?? catalog.years.find(y => !/^TEST/i.test(y.label)) ?? catalog.years[0];
    if (!gradeYear.value && schoolYear) gradeYear.value = schoolYear.id;
    const examYear = get("exam-admin-year");
    const previousExamYear = examYear.options.length ? examYear.value : schoolYear?.id;
    options(examYear, years);
    examYear.options[0].textContent = "All Years";
    if (previousExamYear) examYear.value = previousExamYear;
    gradeYear.options[0].disabled = true;
    list("year-list", catalog.years, (item, year) => {
      item.textContent = [year.label, year.starts_on, year.ends_on].filter(Boolean).join(" · ");
      item.append(actionButton("Edit Dates", () => {
        const form = get("year-form");
        form.dataset.id = year.id;
        form.elements.label.value = year.label;
        form.elements.label.readOnly = true;
        form.elements.startsOn.value = year.starts_on ?? "";
        form.elements.endsOn.value = year.ends_on ?? "";
        form.querySelector(".primary").textContent = "Save Academic Year Dates";
        form.elements.startsOn.focus();
      }));
    });
    list("teacher-list", catalog.teachers, (item, teacher) => {
      item.textContent = [teacher.name, teacher.email || "Email not available"].join(" · ");
      const assignments = catalog.assignments.filter((assignment) => assignment.teacher_id === teacher.id);
      if (assignments.length) {
        const assignmentList = document.createElement("ul");
        for (const assignment of assignments) {
          const entry = document.createElement("li");
          const section = sections.find(([id]) => id === assignment.section_id)?.[1];
          const year = years.find(([id]) => id === assignment.academic_year_id)?.[1];
          entry.textContent = [year, section, assignment.subject].filter(Boolean).join(" · ");
          const assignedExams = catalog.exams.filter(exam => exam.academic_year_id === assignment.academic_year_id &&
            exam.subject === assignment.subject && exam.sections.includes(assignment.section_id));
          const tests = document.createElement("p");
          tests.className = "assignment-exams";
          tests.textContent = assignedExams.length ? assignedExams.map(exam =>
            exam.title + (exam.state === "draft" ? " (Draft)" : "")).join(" · ") : "No speaking test assigned yet.";
          entry.append(tests);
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
    get("exam-sections").replaceChildren(...schoolSections(catalog.sections).map(({ id, grade, section }) => {
      const tag = document.createElement("label");
      tag.className = "check";
      const check = document.createElement("input");
      check.type = "checkbox";
      check.name = "sections";
      check.value = id;
      tag.append(check, classLabel({ grade, section }));
      return tag;
    }));
    const closed = (e) => e.state === "closed" || Date.parse(e.closes_at) <= Date.now();
    list("exam-list", catalog.exams, (item, exam) => {
      const state = exam.removed_at ? "Deleted" : exam.state === "draft" ? "Draft"
        : closed(exam) ? "Closed" : Date.parse(exam.opens_at) > Date.now() ? "Upcoming" : "Open";
      item.dataset.year = exam.academic_year_id;
      item.dataset.state = state;
      item.dataset.submitted = Boolean(exam.submitted_count > 0);
      const title = document.createElement("strong");
      title.textContent = exam.title;
      const details = document.createElement("p");
      details.textContent = [exam.subject, state, (exam.submitted_count ?? 0) + " submitted",
        exam.opens_at && "Opens " + stamp(exam.opens_at), exam.closes_at && "Closes " + stamp(exam.closes_at),
        exam.created_at && "Created " + stamp(exam.created_at)].filter(Boolean).join(" · ");
      const controls = document.createElement("div");
      controls.className = "exam-list-actions";
      item.append(title, details, controls);
      if (state === "Deleted") {
        controls.append(actionButton("Restore Exam", async () => {
          if (await op("restore_exam", { id: exam.id }, "Exam restored.")) {
            get("exam-admin-state").value = "";
            await render();
            await refreshRoster();
          }
        }));
        return;
      }
      controls.append(actionButton(state === "Draft" ? "Edit Draft" : "Edit Dates", () => editExam(exam)),
        actionButton("Delete Exam", () => removeExam(exam)));
      if (state !== "Closed") {
        controls.append(actionButton(state === "Draft" ? "Schedule Exam" : "Close Exam", async () => {
          const operation = state === "Draft" ? "schedule_exam" : "close_exam";
          if (!confirm(state === "Draft" ? "Use the current roster for this exam?" : "Close this exam to new recordings?")) return;
          if (await op(operation, { id: exam.id }, "Exam updated.")) { await render(); await refreshRoster(); }
        }));
        controls.append(actionButton("Section Links and QR Codes", () => qrLinks(exam)));
      }
      if (state === "Draft") {
        controls.append(actionButton("Edit Rubric", () => {
          rubricExam = exam;
          const form = get("rubric-form");
          form.hidden = false;
          form.elements.rubric.value = (exam.rubric ?? []).map(criterion =>
            criterion.label + " | " + criterion.max).join("\n");
          form.elements.rubric.focus();
        }));
      }
    });
    filterExamList();
    for (const [id, include] of [["archive", closed], ["current-results", (e) => !closed(e)]]) {
      list(id, catalog.exams.filter((e) => e.state !== "draft" && include(e)), (item, exam) => {
        item.textContent = `${exam.title} · ${exam.subject}`;
        item.append(actionButton("Export CSV", () => exportResults(exam, "csv")),
          actionButton("Export XLSX", () => exportResults(exam, "xlsx")));
      });
    }
  }

  get("grade-year").addEventListener("change", showGrades);
  get("exam-admin-year").addEventListener("change", filterExamList);
  get("exam-admin-state").addEventListener("change", filterExamList);
  get("cancel-exam-window").addEventListener("click", () => { get("exam-window").hidden = true; });
  get("exam-window").addEventListener("submit", async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = form.elements;
    if (fields.reopen.checked && !confirm("Reopen this exam with these dates? Earlier recordings and marks will stay available.")) return;
    event.submitter.disabled = true;
    try {
      if (await op("update_exam_window", {
        id: form.dataset.id, opensAt: fields.opensAt.value + ":00+04:00",
        closesAt: fields.closesAt.value + ":00+04:00", reopen: fields.reopen.checked,
      }, "Exam dates saved.")) {
        form.hidden = true;
        await render();
        await refreshRoster();
      }
    } finally {
      event.submitter.disabled = false;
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
  const draftForm = get("new-exam");
  get("create-exam").addEventListener("click", () => {
    get("exam-window").hidden = true;
    draftForm.reset();
    draftForm.elements.term.focus();
  });
  options(draftForm.elements.term, termLabels);
  draftForm.elements.term.addEventListener("change", () => {
    if (!draftForm.elements.title.value || termLabels.some(([, title]) => title === draftForm.elements.title.value))
      draftForm.elements.title.value = draftForm.elements.term.selectedOptions[0].textContent;
  });
  get("select-sections").addEventListener("click", () => {
    draftForm.querySelectorAll("[name=sections]").forEach(check => { check.checked = true; });
  });
  draftForm.addEventListener("reset", () => {
    delete draftForm.dataset.id;
    draftForm.elements.term.required = true;
    get("exam-form-title").textContent = "Create Exam Draft";
    draftForm.querySelector(".primary").textContent = "Save Exam Draft";
  });
  get("year-form").addEventListener("reset", (event) => {
    const form = event.currentTarget;
    delete form.dataset.id;
    form.elements.label.readOnly = false;
    form.querySelector(".primary").textContent = "Add Academic Year";
  });
  for (const [id, operation] of [["year-form", "create_year"], ["assign-form", "assign"], ["new-exam", "create_exam"]]) {
    get(id).addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      const data = new FormData(form);
      const fields = Object.fromEntries(data);
      if (id === "new-exam") {
        fields.sections = data.getAll("sections");
        if (fields.opensAt) fields.opensAt += ":00+04:00";
        if (fields.closesAt) fields.closesAt += ":00+04:00";
        fields.teacherRetakes = data.has("teacherRetakes");
      }
      if (form.dataset.id) fields.id = form.dataset.id;
      const saveOperation = fields.id ? operation.replace("create_", "update_") : operation;
      event.submitter.disabled = true;
      try {
        if (await op(saveOperation, fields, "Saved.")) {
          if (id === "new-exam") get("exam-admin-year").value = fields.yearId;
          form.reset();
          await render();
          await refreshRoster();
        }
      } finally { event.submitter.disabled = false; }
    });
  }

  await render();
  function showView(view) {
    for (const panel of container.querySelectorAll("[data-admin-view]")) panel.hidden = panel.dataset.adminView !== view;
    if (view !== "exams") {
      qrRequest += 1;
      get("qr-print").hidden = true;
    }
    report("");
  }
  return { showView, removeExam, editExam };
}
