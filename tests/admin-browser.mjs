import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { strFromU8, unzipSync } from "fflate";
import { PDFDocument } from "pdf-lib";
import { chromium } from "playwright-core";

const origin = process.env.UIPS_TEST_ORIGIN ?? "http://127.0.0.1:8787";
const browser = await chromium.launch({ channel: "msedge" });
const exam = "cb4d3051-014c-4fd3-875c-3ec86b07845f";
const section = "8747612b-ec8b-415d-af1a-d4265d57a787";

try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
  const catalog = {
    years: [{ id: "year-fixture", label: "Fictional year" }, { id: "future-year", label: "2027-2028" }],
    sections: [
      { id: section, grade: "Grade 1", section: "Section A" },
      { id: "another-section", grade: "Grade 2", section: "Section A" },
    ],
    teachers: [
      { id: "T02", name: "Mrs. Fictional", email: null },
      { id: "T03", name: "Ms. Sara Example", email: "sara@example.invalid" },
    ], assignments: [{ teacher_id: "T03", academic_year_id: "year-fixture", section_id: section, subject: "English" }],
    students: [
      { year: "year-fixture", section, number: "001", name: "Mohammed Ali" },
      { year: "year-fixture", section: "another-section", number: "002", name: "Fictional Second" },
    ],
    exams: [{
      id: exam, title: "Fictional QR exam", subject: "English", state: "scheduled",
      opens_at: new Date(Date.now() - 60000).toISOString(),
      closes_at: new Date(Date.now() + 60000).toISOString(), sections: [section], grades: ["Grade 1"],
      assigned_teacher_ids: ["T03"], academic_year_id: "year-fixture", section_ids: [section], submitted_count: 1,
    }, {
      id: "future", title: "Fictional Arabic exam", subject: "Arabic", state: "scheduled", term: 1,
      opens_at: new Date(Date.now() + 60000).toISOString(),
      closes_at: new Date(Date.now() + 120000).toISOString(), sections: [section],
      grades: ["Grade 1"], academic_year_id: "year-fixture", section_ids: [section],
    }, {
      id: "draft", title: "Fictional draft exam", subject: "English", state: "draft", term: 2,
      opens_at: null, closes_at: null, sections: ["another-section"], grades: ["Grade 2"], academic_year_id: "year-fixture",
    }],
  };
  let cardRequest;
  await page.route("**/api/staff/**", async (route) => {
    const endpoint = new URL(route.request().url()).pathname.split("/").pop();
    if (endpoint === "me") return route.fulfill({ status: 401, json: { error: "Fictional session unavailable." } });
    const operation = route.request().postDataJSON();
    let payload = { ok: true };
    if (endpoint === "login") payload = { full_name: "Fictional Staff", role: "administrator" };
    if (endpoint === "roster") payload = [
      { exam_id: exam, exam_title: "Fictional QR exam", year_label: "Fictional year", grade_label: "Grade 1",
        section_label: "Section A", subject: "English", student_name: "Student A", submission_status: "Draft Mark" },
      { exam_id: exam, exam_title: "Fictional QR exam", year_label: "Fictional year", grade_label: "Grade 1",
        section_label: "Section A", subject: "English", student_name: "Student B", submission_status: "Missing" },
    ];
    if (endpoint === "catalog") payload = { ...catalog, exams: catalog.exams.map(entry => ({ ...entry, year_label: catalog.years[0].label })) };
    if (operation?.operation === "catalog") payload = catalog;
    if (operation?.action === "section_results") {
      assert.equal(operation.exam, exam);
      assert.equal(operation.section, section);
      payload = [{ "Student ID": "001", Name: "Fictional Student", Grade: "Grade 1", Section: "Section A", Mark: 4 }];
    }
    if (operation?.operation === "section_links") payload = [{ section, link: "fictional-section-link" }];
    if (operation?.operation === "remove_exam") {
      catalog.exams.find(exam => exam.id === operation.data.id).removed_at = new Date().toISOString();
    }
    if (operation?.operation === "restore_exam") delete catalog.exams.find(exam => exam.id === operation.data.id).removed_at;
    if (operation?.operation === "teacher_accounts") payload = [
      { id: "T02", status: "No Login" },
      { id: "T03", email: "sara@example.invalid", status: "No Login" },
    ];
    if (operation?.operation === "generate_teacher_cards") {
      cardRequest = operation.data;
      payload = {
        credentials: operation.data.ids.map(id => ({
          id, login: id === "T02" ? "t02" : "sara@example.invalid", password: "D7PK9TF6QW",
        })),
        skipped: [],
      };
    }
    await route.fulfill({ json: payload });
  });
  await page.goto(origin + "/staff");
  await page.getByRole("textbox", { name: "School email or username" }).fill("fictional@example.invalid");
  await page.getByLabel("Password", { exact: true }).fill("fictional-password");
  await page.getByRole("button", { name: "Sign In", exact: true }).click();
  await page.getByRole("heading", { name: "Administrator Dashboard" }).waitFor();
  await page.locator("#upcoming-exams li").filter({ hasText: /English.*Open.*Dubai time/ }).waitFor();
  await page.locator("#upcoming-exams li").filter({ hasText: /Arabic.*Upcoming.*Dubai time/ }).waitFor();
  await page.locator("#draft-exams").getByText("Fictional draft exam").waitFor();
  const overview = page.locator("#upcoming-exams li").filter({hasText: "Fictional QR exam"});
  await overview.locator("summary").click();
  await overview.getByText("1 grade · Grade 1").waitFor();
  await overview.getByRole("button", {name: "View in Exam Roster"}).click();
  assert(await page.locator("#schedule-" + exam).evaluate(node => node === document.activeElement));
  await page.getByRole("button", { name: "Exam Roster", exact: true }).click();
  await page.locator("#exam-schedule li").filter({ hasText: /Fictional draft exam.*Dates to be set.*Grade 2/ }).waitFor();
  assert.equal(await page.locator("#roster-panel").isVisible(), false);
  await page.locator("#exam-schedule-year").selectOption("future-year");
  await page.getByText("No exams match the selected filters.").waitFor();
  await page.locator("#exam-schedule-year").selectOption("");
  await page.locator("#exam-schedule-teachers summary").click();
  await page.getByRole("checkbox", { name: "Ms. Sara Example" }).check();
  assert.equal(await page.locator("#exam-schedule li").count(), 1);
  await page.getByRole("checkbox", { name: "All Teachers" }).check();
  assert.equal(await page.locator("#exam-schedule li").count(), 3);
  await page.getByRole("button", { name: "Recordings & Results", exact: true }).click();
  await page.locator('#section-results-export select[name="exam"]').selectOption(exam);
  const excelDownload = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download Class Results (.xlsx)" }).click();
  const workbook = await excelDownload;
  assert.equal(workbook.suggestedFilename(), "uips-1a-results.xlsx");
  const sheet = strFromU8(unzipSync(await readFile(await workbook.path()))["xl/worksheets/sheet1.xml"]);
  assert.match(sheet, /<c r="A2" t="inlineStr"><is><t xml:space="preserve">001<\/t>/);
  assert.match(sheet, /<c r="J2"><v>4<\/v><\/c>/);
  await page.getByRole("table", { name: "Submission progress by grade" }).getByRole("row", {
    name: "Fictional QR exam Grade 1 2 1 1",
  }).waitFor();
  await page.locator('#filters select[name="grade_label"]').selectOption(["Grade 1"]);
  assert.deepEqual(await page.locator('#filters select[name="section_label"] option').allTextContents(), ["All Sections", "1A"]);
  await page.getByRole("button", { name: "Grades & Sections", exact: true }).click();
  await page.getByText("Grade 1 · 1 student", { exact: true }).click();
  const firstGrade = page.getByRole("table", { name: "Grade 1 students" });
  await firstGrade.getByRole("columnheader", { name: "ESIS number" }).waitFor();
  await firstGrade.getByRole("row", { name: "Mohammed Ali 001 Section A" }).waitFor();
  assert.equal(await page.getByRole("row", { name: "Fictional Second 002 Section A" }).isVisible(), false);
  await page.getByText("Grade 2 · 1 student", { exact: true }).click();
  await page.getByRole("row", { name: "Fictional Second 002 Section A" }).waitFor();
  assert.equal(await firstGrade.isVisible(), false);
  assert.equal(await page.getByRole("button", { name: "Add Section", exact: true }).count(), 0);
  await page.getByRole("button", { name: "Teachers", exact: true }).click();
  await page.getByText("Mrs. Fictional · Email not available", { exact: true }).waitFor();
  await page.locator(".assignment-exams").getByText("Fictional QR exam", { exact: true }).waitFor();
  assert.equal(await page.getByRole("button", { name: "Send Invitation", exact: true }).count(), 0);
  assert.equal(await page.getByRole("button", { name: "Teacher Imports", exact: true }).count(), 0);
  const downloadEvent = page.waitForEvent("download");
  await page.getByRole("button", { name: "Preview Card for Ms. Sara Example" }).click();
  await page.getByRole("img", { name: /Ms. Sara Example.*Password shown after generation/ }).waitFor();
  assert.equal(cardRequest, undefined);
  await page.getByRole("button", { name: "Generate Card", exact: true }).click();
  await page.getByRole("img", { name: /sara@example.invalid.*Password D7PK9TF6QW/ }).waitFor();
  assert.deepEqual(cardRequest, { ids: ["T03"], replaceIds: [] });
  await page.getByRole("link", { name: "Download PNG for Ms. Sara Example" }).click();
  const download = await downloadEvent;
  assert.equal(download.suggestedFilename(), "uips-t03-sign-in.png");
  if (process.env.UIPS_CARD_SAMPLE) await download.saveAs(process.env.UIPS_CARD_SAMPLE);
  await page.emulateMedia({ media: "print" });
  assert.equal(await page.getByRole("button", { name: "Print Card", exact: true }).isVisible(), false);
  assert.equal(await page.locator("#teacher-card-previews img").isVisible(), true);
  assert.equal(await page.locator("main").isVisible(), false);
  await page.emulateMedia({ media: "screen" });
  await page.getByRole("button", { name: "Close", exact: true }).click();
  assert.equal(await page.locator("#teacher-card-previews img").count(), 0);
  await page.getByRole("checkbox", { name: "Select All" }).check();
  await page.getByRole("button", { name: "Print Selected Cards" }).click();
  await page.getByRole("button", { name: "Generate Cards and Replace Existing Passwords" }).click();
  await page.getByRole("button", { name: "Print Cards", exact: true }).waitFor();
  assert.deepEqual(cardRequest, { ids: ["T02", "T03"], replaceIds: ["T03"] });
  const pdfEvent = page.waitForEvent("download");
  await page.getByRole("button", {name: "Bulk Download PDF"}).click();
  const pdf = await pdfEvent;
  assert.equal(pdf.suggestedFilename(), "uips-teacher-sign-in-cards.pdf");
  const teacherPdf = await PDFDocument.load(await readFile(await pdf.path()));
  assert.equal(teacherPdf.getPageCount(), 1);
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await page.getByRole("button", { name: "Exams", exact: true }).click();
  await page.getByRole("button", { name: "Section Links and QR Codes" }).first().click();
  const link = page.getByRole("link", { name: "Open Exam Link" });
  await link.waitFor();
  const target = new URL(await link.getAttribute("href"));
  assert.equal(target.pathname, "/exam");
  assert.equal(new URLSearchParams(target.hash.slice(1)).get("section"), "fictional-section-link");
  assert.equal(target.search, "");
  const qr = page.getByRole("img", { name: /QR code for Fictional QR exam/ });
  assert.ok((await qr.getAttribute("src")).startsWith("data:image/png;"));
  await page.locator(".section-qr-address").getByText(target.href, { exact: true }).waitFor();
  await page.getByRole("button", { name: "Create New Exam", exact: true }).click();
  assert.equal(await page.getByLabel("Exam title").inputValue(), "");
  page.once("dialog", dialog => dialog.accept());
  const draft = page.locator("#exam-list li").filter({ hasText: "Fictional draft exam" });
  await draft.getByRole("button", { name: "Delete Exam" }).click();
  await page.getByText("Exam deleted from the list.").waitFor();
  assert.equal(await draft.isVisible(), false);
  await page.locator("#exam-admin-state").selectOption("Deleted");
  await draft.getByRole("button", { name: "Restore Exam" }).click();
  await draft.getByRole("button", { name: "Edit Draft" }).waitFor();
  await page.locator("#exam-admin-state").selectOption("Submitted");
  assert.equal(await page.locator("#exam-list li:visible").count(), 1);
  await page.locator("#exam-list li").filter({ hasText: "Fictional QR exam" }).getByRole("button", { name: "Edit Dates" }).click();
  await page.locator("#exam-window").getByRole("button", { name: "Save Exam Dates" }).click();
  await page.getByText("Exam dates saved.").waitFor();
  console.log("Edge verified card previews, PNG download, print isolation, bulk selection, and section QR links with fictional data.");
} finally {
  await browser.close();
}
