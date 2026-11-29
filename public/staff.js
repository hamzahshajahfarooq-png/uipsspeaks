import { schoolSections, classLabel, termLabels } from "/workspace.js";

const form = document.querySelector("#sign-in");
const status = document.querySelector("#status");
const roster = document.querySelector("#roster");
const students = document.querySelector("#students");
const signOut = document.querySelector("#sign-out");
const filters = document.querySelector("#filters");
const statusFilters = document.querySelector("#status-filters");
const marking = document.querySelector("#marking");
const markTitle = document.querySelector("#mark-title");
const markStatus = document.querySelector("#mark-status");
const markForm = document.querySelector("#mark-form");
const player = document.querySelector("#recording-player");
const markSlider = document.querySelector("#mark-slider");
const markInput = markForm.elements.mark;
markSlider.addEventListener("input", () => { markInput.value = markSlider.value; });
markInput.addEventListener("input", () => { markSlider.value = markInput.value || "0"; });
const retake = document.querySelector("#retake");
const admin = document.querySelector("#admin");
const navigation = document.querySelector("#workspace-nav");
const overview = document.querySelector("#workspace-metrics");
const rosterPanel = document.querySelector("#roster-panel");
const sectionExport = document.querySelector("#section-results-export");
const scheduleYear = document.querySelector("#exam-schedule-year");
const scheduleTeachers = document.querySelector("#exam-teacher-choices");
const selectedTeachers = new Set();
const signInPanel = document.querySelector("#sign-in-panel");
const schoolTime = new Intl.DateTimeFormat("en-AE", {
  dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Dubai",
});
let workspace = {};
let selectedClass;
let rows = [];
let detail;
let markRequest = 0;
let staff;
let adminView;
let selectedView = "overview";
const intent = new URLSearchParams(location.search).get("role");
const passwordToggle = document.querySelector("#toggle-staff-password");
passwordToggle.addEventListener("click", () => {
  const field = form.elements.password;
  const showing = field.type === "password";
  field.type = showing ? "text" : "password";
  passwordToggle.textContent = showing ? "Hide" : "Show";
  passwordToggle.setAttribute("aria-label", showing ? "Hide password" : "Show password");
});
if (intent === "teacher" || intent === "admin") {
  document.querySelector("#sign-in-title").textContent = intent === "admin" ? "Administrator Sign In" : "Teacher Sign In";
  if (intent === "admin") {
    document.querySelector("#staff-sign-in-help").textContent = "Sign in with your administrator account.";
    document.querySelector(".staff-card-help").hidden = true;
  }
}

const coreViews = {
  overview: ["Overview", "Assigned exam activity and class totals."],
  classes: ["My Classes", "Open an assigned class to view students and recordings."],
  roster: ["Exam Roster", "See exam dates and the grades taking each exam."],
  results: ["Recordings & Results", "Play recordings and download results for your assigned classes."],
  archive: ["Archive", "Review closed exams and their recordings."],
};

