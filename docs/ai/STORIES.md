# Improvement Stories

Drafted 2026-12-23 from a code review across four areas: learning data, security, product and engineering. Findings come from reading the code, not from running the app.

Stories are sorted by severity: harm to accounts first, then wrong or lost progress, then product value. Effort is S (small) or M (medium). **HITL** needs a human decision or action; **AFK** can be built and merged without one.

Every story ships with tests for its acceptance criteria. Story 4 added the test runner (`npm test`) and CI that runs tests, type check and lint.

| # | Story | Priority | Effort | Type | Blocked by |
|---|---|---|---|---|---|
| 1 | Signed login session | P0 | M | HITL | None |
| 2 | Keep queued ratings in the right account | P0 | S | AFK | None |
| 3 | Correct SM-2 scheduling | P0 | S | HITL | None |
| 4 | Never rate the wrong ayah | P0 | S | AFK | None |
| 5 | Keep guest progress after sign-in | P0 | M | AFK | 2 |
| 6 | Hide the answer on retry | P1 | S | AFK | None |
| 7 | Never abandon unsynced ratings | P1 | S | AFK | 2 |
| 8 | Reset progress everywhere | P1 | M | AFK | None |
| 9 | Undo a rating everywhere | P1 | S | AFK | 8 |
| 10 | Keep devices in step | P1 | M | AFK | 8 |
| 11 | Stay signed in when the session check fails | P1 | S | AFK | None |
| 12 | Correct surah and package content | P1 | S | AFK | None |
| 13 | Harden the server | P2 | S | AFK | 1 |
| 14 | Accurate streaks | P2 | M | AFK | None |
| 15 | Daily plan and backlog recovery | P2 | M | AFK | 3 |
| 16 | Recall from the previous ayah | P2 | S | AFK | 6 |
| 17 | Learn a new ayah before being tested | P2 | M | AFK | None |
| 18 | Practise without waiting for the network | P2 | M | HITL | None |
| 19 | Open the app offline | P2 | M | AFK | 11, 18 |
| 20 | Remove dead code | P3 | S | AFK | None |

---

## P0: account safety and correct ratings

### Story 1: Signed login session

**As a** signed-in user, **I want** my session to be impossible to forge, **so that** nobody can open my account by knowing my Quran.com ID.

**What to build**

The login cookie currently holds a raw user ID that the server trusts. Replace it with one signed, expiring session cookie, checked the same way by every user route.

**Acceptance criteria**

- [x] Every user route, including session, status, profile and bookmarks, gets the user's identity only from the verified session.
- [x] A forged, altered or expired cookie returns 401, or "not linked" from the session and status checks.
- [x] The old raw-ID cookies are no longer accepted.
- [x] The signing secret comes from an environment variable, is listed without a value in the example env file, and sign-in fails closed if it is missing.

**Human step:** add the secret to the hosting environment before deploying. All signed-in users must log in again.

**Out of scope:** revoking a session from the server.

**Blocked by:** None - can start immediately

### Story 2: Keep queued ratings in the right account

**As a** person sharing a browser, **I want** my unsynced ratings to go only to my account, **so that** my progress never overwrites someone else's.

**What to build**

Queued ratings currently go to whoever is signed in. Send only the active user's items, and have the server reject mismatches.

**Acceptance criteria**

- [x] If A rates offline and signs out, and B signs in, nothing from A reaches B's account.
- [x] A's items stay queued and sync when A signs in again.
- [x] The server rejects a rating whose user differs from the session user.

**Blocked by:** None - can start immediately

### Story 3: Correct SM-2 scheduling

**As a** person memorizing, **I want** each rating to affect my schedule as its label says, **so that** strong ayahs spread out and weak ones return sooner.

**What to build**

Ratings of 1-4 are used directly in a formula that expects 0-5. As a result ease never rises, Good and Easy give the same next interval, and Hard resets to one day.

Proposed rules:

| Rating | SM-2 quality | Next interval once established |
|---|---|---|
| Again | 1 | Restart at 1 day |
| Hard | 3 | Current interval x 1.2 |
| Good | 4 | Current interval x ease |
| Easy | 5 | Current interval x ease x 1.3 |

**Acceptance criteria**

- [x] Easy raises ease, Good keeps it, and Hard and Again lower it, never below 1.3.
- [x] For an established ayah, the intervals are ordered Again < Hard < Good < Easy.
- [x] A 60-day ayah rated Hard does not drop to 1 day.
- [x] A retry in the same session does not lengthen the interval a second time.
- [x] The dates previewed on the buttons match what is saved.
- [x] Existing ease values and due dates are unchanged until the next rating.

**Decided 2026-12-23:** multipliers 1.2 and 1.3, with no hifz-specific maximum interval. They are starting values, not measured ones.

