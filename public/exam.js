const form = document.querySelector("#choose-student");
const status = document.querySelector("#exam-status");
const details = document.querySelector("#student-details");
const sectionLink = new URLSearchParams(location.hash.slice(1)).get("section");
const mic = document.querySelector("#mic-check");
const record = document.querySelector("#record");
const submit = document.querySelector("#submit");
const retry = document.querySelector("#retry");
const timer = document.querySelector("#timer");
const micStatus = document.querySelector("#mic-status");
const progress = document.querySelector("#upload-progress");
const recordingControls = document.querySelector("#recording-controls");
const confirmation = document.querySelector("#confirm-student");
const waveform = document.querySelector("#recording-wave");
const localTime = new Intl.DateTimeFormat("en-AE", {
  dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Dubai",
});
let student;
let stream;
let context;
let capture;
let session;
let sessionKey;
let limits;
let frames = 0;
let chunks = [];
let recording;

function warnBeforeLeaving(event) {
  event.preventDefault();
  event.returnValue = "";
}

async function identifySession(rosterId) {
  const material = new TextEncoder().encode(JSON.stringify([sectionLink, rosterId]));
  const digest = await crypto.subtle.digest("SHA-256", material);
  sessionKey = "uips-recording-" + Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  try {
    session = sessionStorage.getItem(sessionKey) || undefined;
  } catch {
    session = undefined;
  }
}

async function read(response) {
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  return data;
}

