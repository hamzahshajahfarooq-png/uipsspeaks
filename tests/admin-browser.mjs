import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const origin = process.env.UIPS_TEST_ORIGIN ?? "http://127.0.0.1:8787";
const browser = await chromium.launch({ channel: "msedge" });
const exam = "cb4d3051-014c-4fd3-875c-3ec86b07845f";
const section = "8747612b-ec8b-415d-af1a-d4265d57a787";

try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
  const catalog = {
    years: [{ id: "year-fixture", label: "Fictional year" }],
    sections: [
      { id: section, grade: "Grade 1", section: "Section A" },
      { id: "another-section", grade: "Grade 2", section: "Section A" },
    ],
    teachers: [{ id: "T02", name: "Mrs. Fictional", email: null }], assignments: [],
    students: [
      { year: "year-fixture", section, number: "001", name: "محمد علي" },
      { year: "year-fixture", section: "another-section", number: "002", name: "Fictional Second" },
    ],
    exams: [{
      id: exam, title: "Fictional QR exam", subject: "English", state: "scheduled",
      opens_at: new Date(Date.now() - 60000).toISOString(),
      closes_at: new Date(Date.now() + 60000).toISOString(), sections: [section],
    }, {
      id: "future", title: "Fictional Arabic exam", subject: "Arabic", state: "scheduled", term: 1,
      opens_at: new Date(Date.now() + 60000).toISOString(),
      closes_at: new Date(Date.now() + 120000).toISOString(), sections: [section],
    }],
  };
  await page.route("**/api/staff/**", async (route) => {
    const endpoint = new URL(route.request().url()).pathname.split("/").pop();
    if (endpoint === "me") return route.fulfill({ status: 401, json: { error: "Fictional session unavailable." } });
    const operation = route.request().postDataJSON();
    let payload = { ok: true };
    if (endpoint === "login") payload = { full_name: "Fictional Staff", role: "administrator" };
    if (endpoint === "roster") payload = [];
    if (endpoint === "catalog") payload = { ...catalog, exams: catalog.exams.map(entry => ({ ...entry, year_label: catalog.years[0].label })) };
    if (operation?.operation === "catalog") payload = catalog;
    if (operation?.operation === "teacher_accounts") payload = [{ id: "T02", status: "No Login" }];
    if (operation?.operation === "generate_teacher_logins") payload = {
      credentials: [{ id: "T02", login: "fictional-t02", password: "fictional-password", url: origin + "/staff?role=teacher" }],
      skipped: [],
    };
    await route.fulfill({ json: payload });
  });
  await page.goto(origin + "/staff");
  await page.getByRole("textbox", { name: "School email or username" }).fill("fictional@example.invalid");
  await page.getByLabel("Password", { exact: true }).fill("fictional-password");
  await page.getByRole("button", { name: "Sign In", exact: true }).click();
  await page.getByRole("heading", { name: "Administrator Dashboard" }).waitFor();
  await page.locator("#upcoming-exams li").filter({ hasText: /English.*Open.*Dubai time/ }).waitFor();
  await page.locator("#upcoming-exams li").filter({ hasText: /Arabic.*Upcoming.*Dubai time/ }).waitFor();
  await page.getByRole("button", { name: "Exam Roster", exact: true }).click();
  await page.locator('#filters select[name="grade_label"]').selectOption(["Grade 1"]);
  assert.deepEqual(await page.locator('#filters select[name="section_label"] option').allTextContents(), ["All Sections", "1A"]);
  await page.getByRole("button", { name: "Grades & Sections", exact: true }).click();
  await page.getByText("Grade 1 · 1 student", { exact: true }).click();
  const firstGrade = page.getByRole("table", { name: "Grade 1 students" });
  await firstGrade.getByRole("columnheader", { name: "ESIS number" }).waitFor();
  await firstGrade.getByRole("row", { name: "محمد علي 001 Section A" }).waitFor();
  assert.equal(await page.getByRole("row", { name: "Fictional Second 002 Section A" }).isVisible(), false);
  await page.getByText("Grade 2 · 1 student", { exact: true }).click();
  await page.getByRole("row", { name: "Fictional Second 002 Section A" }).waitFor();
  assert.equal(await firstGrade.isVisible(), false);
  assert.equal(await page.getByRole("button", { name: "Add Section", exact: true }).count(), 0);
  await page.getByRole("button", { name: "Teachers", exact: true }).click();
  await page.getByText("Mrs. Fictional · Email not available", { exact: true }).waitFor();
  assert.equal(await page.getByRole("button", { name: "Send Invitation", exact: true }).count(), 0);
  assert.equal(await page.getByRole("button", { name: "Teacher Imports", exact: true }).count(), 0);
  const downloadEvent = page.waitForEvent("download");
  await page.getByRole("button", { name: "Generate and Download Login" }).click();
  assert.equal((await downloadEvent).suggestedFilename(), "uips-private-teacher-logins.csv");
  await page.getByRole("button", { name: "Exams", exact: true }).click();
  await page.getByRole("button", { name: "Section Links and QR Codes" }).first().click();
  const link = page.getByRole("link", { name: "Open Exam Link" });
  await link.waitFor();
  const target = new URL(await link.getAttribute("href"));
  assert.equal(target.pathname, "/exam");
  assert.equal(target.searchParams.get("exam"), exam);
  assert.equal(target.searchParams.get("section"), section);
  const qr = page.getByRole("img", { name: /QR code for Fictional QR exam/ });
  assert.ok((await qr.getAttribute("src")).startsWith("data:image/png;"));
  console.log("Edge rendered the admin dashboard, downloaded fictional login details, and generated a section link and QR image. Staff APIs were mocked.");
} finally {
  await browser.close();
}
