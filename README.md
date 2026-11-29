# UIPS Speaks

Speaking-exam portal for United International Private School. The Cloudflare Worker serves the frontend and calls Supabase over HTTPS. Dates shown to school users use Asia/Dubai.

## Local development

1. Install Node.js and run `npm ci`.
2. Copy `.dev.vars.example` to `.dev.vars`. Use a development Supabase project with fictional data. Set `SUPABASE_URL` in that file to override the production URL for local work. Update the Supabase origin in `public/_headers` when pointing a local browser at a different Storage project.
3. Run `npm run dev` and open the local URL.
4. Before deploying, run `npm run check`, `npm run build`, and `npx wrangler deploy --dry-run`.

## Database and deployment

Apply the versioned SQL in `supabase/migrations` in chronological order through migration tooling. The migrations use a dedicated `uips` schema and a private `uips-speaking-recordings` bucket. Staff queries run as authenticated RPCs and check the signed-in user's active school profile and assignments.

The production hostname is `uipsspeaks.online`, attached to Worker `uipsspeaks`. Keep account tokens out of the repository. Set the runtime keys through Wrangler secrets and the project URL through Worker configuration. Use the publishable key for staff session requests and the dedicated server key for Storage and privileged RPCs. The project's Auth admin endpoint currently requires the legacy service-role JWT in `SUPABASE_AUTH_ADMIN_KEY`. Keep both server credentials private. Preserve `STUDENT_CODE_HMAC_KEY` when redeploying. Rotating it invalidates issued section links and pending recording sessions. Deploy with `npm run deploy`.

Staff can sign in once their Supabase Auth user has an active UIPS staff profile. Teacher cards use a school email or school username and a generated password that works directly at Staff Sign In.

## First exam

1. Open **Admin Access** and sign in with the administrator account.
2. Add the current academic year. Confirm the school’s grade and section labels under **Grades & Sections**.
3. View the student roster in **Grades & Sections**. Under **Teachers**, use **Preview Card** for one teacher or **Print Selected Cards** for a group. After generating cards, use **Bulk Download PDF** for one file with the selected logins, or download an individual card as a PNG. Give the bulk PDF privately to the administrator distributing the cards. Generating a replacement card changes that teacher’s password.
4. In **Exams**, filter the created exams by year or status. Use **Create New Exam** to save a draft and schedule it to capture the participating roster. **Edit Dates** adjusts the Dubai exam window. **Delete Exam** removes it from the active list and keeps submissions in Archive. Use the **Deleted** filter to restore an exam.
5. In the exam, open **Section Links and QR Codes**. Print or copy one link for each participating section and share it with that class. While the exam is open, the link shows the names of students in that section. Each student selects their own name and confirms it before recording.
6. Expand an exam in **Overview** to see its subject and participating grades. Open **Recordings & Results** or **Archive** to play permitted recordings and download an Excel workbook for a specific exam and class. Use **Next Unmarked** to move between submissions. Teachers can view and export results only for their active assignments.

## Recording, capacity, and retention

The browser captures 8 kHz mono PCM with an AudioWorklet and records up to the configured maximum, capped at six minutes. The upload goes directly to private storage. The Worker verifies the 44-byte WAV header and actual object size before the database checks elapsed time and atomically finalizes the attempt. This checks duration and format. It does not identify who spoke or determine whether the recording contains speech. Repeat finalization returns the stored receipt. On network failure, leave the page open and retry. The page warns before navigation because it keeps the recording in memory. If a student refreshes in the same tab, they can choose their name again and restart recording within the exam and session deadlines.

New sessions are refused at closing. A session started before closing has up to the configured maximum recording time plus three minutes for upload. File size is approximately 1.92 MB for two minutes, 3.84 MB for four minutes, and 5.76 MB for six minutes. A retake adds another file. A 100-student year sitting English and Arabic stores about 384 MB at two minutes each, before retakes or archived terms. Multiply file size by expected replays to estimate download transfer.

Before exam day, verify that the Supabase project is active, that its live usage leaves enough storage and egress for the cohort, and that a fictional test student and assigned teacher can upload and replay. UIPS recordings use a private bucket, write-once signed uploads, and authorized playback. Exam closure, retakes, and archival all preserve recordings. Keep the project owner’s credentials limited to authorized operators. Protect Storage objects and the attempt records that map them with access-controlled backups and test restoration using fictional records.

## Verification

Run `node tests/browser.mjs` against a local Worker with Microsoft Edge installed. It tests recording with a simulated microphone and mocked exam APIs. Run `node tests/storage.mjs` only with the authorized test URL and server key set in the shell. Its synthetic objects use a temporary prefix and are removed after the trial. The SQL in `supabase/tests/acceptance.sql` must run in a transaction that is rolled back. It verifies fictional rosters, section entry, access boundaries, marking, retakes, and archive behavior without retaining school records.