async function post(path, body) {
  return read(await fetch(`/api/exam/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }));
}

let sectionInfo;

async function loadExam() {
  if (!sectionLink) {
    status.textContent = "Scan your class QR code or open the exam link shared by your teacher.";
    return;
  }
  status.textContent = "Opening your class exam…";
  try {
    sectionInfo = await post("entry", { sectionLink });
    document.querySelector("#exam-title").textContent = sectionInfo.title;
    document.querySelector("#exam-subject").textContent = sectionInfo.subject;
    document.querySelector("#exam-instructions").textContent = sectionInfo.instructions;
    document.querySelector("#exam-class").textContent = sectionInfo.grade + " · " + sectionInfo.section;
    if (sectionInfo.state !== "open") {
      status.textContent = sectionInfo.state === "closed" ? "This exam has closed."
        : sectionInfo.opensAt ? "This exam opens on " + localTime.format(new Date(sectionInfo.opensAt)) + " Dubai time."
          : "Your teacher has not opened this exam yet.";
      return;
    }
    if (!sectionInfo.students.length) {
      status.textContent = "There are no students on this section list. Ask your teacher to check the link.";
      return;
    }
    form.elements.student.replaceChildren(new Option("Select your name", ""), ...sectionInfo.students.map(entry =>
      new Option(entry.name, entry.id)));
    form.hidden = false;
    status.textContent = "";
  } catch (error) {
    status.textContent = error.message;
  }
}

document.querySelector("#confirm-details").addEventListener("click", () => {
  confirmation.hidden = true;
  recordingControls.hidden = false;
  mic.focus();
});

document.querySelector("#change-student").addEventListener("click", () => {
  student = undefined;
  session = undefined;
  details.hidden = true;
  form.hidden = false;
  status.textContent = "";
  form.elements.student.focus();
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const choice = sectionInfo?.students.find(entry => entry.id === form.elements.student.value);
  if (!choice) return;
  const button = event.submitter;
  button.disabled = true;
  try {
    await identifySession(choice.id);
    student = choice;
    form.hidden = true;
    document.querySelector("#student-name").textContent = student.name;
    document.querySelector("#student-section").textContent = sectionInfo.grade + " · " + sectionInfo.section;
    document.querySelector("#student-exam").textContent = sectionInfo.title + " · " + sectionInfo.subject;
    details.hidden = false;
    confirmation.querySelector("h2").focus();
    status.textContent = session
      ? "You can restart your recording before the deadline. Audio from the previous page is unavailable."
      : "";
  } catch {
    status.textContent = "Could not prepare your recording. Try again in an updated browser.";
  } finally {
    button.disabled = false;
  }
});

mic.addEventListener("click", async () => {
  mic.disabled = true;
  try {
    if (!navigator.mediaDevices?.getUserMedia || !window.AudioContext || !window.AudioWorkletNode) {
      throw new Error("Recording is unavailable in this browser. Try an updated browser or another device.");
    }
    context = new AudioContext();
    await context.resume();
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
    });
    await context.audioWorklet.addModule("/pcm-worklet.js");
    record.disabled = false;
    micStatus.textContent = "Microphone connected. Press Record when you are ready.";
  } catch (error) {
    stream?.getTracks().forEach((track) => track.stop());
    if (context && context.state !== "closed") await context.close();
    mic.disabled = false;
    micStatus.textContent = error.name === "NotAllowedError"
      ? "Allow microphone access in your browser settings, then check again."
      : error.message;
  }
});

record.addEventListener("click", async () => {
  record.disabled = true;
  try {
    await context.resume();
    session ||= Array.from(crypto.getRandomValues(new Uint8Array(32)), (v) => v.toString(16).padStart(2, "0")).join("");
    try { sessionStorage.setItem(sessionKey, session); } catch { /* Keep the active session in memory. */ }
    limits = await post("start", { sectionLink, student: student.id, session });
    const maximum = Math.min(limits.maxSeconds * 8000, Math.floor((limits.maxBytes - 44) / 2));
    if (maximum < limits.minSeconds * 8000) throw new Error("This exam's recording settings are invalid. Contact your teacher.");
    document.querySelector("#deadline").textContent = `Submit by ${localTime.format(new Date(limits.deadline))} Dubai time.`;
    capture = new AudioWorkletNode(context, "speaking-recorder", { processorOptions: { maximum } });
    capture.port.onmessage = ({ data }) => {
      if (data === "done") {
        void finishCapture();
        return;
      }
      chunks.push(data);
      frames += data.length;
      const last = data.length - 1;
      waveform.setAttribute("points", Array.from({ length: 25 }, (_, index) =>
        `${index * 10},${21 - data[Math.round(index * last / 24)] * 20 / 32768}`).join(" "));
      const duration = Math.floor(frames / 8000);
      timer.textContent = `${Math.floor(duration / 60)}:${String(duration % 60).padStart(2, "0")}`;
      document.querySelector("#recording-dial").setAttribute("stroke-dashoffset", String(Math.max(0, 100 * (1 - frames / maximum))));
      if (frames >= limits.minSeconds * 8000 && submit.disabled && !recording) {
        submit.disabled = false;
        micStatus.textContent = "Minimum recording time reached. You can continue or submit now.";
      }
    };
    context.createMediaStreamSource(stream).connect(capture).connect(context.destination);
    window.addEventListener("beforeunload", warnBeforeLeaving);
    recordingControls.dataset.state = "recording";
    micStatus.textContent = "Recording…";
  } catch (error) {
    record.disabled = Boolean(limits);
    micStatus.textContent = error.message;
  }
});

submit.addEventListener("click", () => {
  submit.disabled = true;
  capture.port.postMessage("stop");
});

function waveHeader(size) {
  const buffer = new ArrayBuffer(44);
  const header = new DataView(buffer);
  for (const [offset, tag] of [[0, "RIFF"], [8, "WAVE"], [12, "fmt "], [36, "data"]]) {
    for (let i = 0; i < 4; i += 1) header.setUint8(offset + i, tag.charCodeAt(i));
  }
  header.setUint32(4, size + 36, true);
  header.setUint32(16, 16, true);
  header.setUint16(20, 1, true);
  header.setUint16(22, 1, true);
  header.setUint32(24, 8000, true);
  header.setUint32(28, 16000, true);
  header.setUint16(32, 2, true);
  header.setUint16(34, 16, true);
  header.setUint32(40, size, true);
  return buffer;
}

async function finishCapture() {
  submit.disabled = true;
  stream.getTracks().forEach((track) => track.stop());
  await context.close();
  recording = new Blob([waveHeader(frames * 2), ...chunks], { type: "audio/wav" });
  chunks = [];
  await sendRecording();
}

function upload(url) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    xhr.setRequestHeader("Content-Type", recording.type);
    xhr.timeout = 90000;
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) progress.value = (event.loaded / event.total) * 100;
    };
    xhr.onload = () => resolve(xhr.status);
    xhr.onerror = xhr.ontimeout = () => reject(new Error("Upload interrupted."));
    xhr.send(recording);
  });
}

async function sendRecording() {
  if (!recording || recordingControls.dataset.state === "uploading") return;
  recordingControls.dataset.state = "uploading";
  retry.hidden = true;
  progress.hidden = false;
  progress.value = 0;
  micStatus.textContent = "Uploading recording…";
  try {
    let result = await post("upload", { session });
    if (!result.submittedAt) {
      if (!result.uploaded) {
        const response = await upload(result.uploadUrl);
        if (response >= 500 || response === 0) throw new Error("Upload interrupted.");
      }
      result = await post("finish", { session });
    }
    if (!result.submittedAt) throw new Error("The submission could not be confirmed.");
    recording = undefined;
    window.removeEventListener("beforeunload", warnBeforeLeaving);
    try { sessionStorage.removeItem(sessionKey); } catch { /* The submission receipt is saved remotely. */ }
    recordingControls.dataset.state = "submitted";
    progress.value = 100;
    document.querySelector("#receipt-details").textContent = `${result.name} · ${result.section} · ${localTime.format(new Date(result.submittedAt))} Dubai time`;
    recordingControls.hidden = true;
    document.querySelector("#submission-receipt").hidden = false;
    document.querySelector("#submission-receipt h2").focus();
    status.textContent = `${result.title} recording submitted.`;
  } catch (error) {
    recordingControls.dataset.state = "retry";
    retry.hidden = false;
    micStatus.textContent = `${error.message} Keep this page open and retry. Closing or refreshing it will lose this recording.`;
  }
}

retry.addEventListener("click", sendRecording);
window.addEventListener("hashchange", () => location.reload());
loadExam();
