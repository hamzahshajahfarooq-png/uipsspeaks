# UIPS Speaks

Speaking-exam portal for United International Private School. The Cloudflare Worker serves the frontend and calls Supabase over HTTPS. Dates shown to school users use Asia/Dubai.

## Local development

1. Install Node.js and run `npm ci`.
2. Copy `.dev.vars.example` to `.dev.vars`. Use a development Supabase project with fictional data. Set `SUPABASE_URL` in that file to override the production URL for local work. Update the Supabase origin in `public/_headers` when pointing a local browser at a different Storage project.
3. Run `npm run dev` and open the local URL.
4. Before deploying, run `npm run check`, `npm run build`, and `npx wrangler deploy --dry-run`.

## Database and deployment

Apply the versioned SQL in `supabase/migrations` in chronological order through migration tooling. The migrations use a dedicated `uips` schema and a private `uips-speaking-recordings` bucket. Staff queries run as authenticated RPCs and check the signed-in user's active school profile and assignments.

The production hostname is `uipsspeaks.online`, attached to Worker `uipsspeaks`. Keep account tokens out of the repository. Set the runtime keys through Wrangler secrets and the project URL through Worker configuration. Use the publishable key for staff session requests and the dedicated server key for Storage and privileged RPCs. The project's Auth admin endpoint currently requires the legacy service-role JWT in `SUPABASE_AUTH_ADMIN_KEY`. Keep both server credentials private. Preserve the code HMAC secret when redeploying. Rotating it invalidates previously issued codes and pending recording sessions. Deploy with `npm run deploy`.

Supabase Auth must allow the exact portal `/setup` URL. Staff can sign in only once their Auth user has an active UIPS staff profile. Keep any shared project's global Auth and email settings coordinated with its other applications. Administrators can create private teacher setup and reset links for direct distribution. Email invitations and self-service reset emails require a working SMTP configuration for the school’s recipient addresses.

## First exam

1. Open **Admin Access** and sign in with the administrator account. If the school supplied a private setup link instead of a password, use that link to set a password first.
2. Add the current academic year. Confirm the school’s grade and section labels under **Grades & Sections**.
3. View the student roster in **Grades & Sections**. In **Teachers**, assign teachers by year, section, and subject. Generate logins for new teachers and share each teacher’s temporary password privately. Temporary passwords expire after 24 hours and can only be used to choose a new password.
4. In **Exams**, save a draft with the Dubai opening and closing times, participating sections, prompt, and recording limits. Add an optional rubric while the exam is in draft. Schedule the exam to capture the participating roster.
5. In the scheduled exam, open **Section Links and QR Codes** and print or copy the links. Generate the student codes and distribute each code privately to its matching student. Generating a replacement batch revokes the previous codes.
6. In the exam roster, filter to the class and open a recording. Save drafts or finalize marks. Use **Next Unmarked** to move between submissions. Closing an exam preserves playback and exports.

## Recording, capacity, and retention

The browser captures 8 kHz mono PCM with an AudioWorklet and records up to the configured maximum, capped at six minutes. The upload goes directly to private storage. The Worker verifies the 44-byte WAV header and actual object size before the database checks elapsed time and atomically finalizes the attempt. This checks duration and format. It does not identify who spoke or determine whether the recording contains speech. Repeat finalization returns the stored receipt. On network failure, leave the page open and retry. The page warns before navigation because it keeps the recording in memory. If the student refreshes in the same tab, they can re-enter their code and restart recording within the existing exam and session deadlines.

New sessions are refused at closing. A session started before closing has up to the configured maximum recording time plus three minutes for upload. File size is approximately 1.92 MB for two minutes, 3.84 MB for four minutes, and 5.76 MB for six minutes. A retake adds another file. A 100-student year sitting English and Arabic stores about 384 MB at two minutes each, before retakes or archived terms. Multiply file size by expected replays to estimate download transfer.

Before exam day, verify that the Supabase project is active in its dashboard, that its live usage leaves enough storage and egress for the cohort, and that a fictional test student and assigned teacher can upload and replay. Check any planned file backup separately from database backups. Preserve Storage objects and the database records that map them to attempts, use access-controlled backup storage, and test restore with fictional data. Closing an exam does not delete recordings. Once the school approves a retention policy, an administrator can record it in **Archive** and explicitly delete eligible audio from the marking panel. The action is audited and preserves the submission record and marks.

## Verification

Run `node tests/browser.mjs` against a local Worker with Microsoft Edge installed. It tests recording with a simulated microphone and mocked exam APIs. Run `node tests/storage.mjs` only with the authorized test URL and server key set in the shell. Its synthetic objects use a temporary prefix and are removed after the trial. The SQL in `supabase/tests/acceptance.sql` must run in a transaction that is rolled back. It verifies fictional rosters, codes, access boundaries, marking, retakes, and archive behavior without retaining school records.
