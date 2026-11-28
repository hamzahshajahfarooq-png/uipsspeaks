import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

const url = process.env.SUPABASE_TEST_URL;
const key = process.env.SUPABASE_TEST_SERVER_KEY;
assert(url && key, "Set the development URL and server key through the shell environment.");
const headers = {
  apikey: key,
  ...(key.startsWith("eyJ") && { Authorization: `Bearer ${key}` }),
};
const bucket = "uips-speaking-recordings";
const path = `/storage/v1/object`;
const base = `verification/${randomUUID()}`;
const clients = Number(process.env.UIPS_TRIAL_CLIENTS ?? 3);
const frames = 120 * 8000;
const wav = Buffer.alloc(44 + frames * 2);
wav.write("RIFF", 0);
wav.writeUInt32LE(wav.length - 8, 4);
wav.write("WAVEfmt ", 8);
wav.writeUInt32LE(16, 16);
wav.writeUInt16LE(1, 20);
wav.writeUInt16LE(1, 22);
wav.writeUInt32LE(8000, 24);
wav.writeUInt32LE(16000, 28);
wav.writeUInt16LE(2, 32);
wav.writeUInt16LE(16, 34);
wav.write("data", 36);
wav.writeUInt32LE(frames * 2, 40);

const request = (route, options = {}) => fetch(new URL(path + route, url), {
  ...options, signal: AbortSignal.timeout(30_000),
});

async function trial(index) {
  const object = `${base}/${index}.wav`;
  const filename = `${bucket}/${object}`;
  try {
    const create = await request(`/upload/sign/${filename}`, { method: "POST", headers });
    assert(create.ok, `Upload authorization returned ${create.status}`);
    const signed = await create.json();
    const target = new URL(signed.url, url);
    const token = signed.token ?? target.searchParams.get("token");
    assert(token, "Missing signed upload token");
    if (index === 0) {
      const origin = "https://uipsspeaks.online";
      const preflight = await request(`/upload/sign/${filename}?token=${encodeURIComponent(token)}`, {
        method: "OPTIONS",
        headers: { Origin: origin, "Access-Control-Request-Method": "PUT",
          "Access-Control-Request-Headers": "content-type" },
      });
      assert(preflight.ok && ["*", origin].includes(preflight.headers.get("Access-Control-Allow-Origin")),
        "Storage did not accept the production browser's upload preflight");
    }
    const put = () => request(`/upload/sign/${filename}?token=${encodeURIComponent(token)}`, {
      method: "PUT", headers: { "Content-Type": "audio/wav" }, body: wav,
    });
    const upload = await put();
    assert(upload.ok, `Direct upload returned ${upload.status}`);
    const retry = await put();
    assert(!retry.ok, "A repeat upload overwrote an existing object");
    const range = await request(`/${filename}`, { headers: { ...headers, Range: "bytes=0-43" } });
    assert.equal(range.status, 206, "Storage did not honor the header verification range");
    assert.equal(range.headers.get("Content-Range"), `bytes 0-43/${wav.length}`);
    assert.equal(range.headers.get("Content-Type")?.split(";")[0], "audio/wav");
    assert.deepEqual(Buffer.from(await range.arrayBuffer()), wav.subarray(0, 44));
    const unsigned = await request(`/public/${filename}`);
    assert(!unsigned.ok, "Private audio was readable through a public URL");
    const sign = await request(`/sign/${filename}`, {
      method: "POST", headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({ expiresIn: 45 }),
    });
    assert(sign.ok, `Playback authorization returned ${sign.status}`);
    const playback = await sign.json();
    const replay = await fetch(new URL("/storage/v1" + playback.signedURL, url), {
      headers: { Range: "bytes=0-127" }, signal: AbortSignal.timeout(30_000),
    });
    assert.equal(replay.status, 206, "Signed audio playback could not seek");
    await replay.body.cancel();
  } finally {
    const cleanup = await request(`/${filename}`, { method: "DELETE", headers });
    if (!cleanup.ok && cleanup.status !== 404) console.error(`Trial cleanup returned ${cleanup.status}`);
  }
}

const results = await Promise.allSettled(Array.from({ length: clients }, (_, i) => trial(i)));
for (const result of results) {
  if (result.status === "rejected") console.error(result.reason.message);
}
const passed = results.filter((result) => result.status === "fulfilled").length;
console.log(`${passed}/${clients} concurrent synthetic WAV uploads passed at ${wav.length} bytes each.`);
process.exitCode = passed === clients ? 0 : 1;
