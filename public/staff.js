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
const deleteAudio = document.querySelector("#delete-audio");
const admin = document.querySelector("#admin");
const navigation = document.querySelector("#workspace-nav");
const overview = document.querySelector("#workspace-metrics");
const rosterPanel = document.querySelector("#roster-panel");
const signInPanel = document.querySelector("#sign-in-panel");
const schoolTime = new Intl.DateTimeFormat("en-AE", {
  dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Dubai",
});
const filterFields = {
  year_label: "Academic year", exam_title: "Exam", subject: "Subject", grade_label: "Grade",
  section_label: "Section", submission_status: "Submission status",
  window_status: "Exam window", student_name: "Student", marking_teacher: "Marking teacher",
};
let rows = [];
let detail;
let markRequest = 0;
let staff;
let adminView;
let selectedView = "overview";
const intent = new URLSearchParams(location.search).get("role");
if (intent === "teacher" || intent === "admin") {
  document.querySelector("#sign-in-title").textContent = intent === "admin" ? "Administrator Sign In" : "Teacher Sign In";
}

const coreViews = {
  overview: ["Overview", "Assigned exam activity and class totals."],
  roster: ["Exam Roster", "Filter by exam, class, or submission status to find the next recording."],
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

function filteredRows() {
  const activeFilters = Array.from(filters.querySelectorAll("select"));
  return rows.filter((row) =>
    (selectedView !== "archive" || row.window_status === "Closed") &&
    activeFilters.every((select) => !select.value || row[select.name] === select.value));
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
    context.textContent = [row.exam_title, row.grade_label, row.section_label].join(" · ");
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
    item.textContent = rows.length ? "No students match these filters." : "There are no exams on this roster yet.";
    students.append(item);
  }
}

async function refreshRoster() {
  const previous = Object.fromEntries(Array.from(filters.querySelectorAll("select"), (s) => [s.name, s.value]));
  rows = await call("roster");
  filters.replaceChildren(...Object.entries(filterFields).map(([key, title]) => {
    const label = document.createElement("label");
    label.textContent = title;
    const select = document.createElement("select");
    select.name = key;
    select.append(new Option("All", ""), ...Array.from(new Set(rows.map((row) => row[key]).filter(Boolean))).sort().map((value) =>
      new Option(value, value)));
    if (Array.from(select.options).some((option) => option.value === previous[key])) select.value = previous[key];
    select.addEventListener("change", showRoster);
    label.append(select);
    return label;
  }));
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

function navigate(view, views, { focus = true } = {}) {
  selectedView = view;
  const adminSection = staff.role === "administrator" && !["overview", "roster"].includes(view);
  const title = document.querySelector("#workspace-title");
  const [label, subtitle] = views[view];
  title.textContent = view === "overview"
    ? staff.role === "administrator" ? "Administrator Dashboard" : "Teacher Dashboard"
    : label;
  title.tabIndex = -1;
  document.querySelector("#workspace-subtitle").textContent = view === "overview" && staff.role === "administrator"
    ? "Monitor school exam activity and manage the next speaking session." : subtitle;
  rosterPanel.hidden = adminSection;
  overview.hidden = view !== "overview";
  document.querySelector("#exam-overview").hidden = view !== "overview" || staff.role !== "administrator";
  marking.hidden = true;
  markRequest += 1;
  detail = undefined;
  player.removeAttribute("src");
  player.load();
  admin.hidden = !adminSection;
  if (adminSection) adminView?.(view);
  if (!adminSection) {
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
    deleteAudio.hidden = !detail.retention?.eligible;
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
deleteAudio.addEventListener("click", async () => {
  if (!detail?.retention?.eligible ||
      !confirm("Permanently delete this recording under the approved retention policy? Marks and submission history will be kept.")) return;
  deleteAudio.disabled = true;
  try {
    await action({ action: "delete_audio", id: detail.id });
    await openMark(detail.id);
    markStatus.textContent = "Recording deleted. Marks and submission history are preserved.";
  } catch (error) {
    markStatus.textContent = error.message;
  } finally {
    deleteAudio.disabled = false;
  }
});
document.querySelector("#next").addEventListener("click", () => {
  const visible = filteredRows();
  const position = visible.findIndex((row) => row.official_attempt_id === detail?.id);
  const unmarked = visible.slice(position + 1).find((row) => row.official_attempt_id && row.submission_status !== "Marked");
  if (unmarked) void openMark(unmarked.official_attempt_id);
  else markStatus.textContent = "No other unmarked recordings match your filters.";
});

document.querySelector("#recover").addEventListener("click", async () => {
  if (!form.elements.email.reportValidity()) return;
  try {
    const result = await call("recover", { email: form.elements.email.value });
    status.textContent = result.message;
  } catch (error) {
    status.textContent = error.message;
  }
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const trigger = form.querySelector("button");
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