async function call(path, body) {
  const response = await fetch(`/api/staff/${path}`, body === undefined ? {} : {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  return result;
}

const action = (data) => call("action", data);

function button(text, handler) {
  const element = document.createElement("button");
  element.type = "button";
  element.className = "secondary";
  element.textContent = text;
  element.addEventListener("click", handler);
  return element;
}

function filteredRows({ includeAllSubmissions = false } = {}) {
  const activeFilters = Array.from(filters.querySelectorAll("select"))
    .filter(select => !includeAllSubmissions || select.name !== "submission_status");
  return rows.filter((row) =>
    (!selectedClass || (row.grade_label === selectedClass.grade && row.section_label === selectedClass.section &&
      row.year_label === selectedClass.year && row.subject === selectedClass.subject)) &&
    (selectedView !== "archive" || row.window_status === "Closed") &&
    activeFilters.every((select) => {
      const values = Array.from(select.selectedOptions, option => option.value).filter(Boolean);
      if (!values.length) return true;
      if (select.name === "submission_status") return values.includes(row.submission_status === "Missing" ? "Missing" : "Submitted");
      if (select.name === "term") return values.includes(row.term ? String(row.term) : "exam:" + row.exam_id);
      if (select.name === "section_label") return values.includes(JSON.stringify([row.grade_label, row.section_label]));
      return values.includes(row[select.name]);
    }));
}

function showRoster() {
  const statusFilter = filters.querySelector('[name="submission_status"]');
  for (const control of statusFilters.querySelectorAll("button")) {
    control.setAttribute("aria-pressed", String(control.dataset.status === statusFilter?.value));
  }
  const visible = filteredRows();
  const count = (value) => visible.filter((row) => row.submission_status === value).length;
  document.querySelector("#totals").textContent =
    `${visible.length} expected · ${visible.length - count("Missing")} submitted · ${count("Missing")} missing · ${count("Marked")} marked`;
  const summary = document.querySelector("#grade-submission-summary");
  summary.hidden = staff.role !== "administrator" || selectedView !== "results";
  if (!summary.hidden) showGradeResults();
  overview.replaceChildren(...[
    ["Expected", visible.length], ["Submitted", visible.length - count("Missing")],
    ["Missing", count("Missing")], ["Marked", count("Marked")],
  ].map(([label, value]) => {
    const card = document.createElement("div");
    card.className = "metric";
    const number = document.createElement("strong");
    number.textContent = value;
    const caption = document.createElement("span");
    caption.textContent = label;
    card.append(number, caption);
    return card;
  }));
  students.replaceChildren(...visible.map((row) => {
    const item = document.createElement("li");
    const caption = document.createElement("span");
    caption.className = "student-identity";
    const name = document.createElement("strong");
    name.dir = "auto";
    name.textContent = row.student_name;
    const context = document.createElement("small");
    context.dir = "auto";
    context.textContent = [row.exam_title, row.subject, row.grade_label, row.section_label].join(" · ");
    const state = document.createElement("span");
    state.className = "student-status";
    state.dataset.status = row.submission_status;
    state.textContent = row.retake_open ? `${row.submission_status} · Retake open` : row.submission_status;
    caption.append(name, context);
    const identity = document.createElement("span");
    identity.className = "roster-identity";
    const avatar = document.createElement("span");
    avatar.className = "roster-avatar";
    avatar.setAttribute("aria-hidden", "true");
    avatar.textContent = row.student_name.trim().split(/\s+/).slice(0, 2).map((part) => Array.from(part)[0]).join("");
    identity.append(avatar, caption);
    item.append(identity, state);
    if (row.official_attempt_id) item.append(button("Open Recording", () => openMark(row.official_attempt_id)));
    return item;
  }));
  if (!visible.length) {
    const item = document.createElement("li");
    item.className = "student-empty";
    item.textContent = staff?.role === "teacher" && !workspace.assignments?.length
      ? "No classes have been assigned to you. Please contact the school administrator."
      : rows.length ? "No students match these filters." : "There are no exams on this roster yet.";
    students.append(item);
  }
}

function showGradeResults() {
  const groups = new Map();
  for (const row of filteredRows({ includeAllSubmissions: true })) {
    const key = JSON.stringify([row.exam_id, row.grade_label]);
    if (!groups.has(key)) groups.set(key, { title: row.exam_title, grade: row.grade_label, expected: 0, submitted: 0 });
    const group = groups.get(key);
    group.expected += 1;
    if (row.submission_status !== "Missing") group.submitted += 1;
  }
  const values = [...groups.values()].sort((a, b) =>
    a.title.localeCompare(b.title) || a.grade.localeCompare(b.grade, "en", { numeric: true }));
  const body = document.querySelector("#grade-submission-rows");
  body.replaceChildren();
  for (const {title, grade, expected, submitted} of values) {
    const row = body.insertRow();
    for (const field of [title, grade, expected, submitted, expected - submitted]) row.insertCell().textContent = field;
  }
  if (!values.length) {
    const cell = body.insertRow().insertCell();
    cell.colSpan = 5;
    cell.textContent = "Student totals will appear after an exam is scheduled.";
  }
}

function schoolYearLabel(label) {
  return label.replace(/^(\d{4})[-–](\d{4})$/, "$1/$2");
}

function examTiming(exam) {
  const values = [];
  if (exam.opens_at) values.push("Opens " + schoolTime.format(new Date(exam.opens_at)));
  if (exam.closes_at) values.push("Closes " + schoolTime.format(new Date(exam.closes_at)));
  return values.length ? values.join(" · ") + " (Dubai time)" : "Dates to be set";
}

function createdLabel(exam) {
  return exam.created_at ? "Created " + schoolTime.format(new Date(exam.created_at)) + " (Dubai time)" : "";
}

function overviewExam(exam, state) {
  const item = document.createElement("li");
  const disclosure = document.createElement("details");
  disclosure.className = "overview-exam-details";
  const summary = document.createElement("summary");
  const title = document.createElement("strong");
  title.textContent = exam.title;
  const info = document.createElement("span");
  info.textContent = [exam.subject, state, examTiming(exam), createdLabel(exam)].filter(Boolean).join(" · ");
  summary.append(title, info);
  const grades = exam.grades ?? [];
  const gradeText = document.createElement("p");
  gradeText.textContent = grades.length ? grades.length + (grades.length === 1 ? " grade · " : " grades · ") + grades.join(", ")
    : "No grades selected";
  const yearText = document.createElement("p");
  yearText.textContent = "Academic year " + schoolYearLabel(exam.year_label);
  disclosure.append(summary, gradeText, yearText, button("View in Exam Roster", () => {
    selectedTeachers.clear();
    showExamScheduleFilters();
    scheduleYear.value = exam.academic_year_id;
    showExamSchedule();
    navigation.querySelector('[data-view="roster"]').click();
    document.getElementById("schedule-" + exam.id)?.focus();
  }));
  if (adminView) {
    disclosure.append(button(exam.state === "draft" ? "Edit Draft" : "Edit Dates", () => {
      navigation.querySelector('[data-view="exams"]').click();
      adminView.editExam(exam);
    }));
    disclosure.append(button("Delete Exam", () => adminView.removeExam(exam, message => {
      document.querySelector("#overview-draft-status").textContent = message;
    })));
  }
  item.append(disclosure);
  return item;
}

function showExamOverview() {
  const now = Date.now();
  const items = (workspace.exams ?? []).filter(e => !e.removed_at && e.state === "scheduled" && Date.parse(e.closes_at) > now)
    .map(exam => overviewExam(exam, Date.parse(exam.opens_at) > now ? "Upcoming" : "Open"));
  if (!items.length) {
    const empty = document.createElement("li");
    empty.textContent = "There are no open or upcoming exams.";
    items.push(empty);
  }
  document.querySelector("#upcoming-exams").replaceChildren(...items);
  const drafts = (workspace.exams ?? []).filter(exam => !exam.removed_at && exam.state === "draft");
  document.querySelector("#planned-exams").hidden = selectedView !== "overview" || staff.role !== "administrator" || !drafts.length;
  document.querySelector("#draft-exams").replaceChildren(...drafts.map(exam => overviewExam(exam, "Draft")));
}

function showExamSchedule() {
  const now = Date.now();
  const matches = (workspace.exams ?? []).filter(exam => !exam.removed_at && (!scheduleYear.value || scheduleYear.value === exam.academic_year_id) &&
    (!selectedTeachers.size || exam.assigned_teacher_ids?.some(teacher => selectedTeachers.has(teacher))));
  const items = matches.map(exam => {
    const item = document.createElement("li");
    item.id = "schedule-" + exam.id;
    item.tabIndex = -1;
    const content = document.createElement("div");
    const title = document.createElement("strong");
    title.textContent = exam.title;
    const schedule = document.createElement("p");
    const state = exam.state === "draft" ? "Draft"
      : exam.state === "closed" || Date.parse(exam.closes_at) <= now ? "Closed"
        : Date.parse(exam.opens_at) > now ? "Upcoming" : "Open";
    schedule.textContent = [exam.subject, schoolYearLabel(exam.year_label), state, examTiming(exam)].join(" · ");
    const grades = document.createElement("p");
    grades.textContent = exam.grades?.length ? exam.grades.join(", ") : "No grades selected";
    content.append(title, schedule, grades);
    item.append(content);
    return item;
  });
  if (!items.length) {
    const empty = document.createElement("li");
    empty.textContent = scheduleYear.value || selectedTeachers.size ? "No exams match the selected filters." : "No exams are available yet.";
    items.push(empty);
  }
  document.querySelector("#exam-schedule").replaceChildren(...items);
}

function showExamScheduleFilters() {
  const year = scheduleYear.value;
  scheduleYear.replaceChildren(new Option("All Years", ""), ...(workspace.years ?? []).map(entry =>
    new Option(schoolYearLabel(entry.label), entry.id)));
  if ([...scheduleYear.options].some(option => option.value === year)) scheduleYear.value = year;
  const teachers = workspace.teachers ?? [];
  for (const id of selectedTeachers) if (!teachers.some(teacher => teacher.id === id)) selectedTeachers.delete(id);
  const teacherBox = (text, id) => {
    const label = document.createElement("label");
    const input = document.createElement("input");
    input.type = "checkbox";
    input.value = id;
    input.checked = id ? selectedTeachers.has(id) : selectedTeachers.size === 0;
    label.append(input, text);
    return label;
  };
  scheduleTeachers.replaceChildren(teacherBox("All Teachers", ""), ...teachers.map(teacher => teacherBox(teacher.name, teacher.id)));
  document.querySelector("#exam-schedule-teachers").hidden = !teachers.length;
}

scheduleYear.addEventListener("change", showExamSchedule);
scheduleTeachers.addEventListener("change", (event) => {
  const input = event.target;
  if (!input.value) {
    selectedTeachers.clear();
    for (const other of scheduleTeachers.querySelectorAll('input[value]:not([value=""])')) other.checked = false;
  } else if (input.checked) selectedTeachers.add(input.value);
  else selectedTeachers.delete(input.value);
  scheduleTeachers.querySelector('input[value=""]').checked = selectedTeachers.size === 0;
  showExamSchedule();
});

async function refreshRoster() {
  const previous = Object.fromEntries(Array.from(filters.querySelectorAll("select"),
    select => [select.name, Array.from(select.selectedOptions, option => option.value)]));
  [rows, workspace] = await Promise.all([call("roster"), call("catalog")]);
  showExamOverview();
  showExamScheduleFilters();
  showExamSchedule();
  showSectionExports();
  const sections = schoolSections(workspace.sections ?? []);
  const grades = [...new Set(sections.map(section => section.grade))];
  const legacy = (workspace.exams ?? []).filter(exam => !exam.term && exam.state !== "draft")
    .map(exam => ["exam:" + exam.id, exam.title + " · " + exam.subject + " · " + exam.year_label]);
  const options = (entries) => entries.map(value => [value, value]);
  const definitions = [
    ["year_label","Academic Year","All Years",(workspace.years ?? []).map(year => [year.label, schoolYearLabel(year.label)])],
    ["term","Exam","All Exams",[...termLabels,...legacy]],
    ["subject","Subject","All Subjects",options(["English","Arabic"])],
    ["grade_label","Grade","All Grades",options(grades),true],
    ["section_label","Section","All Sections",[],true],
    ["submission_status","Submission Status","All",[["Submitted","Submitted"],["Missing","Not Submitted"]]],
    ["window_status","Exam Window","All Windows",options(["Open","Upcoming","Closed"])],
    ["marking_teacher_id","Marking Teacher","All Teachers",(workspace.teachers ?? []).map(teacher => [teacher.id,teacher.name])],
  ];
  function setOptions(select, entries, selected, all) {
    select.replaceChildren(new Option(all, ""), ...entries.map(([value, label]) => new Option(label, value)));
    for (const option of select.options) option.selected = selected?.includes(option.value) ?? false;
    if (!select.selectedOptions.length) select.options[0].selected = true;
  }
  function updateSections(selected) {
    const gradeControl = filters.querySelector('[name="grade_label"]');
    const selectedGrades = Array.from(gradeControl.selectedOptions, option => option.value).filter(Boolean);
    const sectionControl = filters.querySelector('[name="section_label"]');
    const available = sections.filter(section => !selectedGrades.length || selectedGrades.includes(section.grade));
    setOptions(sectionControl, available.map(section => [JSON.stringify([section.grade,section.section]),classLabel(section)]), selected,"All Sections");
  }
  filters.replaceChildren(...definitions.map(([name,title,all,entries,multiple]) => {
    const label = document.createElement("label");
    label.textContent = title;
    const select = document.createElement("select");
    select.name = name;
    select.multiple = Boolean(multiple);
    if (multiple) select.size = 4;
    setOptions(select,entries,previous[name],all);
    select.addEventListener("change", () => {
      if (multiple && select.value === "" && select.selectedOptions.length > 1) select.options[0].selected = false;
      if (name === "grade_label") {
        const selected = filters.querySelector('[name="section_label"]').selectedOptions;
        updateSections(Array.from(selected, option => option.value));
      }
      showRoster();
    });
    label.append(select);
    return label;
  }));
  updateSections(previous.section_label);
  const statuses = filters.querySelector('[name="submission_status"]');
  statusFilters.replaceChildren(...Array.from(statuses.options, (option) => {
    const control = button(option.textContent, () => {
      statuses.value = option.value;
      showRoster();
    });
    control.dataset.status = option.value;
    return control;
  }));
  statusFilters.hidden = statuses.options.length < 2;
  showRoster();
}

function updateExportClasses() {
  const select = sectionExport.elements.section;
  const choice = select.value;
  const exam = workspace.exams?.find(entry => entry.id === sectionExport.elements.exam.value);
  const options = (workspace.sections ?? []).filter(entry => exam?.section_ids?.includes(entry.id))
    .sort((a, b) => classLabel(a).localeCompare(classLabel(b), "en", { numeric: true }));
  select.replaceChildren(new Option("Choose a class", ""), ...options.map(entry => new Option(classLabel(entry), entry.id)));
  if (options.some(entry => entry.id === choice)) select.value = choice;
  else if (options.length === 1) select.value = options[0].id;
  sectionExport.querySelector("button").disabled = !select.value;
}

function showSectionExports() {
  sectionExport.hidden = !["results", "archive"].includes(selectedView);
  if (sectionExport.hidden) return;
  const inArchive = selectedView === "archive";
  const exams = (workspace.exams ?? []).filter(exam => exam.state !== "draft" && exam.section_ids?.length &&
    (!inArchive || exam.state === "closed" || Date.parse(exam.closes_at) <= Date.now()));
  const control = sectionExport.elements.exam;
  const previous = control.value;
  control.replaceChildren(new Option("Choose an exam", ""), ...exams.map(exam =>
    new Option([exam.title, exam.subject, schoolYearLabel(exam.year_label)].join(" · "), exam.id)));
  if (exams.some(exam => exam.id === previous)) control.value = previous;
  else if (exams.length === 1) control.value = exams[0].id;
  updateExportClasses();
}

sectionExport.elements.exam.addEventListener("change", updateExportClasses);
sectionExport.elements.section.addEventListener("change", () => {
  sectionExport.querySelector("button").disabled = !sectionExport.elements.section.value;
});

sectionExport.addEventListener("submit", async event => {
  event.preventDefault();
  const { exam, section } = sectionExport.elements;
  const trigger = event.submitter;
  const feedback = document.querySelector("#class-export-status");
  trigger.disabled = true;
  feedback.textContent = "";
  const className = section.selectedOptions[0].textContent;
  try {
    const data = await action({ action: "section_results", exam: exam.value, section: section.value });
    const { resultsHeaders, writeResultsXlsx } = await import("/vendor/admin-tools.js");
    const results = data.map(row => ({
      ...row, "Submission time": row["Submission time"] ? schoolTime.format(new Date(row["Submission time"])) : "",
    }));
    const workbook = new Blob([writeResultsXlsx(resultsHeaders, results)], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });
    const url = URL.createObjectURL(workbook);
    const download = document.createElement("a");
    download.href = url;
    download.download = "uips-" + className.toLowerCase().replace(/[^a-z0-9]+/g, "-") + "-results.xlsx";
    download.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    feedback.textContent = "Class results downloaded.";
  } catch (error) {
    feedback.textContent = error.message;
  } finally {
    trigger.disabled = !section.value;
  }
});

function showClasses() {
  const panel = document.querySelector("#my-classes");
  if (selectedView !== "classes") { panel.hidden = true; return; }
  panel.hidden = false;
  const assigned = (workspace.assignments ?? []).flatMap(assignment => {
    const section = workspace.sections.find(entry => entry.id === assignment.section_id);
    const year = workspace.years.find(entry => entry.id === assignment.academic_year_id);
    return section && year ? [{...section, year: year.label, subject: assignment.subject}] : [];
  });
  panel.replaceChildren(...assigned.map(entry => button([classLabel(entry),entry.year,entry.subject].join(" · "), () => {
    selectedClass = entry;
    for (const label of filters.querySelectorAll("label")) {
      const select = label.querySelector("select");
      for (const option of select.options) option.selected = option.value === "";
    }
    rosterPanel.hidden = false;
    showRoster();
  })));
  if (!assigned.length) panel.textContent = "No classes have been assigned to you. Please contact the school administrator.";
}
function navigate(view, views, { focus = true } = {}) {
  selectedView = view;
  selectedClass = undefined;
  const adminSection = staff.role === "administrator" && !["overview", "roster"].includes(view);
  const title = document.querySelector("#workspace-title");
  const [label, subtitle] = views[view];
  title.textContent = view === "overview"
    ? staff.role === "administrator" ? "Administrator Dashboard" : "Teacher Dashboard"
    : label;
  title.tabIndex = -1;
  document.querySelector("#workspace-subtitle").textContent = view === "overview" && staff.role === "administrator"
    ? "Monitor school exam activity and manage the next speaking session." : subtitle;
  rosterPanel.hidden = view === "roster" || view === "classes" || (adminSection && !["results", "archive"].includes(view));
  document.querySelector("#exam-roster-summary").hidden = view !== "roster";
  showClasses();
  showSectionExports();
  overview.hidden = view !== "overview";
  document.querySelector("#exam-overview").hidden = view !== "overview";
  showExamOverview();
  marking.hidden = true;
  markRequest += 1;
  detail = undefined;
  player.removeAttribute("src");
  player.load();
  admin.hidden = !adminSection;
  if (adminSection) adminView?.showView(view);
  if (!rosterPanel.hidden) {
    const filter = filters.querySelector('[name="window_status"]');
    if (filter) filter.value = view === "archive" ? "Closed" : "";
    showRoster();
  }
  navigation.querySelectorAll("button").forEach((button) => {
    if (button.dataset.view === view) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  });
  if (focus) title.focus({ preventScroll: true });
}

async function showWorkspace(profile) {
  staff = profile;
  signInPanel.hidden = true;
  roster.hidden = false;
  document.body.classList.add("workspace-active");
  document.querySelector("#account").hidden = false;
  document.querySelector("#account-name").textContent = profile.full_name;
  document.querySelector("#workspace-role").textContent = profile.role === "administrator" ? "School administration" : "Teacher workspace";
  status.textContent = "";
  let views = coreViews;
  if (profile.role === "administrator") {
    const { mountAdmin, adminViews } = await import("/admin.js");
    adminView = await mountAdmin(admin, action, refreshRoster);
    views = { overview: coreViews.overview, roster: coreViews.roster, ...adminViews };
  }
  navigation.replaceChildren(...Object.entries(views).map(([key, [label]]) => {
    const control = button(label, () => navigate(key, views));
    control.dataset.view = key;
    return control;
  }));
  await refreshRoster();
  navigate(selectedView, views, { focus: false });
}

async function openMark(id) {
  const request = ++markRequest;
  detail = undefined;
  marking.hidden = false;
  markTitle.textContent = "Recording";
  document.querySelector("#mark-meta").textContent = "";
  document.querySelector("#previous").replaceChildren();
  document.querySelector("#deleted-audio").hidden = true;
  document.querySelector("#refresh-audio").hidden = true;
  markForm.hidden = true;
  player.hidden = true;
  player.removeAttribute("src");
  player.load();
  markStatus.textContent = "Loading recording…";
  try {
    const loaded = await action({ action: "attempt", id });
    if (request !== markRequest) return;
    detail = loaded;
    markForm.hidden = false;
    markTitle.textContent = detail.student;
    markTitle.focus();
    document.querySelector("#mark-meta").textContent =
      `${detail.title} · ${detail.grade} · ${detail.section} · ${Math.floor(detail.durationMs / 1000)} seconds · ${schoolTime.format(new Date(detail.submittedAt))}`;
    player.hidden = !detail.audio;
    document.querySelector("#refresh-audio").hidden = !detail.audio;
    document.querySelector("#deleted-audio").hidden = !detail.retention?.deletedAt;
    if (detail.audio) player.src = detail.audio;
    markForm.elements.mark.max = detail.maxMark;
    markForm.elements.mark.value = detail.mark ?? "";
    markForm.elements.feedback.value = detail.feedback ?? "";
    document.querySelector("#mark-label").firstChild.textContent = `Mark out of ${detail.maxMark} `;
    const criteria = detail.rubric?.criteria ?? [];
    document.querySelector("#rubric").hidden = !criteria.length;
    document.querySelector("#mark-label").hidden = Boolean(criteria.length);
    document.querySelector("#mark-slider-label").hidden = Boolean(criteria.length);
    markSlider.max = detail.maxMark;
    markSlider.value = detail.mark ?? "0";
    markForm.elements.mark.required = !criteria.length;
    document.querySelector("#rubric-scores").replaceChildren(...criteria.map((criterion, index) => {
      const label = document.createElement("label");
      label.textContent = `${criterion.label} (out of ${criterion.max})`;
      label.dir = "auto";
      const input = document.createElement("input");
      input.type = "number";
      input.name = "rubricScore";
      input.min = "0";
      input.max = criterion.max;
      input.step = ".01";
      input.required = true;
      input.value = detail.rubric.scores?.[index] ?? "";
      label.append(input);
      return label;
    }));
    const displayRow = rows.find((row) => row.official_attempt_id === detail.id);
    retake.hidden = !detail.canRetake || !detail.official || displayRow?.window_status !== "Open";
    for (const control of markForm.querySelectorAll("input,textarea,button[type=submit],button[name=submit]")) {
      control.disabled = Boolean(detail.finalizedAt && staff.role !== "administrator");
    }
    document.querySelector("#previous").replaceChildren(...detail.previous.map((attempt) => {
      const item = document.createElement("li");
      item.append(button(`Attempt ${attempt.number}${attempt.official ? " (official)" : ""}`, () => openMark(attempt.id)));
      return item;
    }));
    markStatus.textContent = detail.finalizedAt
      ? `Finalized by ${detail.teacher} on ${schoolTime.format(new Date(detail.finalizedAt))}.` : "";
  } catch (error) {
    if (request === markRequest) markStatus.textContent = error.message;
  }
}

markForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!detail || markForm.hidden) return;
  const currentId = detail.id;
  const request = markRequest;
  const trigger = event.submitter;
  trigger.disabled = true;
  try {
    const final = trigger.value === "final";
    const scores = Array.from(markForm.querySelectorAll('[name="rubricScore"]'), (field) => field.valueAsNumber);
    const mark = scores.length ? null : markForm.elements.mark.valueAsNumber;
    await action({ action: "mark", id: currentId, mark, scores,
      feedback: markForm.elements.feedback.value, final });
    await refreshRoster();
    if (request === markRequest) {
      await openMark(currentId);
      if (!final && detail?.id === currentId) markStatus.textContent = "Draft mark saved.";
    }
  } catch (error) {
    if (request === markRequest) markStatus.textContent = error.message;
  } finally {
    if (request === markRequest && (!detail?.finalizedAt || staff.role === "administrator")) trigger.disabled = false;
  }
});

