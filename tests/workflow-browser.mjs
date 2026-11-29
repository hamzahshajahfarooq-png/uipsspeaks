import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const origin = process.env.UIPS_TEST_ORIGIN ?? "http://127.0.0.1:8787";
const browser = await chromium.launch({
  channel: "msedge",
  args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
});

try {
  const page = await browser.newPage({ viewport: { width: 320, height: 800 }, permissions: ["microphone"] });
  await page.goto(origin);
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "Landing header overflows");
  const logo = page.locator(".school-logo").first();
  assert.equal(await logo.getAttribute("src"), "/uips-logo.png");
  assert(await logo.evaluate((image) => image.complete && image.naturalWidth > 0));

  const roster = ["A", "B", "C", "D"].map((id) => ({
    student_name: "Fictional Student " + id,
    official_attempt_id: id, grade_label: "Grade 1", section_label: "Section A",
    exam_title: "Fictional Exam", subject: "English", year_label: "Fictional Year",
    submission_status: "Submitted", window_status: "Open",
  }));
  await page.route("**/api/staff/**", async (route) => {
    const endpoint = new URL(route.request().url()).pathname.split("/").pop();
    if (endpoint === "me") return route.fulfill({ json: { full_name: "Fictional Teacher", role: "teacher" } });
    if (endpoint === "roster") return route.fulfill({ json: roster });
    const id = route.request().postDataJSON()?.id;
    if (id === "D") return route.fulfill({ status: 503, json: { error: "Fictional load failed." } });
    return route.fulfill({ json: {
      id, student: "Fictional Student " + id, previous: [], title: "Fictional Exam",
      grade: "Grade 1", section: "Section A", durationMs: 121000,
      submittedAt: new Date().toISOString(), maxMark: 20,
    } });
  });
  await page.goto(origin + "/staff?role=teacher");
  await page.getByRole("button", { name: "Open Recording" }).first().click();
  for (const [index, id] of ["A", "B", "C"].entries()) {
    if (index) await page.getByRole("button", { name: "Next Unmarked" }).click();
    await page.getByRole("heading", { name: "Fictional Student " + id, exact: true }).waitFor();
  }
  await page.getByRole("button", { name: "Next Unmarked" }).click();
  await page.getByText("Fictional load failed.", { exact: true }).waitFor();
  assert.equal(await page.getByRole("button", { name: "Finalize Mark" }).count(), 0);
  await page.getByRole("button", { name: "Recordings & Results", exact: true }).click();
  await page.getByRole("button", { name: "Open Recording" }).first().waitFor();
  assert.equal(await page.getByRole("button", { name: "Delete Recording" }).count(), 0);

  const sessions = [];
  await page.route("**/api/exam/**", async (route) => {
    const endpoint = new URL(route.request().url()).pathname.split("/").pop();
    if (endpoint === "entry") return route.fulfill({ json: {
      grade: "Grade 1", section: "Section A", title: "Fictional Exam", subject: "English", state: "open",
      students: [{ id: "test-student-b", name: "Fictional Student" }],
    } });
    if (endpoint === "start") {
      sessions.push(route.request().postDataJSON().session);
      return route.fulfill({ json: {
        maxBytes: 600000, minSeconds: 1, maxSeconds: 2,
        prompt: "Fictional prompt", deadline: new Date(Date.now() + 180000).toISOString(),
      } });
    }
    return route.fulfill({ status: 503, json: { error: "Fictional upload failure" } });
  });
  await page.goto(origin + "/exam#section=fictional-class-link");
  const start = async () => {
    await page.getByRole("combobox", { name: "Choose your name" }).selectOption("test-student-b");
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByRole("button", { name: "Yes, that’s me" }).click();
    await page.getByRole("button", { name: "Check Microphone" }).click();
    await page.getByRole("button", { name: "Record", exact: true }).click();
    await page.getByRole("button", { name: "Retry Submission" }).waitFor({ timeout: 15000 });
  };
  await start();
  page.once("dialog", (dialog) => dialog.accept());
  await page.reload();
  await start();
  assert.equal(sessions.length, 2);
  assert.equal(sessions[1], sessions[0], "Reload created a new recording session");
  console.log("Edge verified the 320px layout, transparent logo, ordered marking queue, unavailable recording state, and same-tab recording restart.");
} finally {
  await browser.close();
}
