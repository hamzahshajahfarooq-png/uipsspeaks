async function schoolLogo() {
  const logo = new Image();
  logo.src = "/uips-logo.png";
  try {
    await logo.decode();
    return logo;
  } catch {
    return null;
  }
}

function cardImage(logo, { name, login, password }) {
  const canvas = document.createElement("canvas");
  canvas.width = 1200;
  canvas.height = 700;
  const ink = canvas.getContext("2d");
  const text = (value, x, y, size, weight, color, family = "Arial, sans-serif", width = 1040) => {
    ink.font = weight + " " + size + "px " + family;
    ink.fillStyle = color;
    ink.fillText(value, x, y, width);
  };
  ink.fillStyle = "#fcfaf5";
  ink.fillRect(0, 0, 1200, 700);
  ink.fillStyle = "#18374e";
  ink.fillRect(0, 0, 18, 700);
  ink.fillStyle = "#ffffff";
  ink.fillRect(60, 45, 146, 85);
  if (logo) {
    const scale = Math.min(130 / logo.width, 75 / logo.height);
    const width = logo.width * scale;
    const height = logo.height * scale;
    ink.drawImage(logo, 133 - width / 2, 88 - height / 2, width, height);
  }
  text("UNITED INTERNATIONAL PRIVATE SCHOOL", 232, 76, 23, 700, "#745328", undefined, 900);
  text("UIPS Speaks", 232, 119, 41, 750, "#18374e");
  text("TEACHER SIGN-IN CARD", 60, 199, 25, 700, "#226459");
  text(name, 60, 268, 55, 700, "#18374e");

  ink.fillStyle = "#eaf0ee";
  ink.fillRect(60, 309, 1080, 222);
  ink.fillStyle = "#b9ccc6";
  ink.fillRect(84, 416, 1032, 2);
  text("EMAIL OR USERNAME", 86, 349, 21, 700, "#3b5c55");
  text(login, 86, 392, 35, 600, "#18374e", undefined, 1028);
  text("PASSWORD", 86, 454, 21, 700, "#3b5c55");
  text(password || "Shown after generation", 86, 501, 38, 700, "#18374e", "'Courier New', monospace", 1028);

  text("Sign in at uipsspeaks.online/staff", 60, 598, 31, 700, "#18374e");
  text("Keep this card private. Ask the school administrator if you need a new one.", 60, 650, 23, 400, "#4c6070");
  return canvas.toDataURL("image/png");
}

