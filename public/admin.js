import { qrImage, writeResultsXlsx } from "/vendor/admin-tools.js";
import { schoolSections, classLabel, termLabels } from "/workspace.js";

export const adminViews = {
  years: ["Academic Years", "Set up the years used to organize exams and enrollments."],
  grades: ["Grades & Sections", "Expand a grade to see its students by section."],
  teachers: ["Teachers", "Assign subjects and classes, and prepare staff access."],
  exams: ["Exams", "Schedule exams, generate section QR codes, and issue private student codes."],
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
      <h2>Teacher Accounts</h2>
      <p>Temporary passwords expire after 24 hours. Download and share each teacher’s details privately.</p>
      <button type="button" class="secondary" id="generate-logins">Generate Teacher Logins</button>
      <ul id="teacher-accounts"></ul>
      <h2>Class Assignments</h2>
      <ul id="teacher-list"></ul>
      <label id="teacher-link-label" hidden>Private teacher setup link
        <input id="teacher-link" type="url" readonly autocomplete="off">
      </label>
      <form id="assign-form">
        <label>Teacher<select name="teacherId" required></select></label>
        <label>Academic year<select name="yearId" required></select></label>
        <label>Section<select name="sectionId" required></select></label>
        <label>Subject<select name="subject"><option>English</option><option>Arabic</option></select></label>
        <button class="primary">Add Assignment</button>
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
          row.insertCell().textContent = student.name;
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

  async function downloadTeacherLogins(ids, reset = false) {
    const usernames = Object.fromEntries(Array.from(get("teacher-accounts").querySelectorAll("[data-username]"),
      input => [input.dataset.username, input.value.trim().toLowerCase()]));
    const generated = await op("generate_teacher_logins", { ids, reset, usernames });
    if (!generated) return;
    if (generated.credentials.length) {
      saveCsv("uips-private-teacher-logins.csv", generated.credentials.map(credential => ({
        "Teacher Full Name": catalog.teachers.find(teacher => teacher.id === credential.id).name,
        "Login": credential.login, "Temporary Password": credential.password, "Sign-In URL": credential.url,
      })));
    }
    await render();
    report(generated.skipped.length
      ? generated.credentials.length + " downloaded. " + generated.skipped.length + " skipped or unavailable."
      : "Private login details downloaded. Share each teacher’s own details separately.");
  }

  function showTeacherAccounts(accounts) {
    list("teacher-accounts", catalog.teachers, (item, teacher) => {
      const account = accounts.find(entry => entry.id === teacher.id);
      if (!account) return;
      const label = document.createElement("label");
      const check = document.createElement("input");
      check.type = "checkbox";
      check.value = teacher.id;
      check.disabled = account.status !== "No Login";
      label.append(check, " " + teacher.name + " · " + account.status);
      item.append(label);
      if (!account.email && !account.login) {
        const alias = document.createElement("input");
        alias.value = teacher.id.toLowerCase();
        alias.dataset.username = teacher.id;
        alias.setAttribute("aria-label", "School username for " + teacher.name);
        item.append(alias);
      }
      if (account.status === "No Login") {
        item.append(actionButton("Generate and Download Login", () => downloadTeacherLogins([teacher.id])));
      } else {
        item.append(actionButton("Reset Password and Download", () => {
          if (confirm("Reset the password for " + teacher.name + "?")) return downloadTeacherLogins([teacher.id], true);
        }));
      }
    });
  }

  async function render() {
    catalog = await admin("catalog");
    const accounts = await admin("teacher_accounts");
    showTeacherAccounts(Array.isArray(accounts) ? accounts : []);
    const years = catalog.years.map((y) => [y.id, y.label]);
    const sections = catalog.sections.map((s) => [s.id, `${s.grade} · ${s.section}`]);
    container.querySelectorAll('select[name="yearId"]').forEach((select) => options(select, years));
    options(get("assign-form").elements.sectionId, sections);
    options(get("assign-form").elements.teacherId, catalog.teachers.map((t) => [t.id, t.name]));
    const gradeYear = get("grade-year");
    options(gradeYear, years);
    if (!gradeYear.value && years.length) gradeYear.value = (catalog.years.find(y => /^2026[-–]2027$/.test(y.label)) ?? catalog.years.find(y => !/^TEST/i.test(y.label)) ?? catalog.years[0]).id;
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
        item.append(actionButton("Edit Draft", () => {
          const form = get("new-exam");
          form.dataset.id = exam.id;
          const localTime = (time) => time ? new Date(Date.parse(time) + 4 * 3600000).toISOString().slice(0,16) : "";
          for (const [field, value] of Object.entries({term: exam.term, title: exam.title, subject: exam.subject,
            yearId: exam.academic_year_id, instructions: exam.instructions, prompt: exam.prompt,
            opensAt: localTime(exam.opens_at), closesAt: localTime(exam.closes_at),
            maximumMark: exam.max_mark, minimumSeconds: exam.min_seconds, maximumSeconds: exam.max_seconds})) {
            form.elements[field].value = value ?? "";
          }
          form.elements.teacherRetakes.checked = exam.teacher_retakes;
          form.querySelectorAll("[name=sections]").forEach(check => { check.checked = exam.sections.includes(check.value); });
          form.elements.title.focus();
        }));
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
  get("generate-logins").addEventListener("click", async (event) => {
    const ids = Array.from(get("teacher-accounts").querySelectorAll("input[type=checkbox]:checked"), check => check.value);
    if (!ids.length) { report("Select one or more teachers without a login."); return; }
    const button = event.currentTarget;
    button.disabled = true;
    try { await downloadTeacherLogins(ids); } finally { button.disabled = false; }
  });
  const draftForm = get("new-exam");
  options(draftForm.elements.term, termLabels);
  draftForm.elements.term.addEventListener("change", () => {
    if (!draftForm.elements.title.value || termLabels.some(([, title]) => title === draftForm.elements.title.value))
      draftForm.elements.title.value = draftForm.elements.term.selectedOptions[0].textContent;
  });
  get("select-sections").addEventListener("click", () => {
    draftForm.querySelectorAll("[name=sections]").forEach(check => { check.checked = true; });
  });
  draftForm.addEventListener("reset", () => { delete draftForm.dataset.id; });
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
        if (await op(saveOperation, fields, "Saved.")) { form.reset(); await render(); await refreshRoster(); }
      } finally { event.submitter.disabled = false; }
    });
  }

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