**Blocked by:** None - can start immediately

### Story 4: Never rate the wrong ayah

**As a** person practising, **I want** the rating buttons to work only for the ayah on screen, **so that** a quick tap does not change the previous one.

**What to build**

Rating stays enabled while the next ayah loads or after it fails. Disable it until the expected ayah is ready.

**Acceptance criteria**

- [x] Ratings are disabled while an ayah is loading and after a load fails.
- [x] Tapping repeatedly on a slow connection saves one rating per ayah shown.
- [x] A slow or failed bookmark check does not hold up the rating buttons.

**Blocked by:** None - can start immediately

### Story 5: Keep guest progress after sign-in

**As a** guest, **I want** my progress to come with me when I sign in, **so that** creating an account does not look like losing my work.

**What to build**

Migration currently looks for guest data on the server, but it exists only in the browser. Move it from the browser after sign-in, for new and existing accounts, and remove the server version.

**Acceptance criteria**

- [x] After sign-in, a user with guest data is asked whether to add it to the account, which protects shared devices.
- [x] Accepting moves progress, surah tracks and package enrollments, then syncs them.
- [x] If the account already has progress for an ayah, the newest record wins and no duplicates appear.
- [x] Declining, or a failure partway through, leaves the guest data intact.
- [x] Repeating the migration does not change the result.

**Blocked by:** Story 2

---

## P1: reliable progress and content

### Story 6: Hide the answer on retry

**As a** person who rated Again or Hard, **I want** the ayah hidden when it returns, **so that** the retry tests my memory.

**Acceptance criteria**

- [ ] Every retry starts hidden, even when the same ayah returns immediately.
- [ ] When other ayahs remain, at least two appear before the retry.
- [ ] When none remain, the retry still appears and starts hidden.

**Blocked by:** None - can start immediately

### Story 7: Never abandon unsynced ratings

**As a** user on an unreliable connection, **I want** ratings to keep retrying, **so that** a short outage does not strand my progress on one device.

**What to build**

Items stop syncing for good after three failures, or if the tab closes mid-sync.

**Acceptance criteria**

- [ ] Network, server and expired-session errors retry with increasing delays and no permanent limit.
- [ ] Items interrupted mid-sync, or already stuck from earlier failures, are picked up at the next app start.
- [ ] Reconnecting triggers a sync from any screen.
- [x] Saving a rating does not wait for the network. (done in Story 5)
- [ ] The user can see when ratings are waiting to sync.

**Blocked by:** Story 2

### Story 8: Reset progress everywhere

**As a** signed-in user, **I want** a reset to clear my account as well as this device, **so that** old progress does not return.

**Acceptance criteria**

- [ ] Resetting removes the selected progress from the server, for the signed-in user only.
- [ ] Reloading or signing in on a new device does not restore it.
- [ ] A reset made offline is queued and completes on reconnect.
- [ ] Failures are shown to the user, not ignored.

**Blocked by:** None - can start immediately

### Story 9: Undo a rating everywhere

**As a** user who tapped the wrong button, **I want** undo to correct my account too, **so that** the mistake does not survive on the server.

**Acceptance criteria**

- [ ] Undo restores the previous schedule both locally and on the server.
- [ ] Undoing an ayah's first rating removes its record in both places.
- [ ] Undo works whether or not the original rating has already synced.
- [ ] The last rating of a session can be undone from the summary screen.

**Blocked by:** Story 8

### Story 10: Keep devices in step

**As a** person using a phone and a laptop, **I want** both to show my latest progress, **so that** an outdated device does not overwrite newer work.

**What to build**

A device currently pulls progress only when it has none. Pull and merge whenever the app loads.

**Acceptance criteria**

- [ ] A rating on one device appears on the other after the app loads.
- [ ] For each ayah the newest record wins, with no duplicates.
- [ ] Unsynced local ratings survive the merge.
- [ ] Progress reset on one device is not restored by another.
- [ ] Accounts with more than 1,000 progress records load completely.

**Blocked by:** Story 8

### Story 11: Stay signed in when the session check fails

**As a** signed-in user, **I want** a failed check not to turn me into a guest, **so that** my ratings stay in my account.

**Acceptance criteria**

- [ ] A network or server error is treated as "unknown", not "signed out".
- [ ] While the state is unknown, ratings are saved under the last signed-in user.
- [ ] Only signing out or a confirmed "not linked" response clears that user.

**Blocked by:** None - can start immediately

### Story 12: Correct surah and package content

**As a** person memorizing, **I want** every surah and package to be complete, **so that** I do not miss ayahs without knowing.

**What to build**

Surah 95 is listed with 5 ayahs instead of 8, so 95:6-8 never appear. The Daily Salah Surahs package contains only the first ayah of each of its three surahs.

**Acceptance criteria**

