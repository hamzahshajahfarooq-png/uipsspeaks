function json(body, status = 200, headers = {}) {
  return Response.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      ...headers,
    },
  });
}

async function readJson(request, maximum = 4096) {
  if (!request.body || Number(request.headers.get("Content-Length")) > maximum) return null;
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maximum) {
        await reader.cancel();
        return null;
      }
      text += decoder.decode(value, { stream: true });
    }
    return JSON.parse(text + decoder.decode());
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

function supabase(env, path, options = {}) {
  return fetch(new URL(path, env.SUPABASE_URL), {
    method: "POST",
    headers: {
      apikey: options.apikey ?? env.SUPABASE_PUBLISHABLE_KEY,
      "Content-Type": "application/json",
      ...(options.token && { Authorization: `Bearer ${options.token}` }),
    },
    body: JSON.stringify(options.body ?? {}),
  });
}

async function staffApi(request, env, pathname) {
  if (!env.SUPABASE_PUBLISHABLE_KEY) return json({ error: "Staff access is unavailable." }, 503);

  if (request.method === "POST" && request.headers.get("Origin") !== new URL(request.url).origin) {
    return json({ error: "Open staff sign-in from the portal." }, 403);
  }

  const cookie = "uips_staff";
  const session = request.headers.get("Cookie")?.match(/(?:^|;\s*)uips_staff=([\w.-]+)/)?.[1];
  const cookieOptions = "; Path=/api/staff; Secure; HttpOnly; SameSite=Strict";

  if (pathname === "/api/staff/recover" && request.method === "POST") {
    const { email } = await readJson(request) ?? {};
    if (typeof email !== "string" || email.length > 254) return json({ error: "Enter your school email." }, 400);
    const known = await privilegedRpc(env, "staff_email_exists", { p_email: email });
    if (known.ok && await known.json()) {
      const redirect = new URL("/setup", new URL(request.url).origin);
      await supabase(env, `/auth/v1/recover?redirect_to=${encodeURIComponent(redirect.href)}`, { body: { email } });
    }
    return json({ message: "If recovery email is available for this account, a link will arrive. Contact a school administrator for a private reset link if it does not arrive." });
  }

  if (pathname === "/api/staff/password" && request.method === "POST") {
    const input = await readJson(request) ?? {};
    if (typeof input.password !== "string" || input.password.length < 12 || input.password.length > 128) {
      return json({ error: "Enter a password between 12 and 128 characters." }, 400);
    }
    if (typeof input.setupToken === "string" && attemptSecret.test(input.setupToken)) {
      const tokenHash = await setupDigest(input.setupToken);
      const claim = await privilegedRpc(env, "claim_setup", { p_hash: tokenHash });
      const userId = claim.ok && await claim.json();
      if (!userId || !uuid.test(userId)) return json({ error: "This setup link is expired or was already used." }, 403);
      const response = await fetch(new URL(`/auth/v1/admin/users/${userId}`, env.SUPABASE_URL), {
        method: "PUT", headers: authAdminHeaders(env),
        body: JSON.stringify({ password: input.password, email_confirm: true }),
      });
      return response.ok ? json({ ok: true })
        : json({ error: "Could not save the password. Request a new private setup link." }, 503);
    }
    const token = input.token;
    if (typeof token !== "string" || !/^[\w.-]{40,4096}$/.test(token)) {
      return json({ error: "This setup link is invalid." }, 400);
    }
    const profile = await supabase(env, "/rest/v1/rpc/uips_staff_profile", { token });
    if (!profile.ok || !(await profile.json()).length) {
      return json({ error: "This setup link is expired or does not belong to a school account." }, 403);
    }
    const response = await fetch(new URL("/auth/v1/user", env.SUPABASE_URL), {
      method: "PUT",
      headers: { apikey: env.SUPABASE_PUBLISHABLE_KEY, Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ password: input.password }),
    });
    return response.ok ? json({ ok: true }) : json({ error: "Could not set the password. Request a new link." }, 400);
  }

  if (pathname === "/api/staff/logout" && request.method === "POST") {
    return json({}, 200, { "Set-Cookie": `${cookie}=${cookieOptions}; Max-Age=0` });
  }

  if (pathname === "/api/staff/me" && request.method === "GET") {
    if (!session) return json({ error: "Sign in to continue." }, 401);
    const result = await supabase(env, "/rest/v1/rpc/uips_staff_profile", { token: session });
    const profile = result.ok && (await result.json())[0];
    return profile ? json(profile) : json({ error: "Sign in to continue." }, 401);
  }

  if (pathname === "/api/staff/login" && request.method === "POST") {
    const input = await readJson(request);
    if (typeof input?.email !== "string" || typeof input?.password !== "string") {
      return json({ error: "Enter your email and password." }, 400);
    }
    const email = teacherLoginEmail(input.email);
    const auth = await supabase(env, "/auth/v1/token?grant_type=password", {
      body: { email, password: input.password },
    });
    if (!auth.ok) {
      if (/^[a-f0-9]{32}$/.test(input.password)) {
        const claimToken = await teacherPasswordToken(email,input.password);
        const pending = await privilegedRpc(env,"check_teacher_password",{p_hash:await setupDigest(claimToken)});
        if (pending.ok && await pending.json()) return json({setupToken:claimToken});
      }
      return json({ error: "Sign-in failed. Check your login and password." }, 401);
    }
    const { access_token, expires_in } = await auth.json();
    const profile = await supabase(env, "/rest/v1/rpc/uips_staff_profile", { token: access_token });
    if (!profile.ok) return json({ error: "Staff access is unavailable." }, 503);
    const [staff] = await profile.json();
    if (!staff) return json({ error: "This account does not have access to UIPS Speaks." }, 403);
    return json(staff, 200, {
      "Set-Cookie": `${cookie}=${access_token}${cookieOptions}; Max-Age=${Math.min(expires_in, 3600)}`,
    });
  }

  if (pathname === "/api/staff/catalog" && request.method === "GET") {
    if (!session) return json({ error: "Sign in to view your workspace." }, 401);
    const result = await supabase(env, "/rest/v1/rpc/uips_workspace_catalog", { token: session });
    return result.ok ? json(await result.json()) : json({ error: "The workspace is unavailable." }, 503);
  }

  if (pathname === "/api/staff/roster" && request.method === "GET") {
    if (!session) return json({ error: "Sign in to view your roster." }, 401);
    const roster = await supabase(env, "/rest/v1/rpc/uips_staff_roster", { token: session });
    if (!roster.ok) {
      return json({ error: "The roster is unavailable. Sign in again if your session expired." },
        roster.status === 401 ? 401 : 503);
    }
    return json(await roster.json());
  }

  if (pathname === "/api/staff/audio" && ["GET", "HEAD"].includes(request.method)) {
    const id = new URL(request.url).searchParams.get("attempt") ?? "";
    if (!session || !uuid.test(id)) return json({ error: "Sign in to play this recording." }, 401);
    const access = await supabase(env, "/rest/v1/rpc/uips_attempt_detail", {
      token: session, body: { p_attempt: id },
    });
    const detail = access.ok && await access.json();
    if (!detail?.path) return json({ error: "You do not have access to this recording." }, 403);
    const playbackState = await supabase(env, "/rest/v1/rpc/uips_audio_state", {
      token: session, body: { p_attempt: id },
    });
    if (playbackState.ok && (await playbackState.json())?.deletedAt) {
      return json({ error: "This recording was deleted under the school’s retention policy." }, 410);
    }
    const signed = await storage(env, `sign/${bucket}/${detail.path}`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ expiresIn: 90 }),
    });
    if (!signed.ok) return json({ error: "Cannot open this recording right now." }, 503);
    const { signedURL } = await signed.json();
    const range = request.headers.get("Range");
    const upstream = await fetch(new URL(`/storage/v1${signedURL}`, env.SUPABASE_URL), {
      method: request.method,
      headers: range ? { Range: range } : {},
    });
    if (![200, 206, 416].includes(upstream.status)) return json({ error: "This recording is unavailable." }, 503);
    const headers = new Headers({ "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" });
    for (const name of ["Content-Type", "Content-Length", "Content-Range", "Accept-Ranges"]) {
      const value = upstream.headers.get(name);
      if (value) headers.set(name, value);
    }
    return new Response(upstream.body, { status: upstream.status, headers });
  }

  if (pathname === "/api/staff/action" && request.method === "POST") {
    if (!session) return json({ error: "Sign in again to continue." }, 401);
    const input = await readJson(request, 512_000);
    const call = async (name, body) => {
      const response = await supabase(env, `/rest/v1/rpc/uips_${name}`, { token: session, body });
      if (!response.ok) return { error: response.status === 401 ? "session" : "invalid" };
      return response.json();
    };
    let result;
    if (input?.action === "attempt" && uuid.test(input.id ?? "")) {
      result = await call("attempt_detail", { p_attempt: input.id });
      if (result?.path) {
        const { path, ...detail } = result;
        const [rubric, retention] = await Promise.all([
          call("attempt_rubric", { p_attempt: input.id }),
          call("audio_state", { p_attempt: input.id }),
        ]);
        return json({ ...detail, rubric, retention,
          audio: retention?.deletedAt ? null : `/api/staff/audio?attempt=${detail.id}` });
      }
    } else if (input?.action === "mark" && uuid.test(input.id ?? "")) {
      result = await call("save_rubric_mark", {
        p_attempt: input.id, p_mark: input.mark, p_feedback: input.feedback,
        p_final: input.final, p_scores: input.scores ?? null,
      });
    } else if (input?.action === "retake" && uuid.test(input.id ?? "")) {
      result = await call("open_retake", { p_attempt: input.id });
    } else if (input?.action === "delete_audio" && uuid.test(input.id ?? "")) {
      result = await deleteAudio(env, call, input.id);
    } else if (input?.action === "admin" && typeof input.operation === "string") {
      if (input.operation === "teacher_accounts") result = await call("teacher_accounts");
      else if (input.operation === "generate_teacher_logins") result = await generateTeacherLogins(env, call, input.data, request.url);
      else if (input.operation === "generate_codes") result = await generateCodes(env, call, input.data);
      else if (input.operation === "invite_teacher") result = await inviteTeacher(env, call, input.data, request.url);
      else if (input.operation === "configure_rubric") result = await call("configure_rubric", {
        p_exam: input.data?.id, p_rubric: input.data?.rubric,
      });
      else if (input.operation === "remove_assignment") result = await call("remove_teacher_assignment", {
        p_teacher: input.data?.teacherId, p_year: input.data?.yearId,
        p_section: input.data?.sectionId, p_subject: input.data?.subject,
      });
      else if (["get_retention", "configure_retention"].includes(input.operation)) {
        result = await call("retention", {
          p_action: input.operation === "get_retention" ? "get" : "configure", p_data: input.data ?? {},
        });
      }
      else result = await call("admin", { p_action: input.operation, p_data: input.data ?? {} });
    }
    if (!result || result.error === "forbidden") return json({ error: "You do not have access to this item." }, 403);
    const errors = {
      session: "Your session expired. Sign in again.",
      finalized: "This mark has been finalized.",
      invalid: "The school records did not accept those values. Check the form and try again.",
      year_dates: "The academic year end date must be on or after its start date.",
      year_label: "Enter an academic year label.",
      year_exists: "This year already exists. Use Edit Dates on its row.",
      exam_dates: "Enter valid exam times. Closing must be later than opening.",
      exam_year: "Select an existing academic year.",
      exam_duration: "Recording limits must be 1 to 360 seconds, with the maximum at least the minimum.",
      exam_sections: "Choose one or more eligible school sections.",
      exam_fields: "Check the exam title, term, subject, and maximum mark.",
      exam_exists: "This year already has an exam for that term and subject.",
      exam_not_draft: "Only exam drafts can be edited or scheduled.",
      schedule_dates: "Edit the draft and enter opening and closing times before scheduling.",
      exam_no_students: "No students are enrolled for the selected year and sections.",
      account: "This email may already have a Supabase account. Ask the portal administrator to verify the account before linking it.",
      retention: "This recording is not eligible for deletion under the school’s retention policy.",
      retake_closed: "A retake can only be opened while the exam is open.",
    };
    return result.error ? json({ error: errors[result.error] ?? "This action could not be completed." },
      result.error === "session" ? 401 : 400) : json(result);
  }

  return json({ error: "This endpoint was not found." }, 404);
}

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const encoder = new TextEncoder();
const bucket = "uips-speaking-recordings";
const attemptSecret = /^[a-f0-9]{64}$/;

