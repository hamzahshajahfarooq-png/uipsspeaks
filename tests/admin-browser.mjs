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
    }],
  };
  let imported;
  await page.route("**/api/staff/**", async (route) => {
    const endpoint = new URL(route.request().url()).pathname.split("/").pop();
    if (endpoint === "me") return route.fulfill({ status: 401, json: { error: "Fictional session unavailable." } });
    const operation = route.request().postDataJSON();
    let payload = { ok: true };
    if (endpoint === "login") payload = { full_name: "Fictional Staff", role: "administrator" };
    if (endpoint === "roster") payload = [];
    if (operation?.operation === "catalog") payload = catalog;
    if (operation?.operation === "import_teachers") imported = operation.data;
    await route.fulfill({ json: payload });
  });
  await page.goto(origin + "/staff");
  await page.getByRole("textbox", { name: "School email" }).fill("fictional@example.invalid");
  await page.getByLabel("Password", { exact: true }).fill("fictional-password");
  await page.getByRole("button", { name: "Sign In", exact: true }).click();
  await page.getByRole("heading", { name: "Administrator Dashboard" }).waitFor();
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
  assert.equal(await page.getByRole("button", { name: "Send Invitation", exact: true }).count(), 0);
  await page.getByRole("button", { name: "Teacher Imports", exact: true }).click();
  assert.equal(await page.getByLabel("Roster type").count(), 0);
  await page.getByLabel("Roster file").setInputFiles({
    name: "fictional-teachers.csv", mimeType: "text/csv",
    buffer: Buffer.from('teacher ID,full name,school email\nT01,"Fictional, Teacher",FICTIONAL@EXAMPLE.INVALID'),
  });
  await page.getByRole("button", { name: "Preview Import" }).click();
  await page.getByText("Row 2 · Fictional, Teacher · Add").waitFor();
  await page.getByRole("button", { name: "Confirm Import" }).click();
  await page.getByText("Roster imported.", { exact: true }).waitFor();
  assert.deepEqual(imported, [{ id: "T01", name: "Fictional, Teacher", email: "fictional@example.invalid" }]);
  await page.getByRole("button", { name: "Exams", exact: true }).click();
  await page.getByRole("button", { name: "Section Links and QR Codes" }).click();
  const link = page.getByRole("link", { name: "Open Exam Link" });
  await link.waitFor();
  const target = new URL(await link.getAttribute("href"));
  assert.equal(target.pathname, "/exam");
  assert.equal(target.searchParams.get("exam"), exam);
  assert.equal(target.searchParams.get("section"), section);
  const qr = page.getByRole("img", { name: /QR code for Fictional QR exam/ });
  assert.ok((await qr.getAttribute("src")).startsWith("data:image/png;"));
  console.log("Edge rendered the admin dashboard, previewed and confirmed a fictional CSV import, and generated a section link and QR image. Staff APIs were mocked.");
} finally {
  await browser.close();
}
