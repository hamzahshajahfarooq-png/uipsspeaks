import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const origin = process.env.UIPS_TEST_ORIGIN ?? "http://127.0.0.1:8787";
const browser = await chromium.launch({ channel: "msedge" });
try {
  for (const motion of ["no-preference", "reduce"]) {
    const page = await browser.newPage({ viewport: { width: 390, height: 720 }, reducedMotion: motion });
    await page.goto(origin);
    const links = page.locator(".role-grid a");
    assert.equal(await links.count(), 3);
    assert.deepEqual(await links.locator("strong").allTextContents(), ["Student Access", "Teacher Access", "Admin Access"]);
    assert(await page.locator(".school-logo").first().evaluate((logo) => logo.complete && logo.naturalWidth > 0));
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.equal(await page.getByRole("button", { name: "العربية" }).count(), 0);
    const waveform = await page.locator(".voice-bars i").first().evaluate((node) => getComputedStyle(node).animationName);
    assert.equal(waveform, motion === "reduce" ? "none" : "speak");
    await page.getByRole("link", { name: "How it works" }).click();
    await page.getByRole("heading", { name: "How it works" }).waitFor();
    for (const step of await page.locator(".exam-steps > li").all()) {
      await step.scrollIntoViewIfNeeded();
      if (motion === "reduce") {
        assert.equal(await step.evaluate((node) => getComputedStyle(node).opacity), "1");
      } else {
        const handle = await step.elementHandle();
        await page.waitForFunction((node) => node.dataset.scrollReveal === "shown", handle);
        await handle.dispose();
      }
    }
    await page.getByRole("link", { name: /Admin Access/ }).click();
    await page.getByRole("heading", { name: "Administrator Sign In", exact: true }).waitFor();
    await page.close();
  }

  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });
  await page.route("**/api/staff/me", (route) => route.fulfill({
    json: { full_name: "Fictional Teacher", role: "teacher" },
  }));
  const row = { grade_label: "Grade 1", section_label: "Section A", subject: "English",
    year_label: "Fictional Year", submission_status: "Missing" };
  await page.route("**/api/staff/roster", (route) => route.fulfill({ json: [
    { ...row, student_name: "Fictional Student A", exam_title: "Open exam", window_status: "Open" },
    { ...row, student_name: "Fictional Student B", exam_title: "Closed exam", window_status: "Closed" },
  ] }));
  await page.goto(origin + "/staff?role=teacher");
  await page.getByRole("heading", { name: "Teacher Dashboard", exact: true }).waitFor();
  assert.equal(await page.getByRole("button", { name: "Academic Years", exact: true }).count(), 0);
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.getByRole("button", { name: "Archive", exact: true }).click();
  const students = page.locator("#students");
  await students.getByText("Fictional Student B", { exact: true }).waitFor();
  assert.equal(await students.getByText("Fictional Student A", { exact: true }).count(), 0);
  console.log("The supplied logo, three access routes, scroll reveals, reduced motion, and phone-width teacher dashboard passed in Edge. Teacher API was mocked.");
} finally {
  await browser.close();
}