retake.addEventListener("click", async () => {
  if (!confirm("Open a retake and keep the previous attempt and mark?")) return;
  try {
    await action({ action: "retake", id: detail.id });
    await refreshRoster();
    markStatus.textContent = "Retake opened.";
  } catch (error) {
    markStatus.textContent = error.message;
  }
});

document.querySelector("#refresh-audio").addEventListener("click", () => {
  if (!detail?.audio) return;
  markStatus.textContent = "";
  player.load();
});
player.addEventListener("error", () => {
  if (detail && !player.hidden) markStatus.textContent = "Audio could not load. Select Refresh Audio before marking.";
});
document.querySelector("#next").addEventListener("click", () => {
  const visible = filteredRows();
  const position = visible.findIndex((row) => row.official_attempt_id === detail?.id);
  const unmarked = visible.slice(position + 1).find((row) => row.official_attempt_id && row.submission_status !== "Marked");
  if (unmarked) void openMark(unmarked.official_attempt_id);
  else markStatus.textContent = "No other unmarked recordings match your filters.";
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const trigger = event.submitter;
  trigger.disabled = true;
  status.textContent = "Signing in…";
  try {
    const profile = await call("login", Object.fromEntries(new FormData(form)));
    form.reset();
    await showWorkspace(profile);
  } catch (error) {
    status.textContent = error.message;
  } finally {
    trigger.disabled = false;
  }
});

call("me").then((profile) => {
  if (!staff) return showWorkspace(profile);
}).catch(() => {});

signOut.addEventListener("click", async () => {
  signOut.disabled = true;
  try {
    await call("logout", {});
    location.replace("/staff");
  } catch (error) {
    status.textContent = error.message;
  } finally {
    signOut.disabled = false;
  }
});
