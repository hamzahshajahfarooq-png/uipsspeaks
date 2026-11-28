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
  ...options, signal: AbortSignal.timeout(45_000),
});

async function parallel(items, width, run) {
  const output = [];
  for (let offset = 0; offset < items.length; offset += width) {
    output.push(...await Promise.all(items.slice(offset, offset + width).map((item, index) => run(item, offset + index))));
  }
  return output;
}

const files = Array.from({ length: clients }, (_, i) => `${base}/${i}.wav`);
let recovered = 0;
let failed = 0;
let verified = 0;
try {
  const destinations = await parallel(files, 5, async (object, index) => {
    const filename = `${bucket}/${object}`;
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
    return { filename, upload: `/upload/sign/${filename}?token=${encodeURIComponent(token)}` };
  });

  const put = (destination) => request(destination.upload, {
    method: "PUT", headers: { "Content-Type": "audio/wav" }, body: wav,
  });
  const burst = await Promise.allSettled(destinations.map(put));
  failed = burst.filter((result) => result.status === "rejected" || !result.value.ok).length;
  const showed = await parallel(destinations.map((destination, index) => ({ ...destination, result: burst[index] })), 5,
    async ({ filename, result, upload }) => {
      try {
        const initialPass = result.status === "fulfilled" && result.value.ok;
        if (!initialPass) {
          const exists = await request(`/${filename}`, { headers: { ...headers, Range: "bytes=0-43" } });
          await exists.body?.cancel();
          if (exists.status !== 206) {
            const retry = await put({ upload });
            if (!retry.ok) return false;
          }
          recovered += 1;
        }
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
        return true;
      } catch (error) {
        console.error(error.message);
        return false;
      }
    });
  verified = showed.filter(Boolean).length;
  if (verified === clients) {
    const duplicate = await put(destinations[0]);
    assert(!duplicate.ok, "A repeat upload overwrote an existing object");
  }
} finally {
  const cleanup = await request(`/${bucket}`, {
    method: "DELETE", headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ prefixes: files }),
  });
  assert(cleanup.ok, `Trial cleanup returned ${cleanup.status}`);
}

console.log(`${verified}/${clients} simultaneous synthetic WAV uploads verified at ${wav.length} bytes each. Initial upload failures: ${failed}. Recovered: ${recovered}.`);
process.exitCode = verified === clients ? 0 : 1;