function privilegedHeaders(env) {
  const key = env.SUPABASE_SERVER_KEY;
  return { apikey: key, ...(key?.startsWith("eyJ") && { Authorization: `Bearer ${key}` }) };
}

function privilegedRpc(env, name, body) {
  return fetch(new URL(`/rest/v1/rpc/uips_${name}`, env.SUPABASE_URL), {
    method: "POST",
    headers: { ...privilegedHeaders(env), "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

function authAdminHeaders(env) {
  const key = env.SUPABASE_AUTH_ADMIN_KEY ?? env.SUPABASE_SERVER_KEY;
  return { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" };
}

function hex(buffer) {
  return Array.from(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function setupDigest(token) {
  return `\\x${hex(await crypto.subtle.digest("SHA-256", encoder.encode(token)))}`;
}

function teacherLoginEmail(value) {
  const login = value.trim().toLowerCase();
  return /^[a-z0-9][a-z0-9.-]{2,47}$/.test(login) ? login + "@accounts.uipsspeaks.online" : login;
}

async function generateTeacherLogins(env, call, data, url) {
  const accounts = await call("teacher_accounts");
  if (!Array.isArray(accounts)) return accounts;
  if (!Array.isArray(data?.ids) || !data.ids.length || data.ids.length > 25 || (data.reset && data.ids.length !== 1)) {
    return { error: "invalid" };
  }
  const output = [];
  const skipped = [];
  for (const id of new Set(data.ids)) {
    const account = accounts.find(entry => entry.id === id);
    if (!account || (account.status !== "No Login" && !data.reset)) {
      skipped.push(id);
      continue;
    }
    const username = data.usernames?.[id] || id.toLowerCase();
    if (!account.email && !account.login && !/^[a-z0-9][a-z0-9.-]{2,47}$/.test(username)) {
      skipped.push(id);
      continue;
    }
    const email = account.login ?? account.email ?? teacherLoginEmail(username);
    const password = hex(crypto.getRandomValues(new Uint8Array(16)));
    let userId;
    if (account.login) {
      const linked = await privilegedRpc(env,"linked_teacher",{p_teacher:id});
      userId = linked.ok && await linked.json();
      if (!userId || !uuid.test(userId)) { skipped.push(id); continue; }
    }
    const response = await fetch(new URL("/auth/v1/admin/users" + (userId ? "/" + userId : ""),env.SUPABASE_URL), {
      method: userId ? "PUT" : "POST",
      headers: authAdminHeaders(env),
      body: JSON.stringify({ ...(userId ? {} : {email,email_confirm:false}),password:hex(crypto.getRandomValues(new Uint8Array(32))) }),
    });
    if (!response.ok) { skipped.push(id); continue; }
    if (!userId) {
      userId = (await response.json()).id;
      const link = await privilegedRpc(env,"teacher_login",{p_teacher:id,p_user:userId,p_login:email});
      if (!link.ok || !(await link.json())) {
        await fetch(new URL("/auth/v1/admin/users/" + userId,env.SUPABASE_URL),{method:"DELETE",headers:authAdminHeaders(env)});
        skipped.push(id);
        continue;
      }
    }
    const claimToken = await teacherPasswordToken(email,password);
    const issue = await privilegedRpc(env,"issue_teacher_password",{p_user:userId,p_hash:await setupDigest(claimToken)});
    if (!issue.ok || !(await issue.json())) { skipped.push(id); continue; }
    const login = email.endsWith("@accounts.uipsspeaks.online") ? email.split("@")[0] : email;
    output.push({id,login,password,url:new URL("/staff?role=teacher",url).href});
  }
  return {credentials:output,skipped};
}

async function teacherPasswordToken(email,password) {
  return hex(await crypto.subtle.digest("SHA-256",encoder.encode(JSON.stringify([email,password]))));
}

async function inviteTeacher(env, call, data, url) {
  const catalog = await call("admin", { p_action: "catalog", p_data: {} });
  if (catalog?.error) return catalog;
  const teacher = catalog?.teachers?.find((entry) => entry.id === data?.id);
  if (!teacher?.email) return { error: "invalid" };
  const setup = new URL("/setup", url).href;
  if (data?.mode === "link") {
    let userId;
    if (teacher.linked) {
      const result = await privilegedRpc(env, "linked_teacher", { p_teacher: teacher.id });
      userId = result.ok && await result.json();
    } else {
      const response = await fetch(new URL("/auth/v1/admin/users", env.SUPABASE_URL), {
        method: "POST", headers: authAdminHeaders(env),
        body: JSON.stringify({ email: teacher.email, email_confirm: false }),
      });
      if (!response.ok) return { error: "account" };
      const user = await response.json();
      const linked = await privilegedRpc(env, "link_teacher", { p_teacher: teacher.id, p_user: user.id });
      if (linked.ok && await linked.json()) userId = user.id;
    }
    if (!userId || !uuid.test(userId)) return { error: "invalid" };
    const token = hex(crypto.getRandomValues(new Uint8Array(32)));
    const issue = await privilegedRpc(env, "issue_setup", { p_user: userId, p_hash: await setupDigest(token) });
    return issue.ok && await issue.json() ? { link: `${setup}#setup_token=${token}` } : { error: "invalid" };
  }
  if (teacher.linked) return { error: "invalid" };
  const target = new URL("/auth/v1/invite", env.SUPABASE_URL);
  target.searchParams.set("redirect_to", setup);
  const response = await fetch(target, {
    method: "POST",
    headers: authAdminHeaders(env),
    body: JSON.stringify({ email: teacher.email }),
  });
  if (!response.ok) return { error: "invalid" };
  const { id } = await response.json();
  const result = await privilegedRpc(env, "link_teacher", { p_teacher: teacher.id, p_user: id });
  return result.ok && await result.json() ? { ok: true } : { error: "invalid" };
}

async function codeDigest(key, value) {
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(value));
  return hex(signature);
}

async function generateCodes(env, call, data) {
  const students = await call("admin", { p_action: "code_targets", p_data: { id: data?.id } });
  if (!Array.isArray(students)) return students;
  if (!students.length || !env.STUDENT_CODE_HMAC_KEY) return { error: "invalid" };
  const key = await crypto.subtle.importKey("raw", encoder.encode(env.STUDENT_CODE_HMAC_KEY),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const codes = await Promise.all(students.map(async (student) => {
    const code = Array.from(crypto.getRandomValues(new Uint8Array(12)), (v) => alphabet[v & 31]).join("");
    const hash = await codeDigest(key, `student-code:${code}`);
    return { ...student, code, hash };
  }));
  const issued = await call("admin", {
    p_action: "issue_codes", p_data: { id: data.id, codes: codes.map(({ id, hash }) => ({ id, hash })) },
  });
  return issued?.ok ? codes.map(({ hash, ...entry }) => entry) : issued;
}

function storage(env, path, options = {}) {
  return fetch(new URL(`/storage/v1/object/${path}`, env.SUPABASE_URL), {
    ...options,
    headers: {
      ...privilegedHeaders(env),
      ...options.headers,
    },
  });
}

async function deleteAudio(env, call, id) {
  const request = await call("retention", { p_action: "request", p_data: { id } });
  if (!request?.path) return request;
  const removed = await storage(env, bucket, {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ prefixes: [request.path] }),
  });
  if (!removed.ok) return { error: "invalid" };
  return call("retention", { p_action: "complete", p_data: { id } });
}

function receipt(attempt) {
  const { name, title, section, submittedAt } = attempt;
  return json({ name, title, section, submittedAt });
}

async function recordingApi(env, rpc, key, pathname, input) {
  if (!attemptSecret.test(input?.session ?? "")) return json({ error: "Your session is invalid." }, 400);
  const hash = `\\x${await codeDigest(key, `session:${input.session}`)}`;
  const response = await rpc("attempt_upload", { p_session: hash });
  if (!response.ok) return json({ error: "Recording access is temporarily unavailable." }, 503);
  const attempt = await response.json();
  if (attempt?.submittedAt) return receipt(attempt);
  if (!attempt || Date.parse(attempt.deadline) <= Date.now()) {
    return json({ error: "Your recording session expired. Contact your teacher." }, 410);
  }

  if (pathname === "/api/exam/upload") {
    const signed = await storage(env, `upload/sign/${bucket}/${attempt.path}`, { method: "POST" });
    if (!signed.ok) return json({ error: "Upload access is unavailable. Try again." }, 503);
    const result = await signed.json();
    const destination = new URL(`/storage/v1/object/upload/sign/${bucket}/${attempt.path}`, env.SUPABASE_URL);
    const signedPath = new URL(result.url, env.SUPABASE_URL);
    const token = result.token ?? signedPath.searchParams.get("token");
    if (!token) return json({ error: "Upload access is unavailable. Try again." }, 503);
    destination.searchParams.set("token", token);
    return json({ uploadUrl: destination.href });
  }

  const audio = await storage(env, `${bucket}/${attempt.path}`, { headers: { Range: "bytes=0-43" } });
  const size = Number(audio.headers.get("Content-Range")?.match(/^bytes 0-43\/(\d+)$/)?.[1]);
  if (audio.status !== 206 || !Number.isSafeInteger(size) || size < 44 || size > attempt.maxBytes ||
      audio.headers.get("Content-Type")?.split(";")[0] !== "audio/wav") {
    await audio.body?.cancel();
    return json({ error: "The uploaded recording could not be verified. Try submitting again." }, 422);
  }
  const bytes = await audio.arrayBuffer();
  const data = new DataView(bytes);
  if (bytes.byteLength !== 44 || data.getUint32(0) !== 0x52494646 ||
      data.getUint32(8) !== 0x57415645 || data.getUint32(12) !== 0x666d7420 ||
      data.getUint32(16, true) !== 16 || data.getUint16(20, true) !== 1 ||
      data.getUint16(22, true) !== 1 || data.getUint32(24, true) !== 8000 ||
      data.getUint32(28, true) !== 16000 || data.getUint16(32, true) !== 2 ||
      data.getUint16(34, true) !== 16 || data.getUint32(36) !== 0x64617461 ||
      data.getUint32(4, true) !== size - 8 || data.getUint32(40, true) !== size - 44 || size % 2 !== 0) {
    return json({ error: "The uploaded recording has an unsupported format." }, 422);
  }
  const ms = Math.floor((size - 44) / 16);
  if (ms < attempt.minSeconds * 1000 || ms > attempt.maxSeconds * 1000) {
    return json({ error: "The recording is outside the exam time limits." }, 422);
  }
  const finish = await rpc("finish_attempt", { p_session: hash, p_path: attempt.path, p_bytes: size, p_ms: ms });
  if (!finish.ok) return json({ error: "Submission could not be confirmed. Try again." }, 503);
  const result = await finish.json();
  return result.error ? json({ error: "Could not save the recording before the deadline." }, 422) : receipt(result);
}

async function studentApi(request, env, url) {
  if (!env.SUPABASE_SERVER_KEY || !env.STUDENT_CODE_HMAC_KEY) {
    return json({ error: "Exam access is temporarily unavailable." }, 503);
  }
  const rpc = (name, body) => supabase(env, `/rest/v1/rpc/uips_${name}`, {
    body, apikey: env.SUPABASE_SERVER_KEY,
    token: env.SUPABASE_SERVER_KEY.startsWith("eyJ") ? env.SUPABASE_SERVER_KEY : undefined,
  });
  if (url.pathname === "/api/exam/info" && request.method === "GET") {
    const exam = url.searchParams.get("exam") ?? "";
    const section = url.searchParams.get("section") ?? "";
    if (!uuid.test(exam) || !uuid.test(section)) return json({ error: "This exam link is invalid." }, 400);
    const result = await rpc("exam_info", { p_exam: exam, p_section: section });
    if (!result.ok) return json({ error: "Exam access is temporarily unavailable." }, 503);
    const info = await result.json();
    return info ? json(info) : json({ error: "This exam link is unavailable." }, 404);
  }
  if (request.method === "POST") {
    if (request.headers.get("Origin") !== url.origin) return json({ error: "Use the exam portal." }, 403);
    const input = await readJson(request);
    const key = await crypto.subtle.importKey("raw", encoder.encode(env.STUDENT_CODE_HMAC_KEY),
      { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    if (["/api/exam/upload", "/api/exam/finish"].includes(url.pathname)) {
      return recordingApi(env, rpc, key, url.pathname, input);
    }
    if (!["/api/exam/code", "/api/exam/start"].includes(url.pathname)) {
      return json({ error: "This endpoint was not found." }, 404);
    }
    const exam = input?.exam || null;
    const section = input?.section || null;
    const code = typeof input?.code === "string" ? input.code.replace(/[\s-]/g, "").toUpperCase() : "";
    if (!/^[A-Z2-9]{12}$/.test(code) || Boolean(exam) !== Boolean(section) ||
        (exam && (!uuid.test(exam) || !uuid.test(section)))) {
      return json({ error: "Enter the 12-character code issued by your school." }, 400);
    }
    const ip = request.headers.get("CF-Connecting-IP") ?? "unknown";
    const [codeHash, clientHash] = await Promise.all([
      codeDigest(key, `student-code:${code}`),
      codeDigest(key, `rate-limit:${ip}`),
    ]);
    const result = await rpc("check_code", {
      p_code: `\\x${codeHash}`, p_client: clientHash, p_exam: exam, p_section: section,
    });
    if (!result.ok) return json({ error: "Exam access is temporarily unavailable." }, 503);
    const check = await result.json();
    const errors = {
      invalid: "That code is invalid or belongs to another exam section.",
      scheduled: "This exam has not opened yet.",
      closed: "This exam has closed.",
      submitted: "Your recording has already been submitted.",
      limited: "Too many code attempts. Wait a minute and try again.",
    };
    if (check.error) return json({ error: errors[check.error] }, check.error === "limited" ? 429 : 400);
    if (url.pathname === "/api/exam/code") return json(check);
    if (!attemptSecret.test(input.session ?? "")) return json({ error: "Invalid recording request." }, 400);
    const start = await rpc("start_attempt", {
      p_code: `\\x${codeHash}`, p_exam: exam, p_section: section,
      p_session: `\\x${await codeDigest(key, `session:${input.session}`)}`,
    });
    if (!start.ok) return json({ error: "Could not start this recording. Try again." }, 503);
    const session = await start.json();
    if (session.error) {
      return json({ error: errors[session.error] ?? "A recording is already in progress for this exam." }, 409);
    }
    const { deadline, minSeconds, maxSeconds, maxBytes, prompt, title } = session;
    return json({ deadline, minSeconds, maxSeconds, maxBytes, prompt, title });
  }
  return json({ error: "This endpoint was not found." }, 404);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const { pathname } = url;
    if (pathname === "/api/status" && request.method === "GET") {
      return json({ portal: "UIPS Speaks", timeZone: env.SCHOOL_TIME_ZONE });
    }
    if (pathname.startsWith("/api/staff/")) {
      try {
        return await staffApi(request, env, pathname);
      } catch {
        return json({ error: "Staff access is temporarily unavailable." }, 503);
      }
    }
    if (pathname.startsWith("/api/exam/")) {
      try {
        return await studentApi(request, env, url);
      } catch {
        return json({ error: "Exam access is temporarily unavailable." }, 503);
      }
    }
    if (pathname.startsWith("/api/")) {
      return json({ error: "This endpoint was not found." }, 404);
    }
    return env.ASSETS.fetch(request);
  },
};
