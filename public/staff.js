const form = document.querySelector("#sign-in");
const status = document.querySelector("#status");
const roster = document.querySelector("#roster");
const students = document.querySelector("#students");
const signOut = document.querySelector("#sign-out");
const filters = document.querySelector("#filters");
const marking = document.querySelector("#marking");
const markTitle = document.querySelector("#mark-title");
const markStatus = document.querySelector("#mark-status");
const markForm = document.querySelector("#mark-form");
const player = document.querySelector("#recording-player");
const retake = document.querySelector("#retake");
const admin = document.querySelector("#admin");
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
let staff;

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
  return rows.filter((row) => Array.from(filters.querySelectorAll("select")).every(
    (select) => !select.value || row[select.name] === select.value,
  ));
}

function showRoster() {
  const visible = filteredRows();
  const count = (value) => visible.filter((row) => row.submission_status === value).length;
  document.querySelector("#totals").textContent =
    `${visible.length} expected · ${visible.length - count("Missing")} submitted · ${count("Missing")} missing · ${count("Marked")} marked`;
  students.replaceChildren(...visible.map((row) => {
    const item = document.createElement("li");
    const caption = document.createElement("span");
    caption.textContent = [row.student_name, row.exam_title, row.grade_label, row.section_label,
      row.submission_status, ...(row.retake_open ? ["Retake open"] : [])].join(" · ");
    item.append(caption);
    if (row.official_attempt_id) item.append(button("Open Recording", () => openMark(row.official_attempt_id)));
    return item;
  }));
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
  showRoster();
}

async function openMark(id) {
  marking.hidden = false;
  markStatus.textContent = "Loading recording…";
  try {
    detail = await action({ action: "attempt", id });
    markTitle.textContent = detail.student;
    markTitle.focus();
    document.querySelector("#mark-meta").textContent =
      `${detail.title} · ${detail.grade} · ${detail.section} · ${Math.floor(detail.durationMs / 1000)} seconds · ${schoolTime.format(new Date(detail.submittedAt))}`;
    player.src = detail.audio;
    markForm.elements.mark.max = detail.maxMark;
    markForm.elements.mark.value = detail.mark ?? "";
    markForm.elements.feedback.value = detail.feedback ?? "";
    document.querySelector("#mark-label").firstChild.textContent = `Mark out of ${detail.maxMark} `;
    const criteria = detail.rubric?.criteria ?? [];
    document.querySelector("#rubric").hidden = !criteria.length;
    document.querySelector("#mark-label").hidden = Boolean(criteria.length);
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
    retake.hidden = !detail.canRetake || !detail.official;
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
    markStatus.textContent = error.message;
  }
}

markForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const trigger = event.submitter;
  trigger.disabled = true;
  try {
    const final = trigger.value === "final";
    const scores = Array.from(markForm.querySelectorAll('[name="rubricScore"]'), (field) => field.valueAsNumber);
    const mark = scores.length ? null : markForm.elements.mark.valueAsNumber;
    await action({ action: "mark", id: detail.id, mark, scores,
      feedback: markForm.elements.feedback.value, final });
    await refreshRoster();
    await openMark(detail.id);
    if (!final) markStatus.textContent = "Draft mark saved.";
  } catch (error) {
    markStatus.textContent = error.message;
  } finally {
    if (!detail?.finalizedAt || staff.role === "administrator") trigger.disabled = false;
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

document.querySelector("#refresh-audio").addEventListener("click", () => detail && openMark(detail.id));
document.querySelector("#next").addEventListener("click", () => {
  const unmarked = filteredRows().find((row) => row.official_attempt_id && row.official_attempt_id !== detail?.id
    && row.submission_status !== "Marked");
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
    staff = await call("login", Object.fromEntries(new FormData(form)));
    form.reset();
    form.hidden = true;
    roster.hidden = false;
    status.textContent = `Signed in as ${staff.full_name}.`;
    await refreshRoster();
    if (staff.role === "administrator") {
      const { mountAdmin } = await import("/admin.js");
      await mountAdmin(admin, action, refreshRoster);
    }
  } catch (error) {
    status.textContent = error.message;
  } finally {
    trigger.disabled = false;
  }
});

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