- [ ] 95:6-8 appear in the surah track and in Juz 30.
- [ ] The whole app uses one ayah-count table, and a test checks 114 surahs and 6,236 ayahs.
- [ ] Daily Salah Surahs includes all of surahs 112, 113 and 114, in both the built-in and database versions.
- [ ] Existing progress is kept.

**Blocked by:** None - can start immediately

---

## P2: hardening and product value

### Story 13: Harden the server

**As the** app owner, **I want** basic server protections, **so that** abuse and internal details are contained.

**Acceptance criteria**

- [ ] Responses block framing and content-type sniffing, and set a referrer policy.
- [ ] Database error details are logged on the server and never returned to the browser.
- [ ] The verse endpoint rejects invalid verse keys and unknown query parameters.
- [ ] Rate limits use the verified session or IP address, not an unverified cookie.
- [ ] Simultaneous requests with an expired Quran.com token do not break the account link.

**Blocked by:** Story 1

### Story 14: Accurate streaks

**As a** daily user, **I want** my streak to count every day I practised, **so that** reviewing an ayah again does not erase earlier days.

**What to build**

Streaks use only the latest rating date of each ayah. Record practice days separately.

**Acceptance criteria**

- [ ] Reviewing the same ayahs on three consecutive days gives a three-day streak.
- [ ] Days follow the user's local time.
- [ ] Practice days sync for signed-in users.
- [ ] Existing streaks start from the dates still available.

**Blocked by:** None - can start immediately

### Story 15: Daily plan and backlog recovery

**As a** person returning after a break, **I want** a manageable plan for today, **so that** a large backlog does not put me off.

**Acceptance criteria**

- [ ] Everything due today is available from the start of the day, not from the exact time of the last review.
- [ ] Home shows today's amount and the backlog separately, such as "Today: 20, 85 waiting".
- [ ] Daily limits for reviews and new ayahs are enforced, with sensible defaults the user can change.
- [ ] A session groups ayahs by surah, in mushaf order.
- [ ] The user can choose to continue past the limit.

**Blocked by:** Story 3

### Story 16: Recall from the previous ayah

**As a** person memorizing, **I want** the end of the previous ayah as my cue, **so that** I practise the way I recite.

**Acceptance criteria**

- [ ] The prompt shows the end of the previous ayah, with the surah name and ayah number.
- [ ] Ayah 1 uses the surah name as its cue.
- [ ] If the cue cannot load, practice continues with the current prompt.

**Blocked by:** Story 6

### Story 17: Learn a new ayah before being tested

**As a** person starting a new surah, **I want** to read and hear an ayah first, **so that** I am not tested on something I have not learned.

**Acceptance criteria**

- [ ] An ayah with no progress opens with its text and audio visible.
- [ ] Audio can repeat 3 or 5 times.
- [ ] The user chooses when to hide the text and start the recall test.
- [ ] Someone who already knows the ayah can skip straight to the test.

**Blocked by:** None - can start immediately

### Story 18: Practise without waiting for the network

**As a** user with a weak connection, **I want** my session's ayahs ready in advance, **so that** cards appear immediately and a dropped connection does not stop me.

**Acceptance criteria**

- [ ] Ayah text is stored on the device and reused.
- [ ] Starting a session loads its remaining ayahs in the background.
- [ ] Once loaded, a session can be finished offline in an open tab.
- [ ] Audio remains online-only and says so when offline.

**Human step:** check that Quran Foundation's terms allow storing ayah text on the device.

**Blocked by:** None - can start immediately

### Story 19: Open the app offline

**As a** user without a connection, **I want** to open the app and practise, **so that** "offline-first" is true.

**Acceptance criteria**

- [ ] After one online visit, the app opens offline from a closed browser.
- [ ] Due ayahs with stored text can be reviewed, and the ratings sync later.
- [ ] The app can be installed to the home screen.
- [ ] A new release replaces the old cached version without manual clearing.
- [ ] Personal API responses are never stored in the shared cache.

**Blocked by:** Stories 11 and 18

---

## P3: maintenance

### Story 20: Remove dead code

**As a** maintainer, **I want** unused code gone, **so that** changes are made in the code that actually runs.

**Acceptance criteria**

- [ ] Each candidate is confirmed unused before removal: the old home statistics and practice sections, ayah and surah cards, break components, info modal and chapters endpoint.
- [ ] Types still in use are moved first.
- [ ] The TypeScript build cache is no longer tracked in git.
- [ ] Type check, lint and build pass with no visible change.

**Blocked by:** None - can start immediately

---

## Not planned

- AI recitation grading: costly, and mistakes on Quran text would damage trust.
- Leaderboards, social features and badges: poor incentives while ratings and streaks are unreliable.
- Splitting the practice screen only because it is large.
