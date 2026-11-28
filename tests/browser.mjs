import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const origin = process.env.UIPS_TEST_ORIGIN ?? "http://127.0.0.1:8787";
const seconds = Number(process.env.UIPS_RECORDING_SAMPLE_SECONDS ?? 121);
const minimum = Number(process.env.UIPS_RECORDING_MIN_SECONDS ?? 120);
const browser = await chromium.launch({
  channel: "msedge",
  args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
});

try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, permissions: ["microphone"] });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const exam = "2f747407-db83-4f7e-aa25-cdd7216c7795";
  const section = "530474ff-8aa8-4edb-a513-c7f2c9d4ba70";
  const fixtures = {
    info: { title: "Fictional Speaking Exam", subject: "Arabic", instructions: "اقرأ النص بصوت واضح", state: "open" },
    code: { name: "Fictional Student", grade: "Grade 1", section: "Section A", title: "Fictional Speaking Exam", subject: "Arabic" },
    start: {
      maxBytes: 6_000_000, minSeconds: minimum, maxSeconds: seconds, prompt: "تحدث عن مدرستك",
      deadline: new Date(Date.now() + 600_000).toISOString(),
    },
    upload: { uploadUrl: origin + "/fictional-upload" },
    finish: { name: "Fictional Student", section: "Section A", title: "Fictional Speaking Exam", submittedAt: new Date().toISOString() },
  };
  let object;
  let requests = 0;
  await page.route("**/api/exam/**", async (route) => {
    const endpoint = new URL(route.request().url()).pathname.split("/").pop();
    await route.fulfill({ json: fixtures[endpoint] });
  });
  await page.route("**/fictional-upload", async (route) => {
    requests += 1;
    if (requests === 1) {
      await route.abort();
      return;
    }
    object = route.request().postDataBuffer();
    await route.fulfill({ status: 200 });
  });
  await page.goto(origin);
  await page.getByRole("heading", { name: /UIPS\s*Speaks/ }).waitFor();
  for (const role of ["Student Access", "Teacher Access", "Admin Access"]) {
    await page.getByRole("link", { name: new RegExp(role) }).waitFor();
  }
  await page.getByRole("link", { name: /Teacher Access/ }).click();
  await page.getByRole("heading", { name: "Teacher Sign In" }).waitFor();
  await page.goto(`${origin}/exam?exam=${exam}&section=${section}`);
  await page.getByRole("heading", { name: fixtures.info.title }).waitFor();
  assert.equal(await page.locator("#exam-instructions").evaluate((node) => getComputedStyle(node).direction), "rtl");
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "Mobile viewport has horizontal overflow");
  await page.getByRole("textbox", { name: "Student access code" }).fill("ABCDEFGHIJK2");
  await page.getByRole("button", { name: "Check Access Code" }).click();
  await page.getByText("Fictional Student", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Yes, that’s me" }).click();
  await page.getByRole("button", { name: "Check Microphone" }).click();
  await page.getByRole("button", { name: "Record", exact: true }).click({ timeout: 15000 });
  assert.equal(await page.getByRole("button", { name: "Stop & Submit" }).isDisabled(), true);
  await page.getByRole("button", { name: "Retry Submission" }).waitFor({ timeout: (seconds + 30) * 1000 });
  await page.getByRole("button", { name: "Retry Submission" }).click();
  await page.getByText("Fictional Speaking Exam recording submitted.").waitFor();
  await page.getByRole("heading", { name: "Submitted", exact: true }).waitFor();
  assert.equal(requests, 2);
  assert.equal(object.toString("ascii", 0, 4), "RIFF");
  assert.equal(object.readUInt32LE(24), 8000);
  assert.equal(object.length, seconds * 16000 + 44);
  assert.deepEqual(errors, []);
  console.log(`Microsoft Edge ${browser.version()} recorded ${seconds}s from a simulated microphone (${object.length} bytes), retried an interrupted upload, and verified Arabic direction and the 390 px layout. Exam APIs were mocked.`);
} finally {
  await browser.close();
}