export function mountTeacherCards(panel, request) {
  const list = panel.querySelector("#teacher-accounts");
  const counter = panel.querySelector("#selected-teachers");
  const batch = panel.querySelector("#preview-selected");
  const selectAll = panel.querySelector("#select-teachers");
  const modal = panel.querySelector("#teacher-card-dialog");
  const previews = modal.querySelector("#teacher-card-previews");
  const notes = modal.querySelector("#teacher-card-note");
  const status = modal.querySelector("#teacher-card-status");
  const generate = modal.querySelector("#generate-cards");
  const print = modal.querySelector("#print-cards");
  const pdf = modal.querySelector("#bulk-card-pdf");
  const close = modal.querySelector("#close-cards");
  const selection = new Set();
  const logo = schoolLogo();
  let teachers = [];
  let requested = [];
  let busy = false;
  let returnFocus;

  // Place teacher cards outside the dashboard so printing can isolate them.
  document.body.append(modal);

  function syncSelection() {
    counter.textContent = selection.size + " selected";
    batch.disabled = !selection.size;
    selectAll.checked = teachers.length > 0 && selection.size === teachers.length;
    selectAll.indeterminate = selection.size > 0 && selection.size < teachers.length;
    for (const input of list.querySelectorAll("input")) input.checked = selection.has(input.value);
  }

  function fillRows() {
    list.replaceChildren(...teachers.map(teacher => {
      const item = document.createElement("li");
      const label = document.createElement("label");
      label.className = "teacher-card-select";
      const check = document.createElement("input");
      check.type = "checkbox";
      check.value = teacher.id;
      const details = document.createElement("span");
      const name = document.createElement("strong");
      name.textContent = teacher.name;
      const caption = document.createElement("small");
      caption.textContent = teacher.login || teacher.email || teacher.id.toLowerCase() + " · School username";
      details.append(name, caption);
      label.append(check, details);
      check.addEventListener("change", () => {
        if (check.checked) selection.add(teacher.id);
        else selection.delete(teacher.id);
        syncSelection();
      });
      const state = document.createElement("span");
      state.className = "teacher-login-status";
      state.dataset.state = teacher.status;
      state.textContent = teacher.status;
      const preview = document.createElement("button");
      preview.type = "button";
      preview.className = "secondary";
      preview.dataset.teacher = teacher.id;
      preview.textContent = "Preview Card";
      preview.setAttribute("aria-label", "Preview Card for " + teacher.name);
      preview.addEventListener("click", () => void open([teacher]));
      item.append(label, state, preview);
      return item;
    }));
    syncSelection();
  }

  async function draw(cards = []) {
    const image = await logo;
    if (!modal.open) return;
    const generated = new Map(cards.map(card => [card.id, card]));
    previews.replaceChildren(...requested.map(teacher => {
      const entry = document.createElement("li");
      const credential = generated.get(teacher.id);
      const login = credential?.login || teacher.login || teacher.email || teacher.id.toLowerCase();
      const password = credential?.password;
      const card = document.createElement("img");
      card.width = 1200;
      card.height = 700;
      card.src = cardImage(image, { name: teacher.name, login, password });
      card.alt = [teacher.name, "Teacher sign-in card", "Email or username " + login,
        password ? "Password " + password : "Password shown after generation", "Sign in at uipsspeaks.online/staff"].join(". ");
      entry.append(card);
      if (password) {
        entry.dataset.print = "true";
        const save = document.createElement("a");
        save.className = "teacher-card-save";
        save.href = card.src;
        save.download = "uips-" + teacher.id.toLowerCase().replace(/[^a-z0-9-]/g, "-") + "-sign-in.png";
        save.textContent = "Download PNG";
        save.setAttribute("aria-label", "Download PNG for " + teacher.name);
        entry.append(save);
      }
      return entry;
    }));
  }

  async function open(entries) {
    returnFocus = document.activeElement;
    requested = entries;
    const existing = entries.filter(teacher => teacher.login).length;
    modal.querySelector("h2").textContent = entries.length === 1 ? "Preview Sign-In Card" : "Preview Sign-In Cards";
    notes.textContent = existing
      ? "Generating a new card replaces the current password for " + (entries.length === 1 ? entries[0].name : existing + " selected " + (existing === 1 ? "teacher" : "teachers")) + "."
      : "Generate the password, then print the card or download it as an image.";
    generate.textContent = existing
      ? (entries.length === 1 ? "Replace Password and Generate Card" : "Generate Cards and Replace Existing Passwords")
      : (entries.length === 1 ? "Generate Card" : "Generate Cards");
    generate.hidden = false;
    generate.disabled = false;
    print.textContent = entries.length === 1 ? "Print Card" : "Print Cards";
    print.hidden = true;
    pdf.hidden = true;
    status.textContent = "";
    modal.showModal();
    await draw();
  }

  selectAll.addEventListener("change", () => {
    selection.clear();
    if (selectAll.checked) teachers.forEach(teacher => selection.add(teacher.id));
    syncSelection();
  });
  batch.addEventListener("click", () => {
    if (selection.size > 25) {
      panel.querySelector("#teacher-selection-note").textContent = "Select up to 25 teachers per print batch.";
      return;
    }
    panel.querySelector("#teacher-selection-note").textContent = "";
    void open(teachers.filter(teacher => selection.has(teacher.id)));
  });

  generate.addEventListener("click", async () => {
    busy = true;
    close.disabled = true;
    generate.disabled = true;
    status.textContent = "Generating sign-in cards…";
    try {
      const { credentials, skipped } = await request("generate_teacher_cards", {
        ids: requested.map(teacher => teacher.id),
        replaceIds: requested.filter(teacher => teacher.login).map(teacher => teacher.id),
      });
      for (const credential of credentials) {
        const teacher = teachers.find(entry => entry.id === credential.id);
        if (teacher) Object.assign(teacher, { login: credential.login, status: "Active" });
      }
      await draw(credentials);
      fillRows();
      print.hidden = !credentials.length;
      pdf.hidden = !credentials.length;
      generate.hidden = credentials.length > 0;
      notes.textContent = credentials.length
        ? "Print or download before closing. Each card shows a private password."
        : notes.textContent;
      const skippedNames = requested.filter(teacher => skipped.includes(teacher.id)).map(teacher => teacher.name);
      status.textContent = skippedNames.length ? "Could not generate cards for " + skippedNames.join(", ") + "." : "";
    } catch (error) {
      status.textContent = error.message;
    } finally {
      busy = false;
      close.disabled = false;
      if (!generate.hidden) generate.disabled = false;
      (print.hidden ? generate : print).focus();
    }
  });

  print.addEventListener("click", () => window.print());
  pdf.addEventListener("click", async () => {
    const images = Array.from(previews.querySelectorAll("[data-print] img"), img => img.src);
    if (!images.length) return;
    busy = true;
    pdf.disabled = true;
    close.disabled = true;
    try {
      const { writeTeacherCardPdf } = await import("/vendor/teacher-card-pdf.js");
      const bytes = await writeTeacherCardPdf(images);
      const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
      const download = document.createElement("a");
      download.href = url;
      download.download = "uips-teacher-sign-in-cards.pdf";
      download.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      status.textContent = "PDF downloaded. Share it privately with the administrator distributing the cards.";
    } catch (error) {
      status.textContent = error.message;
    } finally {
      busy = false;
      pdf.disabled = false;
      close.disabled = false;
    }
  });
  close.addEventListener("click", () => modal.close());
  modal.addEventListener("cancel", event => { if (busy) event.preventDefault(); });
  modal.addEventListener("close", () => {
    previews.replaceChildren();
    requested = [];
    if (returnFocus?.isConnected) returnFocus.focus();
    else Array.from(list.querySelectorAll("button")).find(button => button.dataset.teacher === returnFocus?.dataset.teacher)?.focus();
    returnFocus = undefined;
  });

  return (roster, accounts) => {
    const byId = new Map(accounts.map(account => [account.id, account]));
    teachers = roster.flatMap(teacher => {
      const account = byId.get(teacher.id);
      return account ? [{ ...teacher, ...account,
        login: account.login?.replace(/@accounts\.uipsspeaks\.online$/, ""),
      }] : [];
    });
    const activeIds = new Set(teachers.map(teacher => teacher.id));
    for (const id of selection) if (!activeIds.has(id)) selection.delete(id);
    fillRows();
  };
}
