# API verification

## Local HTTPS API startup

The API starts on `127.0.0.1:3001` using HTTPS and mounts browser session
routes before the standard JSON and URL-encoded parsers. The browser origin is
`https://localhost:3001`. This replaces the previous HTTP listener: startup
fails when required configuration is missing or invalid. Clinical routes are
protected by the access boundary described below.

### Local practice interface

Build the trusted frontend assets with `npm --workspace @nina/frontend run build:static` before starting the API. Open `https://localhost:3001/practice` in the same computer's browser after trusting the local certificate. The API serves only an explicit list of exported pages (`/practice`, `/app/patients`, `/app/agenda` and `/app/pharmacy`, those under `/app` taking query parameters such as `/app/patients?id=...`) and Next static assets; any other path, including a trailing slash, another letter case or a `.html` suffix, is not a page. The application pages live under `/app` so that they never shadow an API route of the same name, such as `GET /patients`. The health endpoint and protected API routes retain their existing behavior. If the frontend has not been built, or a listed page is missing from the build, that page responds with service unavailable and the API remains available. A page that is a symlink, or reached through one, outside the export is not served. The `/app/*` pages share one shell: it asks `GET /auth/me` who is signed in, shows a login screen (`POST /auth/login`) until an account is (if a login may have succeeded but the account could not be confirmed, it offers to check the session instead of asking for the password again), and then the navigation for the account's role and a logout button. The pages themselves are placeholders for now. The regular frontend `build` and `start` commands retain their existing non-export behavior. This does not provide a Windows installer.

Supply these values privately in the operator's environment before starting
the API; do not commit secret material or share its files:

- `DATABASE_URL`: the existing database connection setting.
- `NINA_TLS_CERT_FILE` and `NINA_TLS_KEY_FILE`: paths to the local TLS
  certificate and its matching private key. The certificate must be valid for
  `localhost` in its subject alternative names and trusted by the browser.
- `NINA_SIGNING_KEY_FILE`: path to a separate persistent RSA private signing
  key of at least 2048 bits. Do not reuse the TLS key. Its public key is derived
  at startup; do not rotate this key on every restart.
- `NINA_AUTH_ISSUER` and `NINA_AUTH_AUDIENCE`: nonempty access-token labels.
- `NINA_AUTH_ACCESS_SECONDS` and `NINA_AUTH_REFRESH_SECONDS`: positive integer
  cookie lifetimes; access lifetime is also the token lifetime. Existing cookie
  validation limits these values to 900 and 34560000 seconds respectively.
- `NINA_AUTH_JSON_MAX_BYTES` and `NINA_AUTH_JSON_TIMEOUT_MS`: positive integer
  request-body limit and read timeout.
- `NINA_AUTH_ATTEMPT_WINDOW_MS`, `NINA_AUTH_ATTEMPTS_PER_USER`,
  `NINA_AUTH_ATTEMPTS_GLOBAL`, and `NINA_AUTH_TRACKED_USERS`: positive integer
  login admission policy values for the single local process.

No private key, password or database URL is supplied by the repository. Values
must be set using the local operating system's environment mechanism, including
on Windows. NINA does not generate keys or install browser trust. A local
administrator must provision and protect the files and certificate trust.
The HTTPS tests require `openssl` to generate temporary test material.

The local practice interface does not provide account provisioning. Tests use
an ephemeral certificate and stub the database lifecycle; they do not prove a
trusted Windows browser setup or real-database login.

The component descriptions below include historical notes from before startup
integration. Statements there about routes being unregistered or inactive
describe those earlier isolated components and are superseded by the local
HTTPS startup described above. Mentions of the former clinical block are
superseded by "Clinical API access boundary".

### Practice browser verification

To run the isolated browser test, first build the API and static frontend, then
run `npm --workspace @nina/frontend run test:browser`. The test requires
Chromium, OpenSSL and NSS `certutil`; it uses a temporary browser profile,
temporary certificate, synthetic data and a mock API on localhost. It checks
the browser flow, not a real database or production authentication backend.

## Simulated immunization request identity

`POST /simulation/immunizations/register` accepts an optional
`x-nina-idempotency-key` UUID. The practice interface generates a fresh key for
each intentional submission and reuses it if the same request is replayed.
For the same authenticated account and key, an identical payload is recorded
once, including its audit event; a changed payload is rejected with HTTP 409.
Different keys represent separate submissions, even when their data match.
Requests without this optional header retain their previous behavior and are
not protected against duplicate replays. An uncertain response must not be
assumed to have failed: consult the simulated records before trying again.

## Browser-auth route mounting

`mountBrowserSessionRoutes(app, prisma, config)` constructs one shared browser
session handler graph and registers exact POST routes `/auth/login`,
`/auth/refresh`, and `/auth/logout` on the supplied Express application. The
caller must mount it before any body parser; the helper does not check ordering.
Handler construction validates the supplied configuration before registration.
Registration errors may leave a partial route set, so a caller must abandon the
application if mounting fails. The helper does not create a listener, configure
HTTPS, restrict network binding, or change clinical authorization. The local
startup calls it before installing parsers. This is not Windows deployment or
browser-security proof.

## Browser-auth service composition

`createBrowserSessionHandlers(prisma, config)` explicitly assembles the existing
credential, session, creation, rotation, refresh-revocation and RS256 access
services, returning the existing `login`, `refresh` and `logout` request handlers.
All handlers share one access service and one online session service. The caller
must supply an already-owned `PrismaService`, canonical HTTPS origin, JSON byte
and read-deadline limits, cookie ages, and matching RS256 key/issuer/audience/
lifetime configuration. Existing primitives reject missing or invalid settings;
there are no default credentials, keys, environment lookups or database URLs.

Construction does not create/connect/disconnect Prisma, run database operations,
log, listen or register anything. Local startup invokes it through the mounting
helper, with the Nest-owned Prisma lifecycle. Browser UI, account provisioning, and additional clinical authorization remain separate work.
Null backend session expiry and
current-session-only voluntary logout are unchanged; no retry or recovery is
added.

The focused suite captures handler-factory arguments to prove real service
instances, shared wiring, credential delegation and use of the supplied client.
Mocked transaction settlements do **not** execute database callbacks. A separate
construction test uses real handlers and rejects client access, lifecycle,
network or logging effects. Ephemeral in-memory RSA keys exercise existing access
issuance/verification; this is not database, browser-storage, TLS or deployment
proof. Existing isolated HTTP and PostgreSQL suites retain their own scope.

```sh
npm run test --workspace=@nina/api -- --runInBand --runTestsByPath src/modules/auth/browser-session-composition.spec.ts
```

## Isolated shared browser-session lifecycle regression

`browser-session-lifecycle.http.spec.ts` mounts only the existing unregistered
login, refresh and logout handlers on synthetic paths in one tiny Nest app, with
default body parsing and logging disabled. It uses runtime-generated RSA keys
and synthetic credentials, the real `AccessCredentialService`, and shared typed,
stateful service doubles; it never imports AppModule or activates production routes.

The regression follows login cookies through rotation, consumed-refresh replay
denial and current-session revocation, while checking another session remains
independent. Missing or expired access does not require a new password when the
current refresh authenticates logout. Deletion cookies are emitted only after
affirmative revocation; denial never falls back, retries, renews or clears them.
Every synthetic route retains Origin/CSRF admission, no-store and empty-success
contracts. The client explicitly forwards cookie fields: it is **not a browser**.

```sh
npm run test --workspace=@nina/api -- --runInBand --runTestsByPath src/modules/auth/browser-session-lifecycle.http.spec.ts
```

This coverage-only regression checks existing behavior, so no artificial RED
implementation is introduced. Stateful doubles do not establish database
atomicity, rollback or concurrency. Owned loopback HTTP does not establish actual
browser cookie storage/eviction, trusted Windows deployment, or clinical
permission proof. The clinical block remains unchanged.

## Clinical API access boundary

**History.** On 2026-10-22 the user accepted a temporary fail-closed block: every
clinical handler returned HTTP 401. Its removal conditions were that
authentication, resource authorization, and negative HTTP tests be proven, the
global guard be kept, and no logged-in role get unrestricted clinical access.

**Current boundary.** This describes repository behavior, not proof of
deployment to a running server. The global `AccessBoundaryGuard` remains and
evaluates, in order:

1. `GET` routes marked `@Public()` are open. Only the health `GET /` is public;
   automatic `HEAD` handling stays protected.
2. A valid browser access session is required: the `__Host-nina-access` cookie,
   verified online by `AccessCredentialService.verifySession`. A missing,
   malformed, forged, revoked, or expired session gets **401**. Bearer headers
   and identity set by earlier middleware are ignored.
3. The route must name the account's role with `@Roles(...)`. A route without
   roles is denied with **403** (fail-closed).
4. `POST`, `PUT`, `PATCH`, and `DELETE` must pass the same-origin browser
   admission (`BrowserRequestPolicy.allowsStateChange`): the canonical `Origin`,
   `X-NINA-CSRF-Protection: 1`, `Sec-Fetch-Site` absent or `same-origin`, and a
   JSON content type (a `DELETE` may omit it). Otherwise **403**.

**Current account.** `GET /auth/me` is open to every clinical role and answers
`{ "data": { "id", "username", "role" } }` for the verified session, with
`Cache-Control: no-store`. The session id and the account's auth version are
never sent. Without a valid session it answers 401, like every protected route,
so the browser can tell whether it is signed in and which role it has.

Handlers read the verified session with `@CurrentAccount()`. Local startup binds
the guard through `AppModule.withAccessBoundary(...)`; importing `AppModule`
without it denies every non-public route. The guard has no automatic expiry and
no environment bypass.

**Standing rule.** Do not remove the global guard, and do not grant every
logged-in role unrestricted access to real clinical data.

**Resource policy (decision D1, 2026-12-11).** Every role (`ADMIN`, `INSTRUCTOR`,
`STUDENT`) creates, reads, and edits **only simulated patients**. Patient
creation always stores `isSimulated = true`, and a body that sends
`isSimulated` is rejected with 400. Real patients answer 404 everywhere: patient
reads and edits, encounter creation from their appointments, appointment
reservations, and odontogram reads, writes, and history. The one path out of
that state is `POST /simulation/patients/classify` (administrator only,
decision D6, 2026-12-12): it irreversibly marks a real patient as simulated,
after which every role can read and edit the full patient row. Instructors and
students receive 401, and each classification is recorded in the audit history
with the acting administrator. A real patient that is linked to a family
cannot be classified on its own (decision D8): the request answers 409 with the
generic `Request could not be completed` body, nothing changes, and no audit
event is written, because the patient and its family must keep the same kind.
There is no API operation that unlinks a real patient yet (`PATCH
/patients/:id` only sees simulated patients), so such a patient has to be
unlinked in the database before it can be classified.

**Families (decision D8, 2026-12-12).** `Family` carries the same `isSimulated`
marker. Existing families stay unclassified (`false`), the service stores every
new family as simulated, and real families behave as absent. A patient links
only to a family of the same kind: the database enforces it with a composite
foreign key `("familyId", "isSimulated")`, and `POST /patients` or
`PATCH /patients/:id` with a `familyId` that is missing or not simulated answers
400 `INVALID_FAMILY_REFERENCE`, with the same message for both cases. An explicit
`familyId: null` is not a link and is stored as before (it unlinks the patient on
update). The key is `ON DELETE RESTRICT ON UPDATE RESTRICT`, where the previous
single-column key was `SET NULL` on delete and `CASCADE` on update, so a family
with members can no longer be deleted or re-keyed. `Family.code` stays unique
across real and simulated families.

The migration fails if a simulated patient is already linked to an unclassified
family. To recover, unlink that patient or set its `isSimulated` to `false`
(families cannot be classified before the migration adds the column), run
`prisma migrate resolve --rolled-back 20261212120000_family_simulated`, and
deploy again.

**Patient detail.** `GET /patients/:id` returns the simulated patient and its
family as `family: { "id", "code", "address", "socialRiskLevel" }`, or
`family: null` when it has none. Every `/families` route is denied to all roles
(D8), so this is the only way a client reads a family, and it never sends more
of it than those four fields. `PATCH /patients/:id` still answers the patient
row alone, without `family`. A real or missing patient answers 404
`PATIENT_NOT_FOUND`.

**Repeated RUT.** `Patient.rut` is unique across real and simulated patients.
`POST /patients`, and `PATCH /patients/:id` when it changes the RUT, answer 409
`PATIENT_RUT_TAKEN` ("A patient with that RUT already exists") when another
patient already holds it. Before this change both answered a generic 500. The
answer does not say whether the holder is real or simulated, but it does tell a
caller that the RUT is taken, so it can be used to ask whether a RUT is in the
system: an error against a success could already tell, and the 409 only makes it
explicit. Scoping the unique index by `isSimulated` would remove that (a
migration, so a decision of its own). Only a violation of the `rut` index is
translated; any other database failure still answers 500.

**Birth date.** `dateOfBirth` on `POST /patients` and `PATCH /patients/:id` must
be an ISO 8601 date that exists in the calendar (`1990-05-17`, or a full
timestamp). A day that does not exist, such as `2024-02-31` or `2023-02-29`,
answers 400 `VALIDATION_FAILED`. Before this change those were accepted and
stored as the following valid day (`2024-02-31` became 1 March), because `Date`
rolls the overflow instead of refusing it. Appointment times already validated
this way.

**Patient list.** `GET /patients?search=&page=` returns one page of simulated
patients as `{ "data": [...], "meta": { "total", "page", "pageSize" } }`. The
page size is fixed at 20, `page` starts at 1 and is capped at 100000, and it
must be written as plain digits (`1e2`, `0x10`, `+5` and a space-padded page answer
400 instead of being read as 100, 16 and 5). The page and `meta.total` are read
in one repeatable-read transaction, so a concurrent write cannot make them
disagree. The
order is last name, first name, then `id`, so pages do not shift. `search` is
split on whitespace and every term must appear, ignoring case and accents, in
the RUT, the first name, or the last name, with `%`, `_`, and `\` taken
literally: `munoz`, `muñoz` and `MUÑOZ` all find both `Muñoz` and `Munoz`. The
RUT is matched as stored, so `12345678` does not find `12.345.678-9`. An invalid
`page`, a `search` over 100 characters, or any other query parameter answers 400
`VALIDATION_FAILED`. Before this change the route returned every simulated
patient in `data`, with no `meta`.

_Accent-insensitive search needs the PostgreSQL `unaccent` extension._ Prisma's
`contains` cannot call it, so a search resolves its page of ids and its total
with a parameterised raw query (the text only travels as a parameter) and then
reads the rows through Prisma, all in the same repeatable-read transaction; a
list without a search never touches the extension. A term is matched as a plain
substring of the folded, lower-cased text and never as a `LIKE` pattern, so `%`,
`_` and `\` are ordinary characters, and so are their full-width forms (which
`unaccent` folds into the ASCII ones: `％` finds a name with a `%`). A term made
only of combining marks folds to nothing and, like a blank search, matches every
patient.

Migration `20261212200000_patient_search_unaccent` runs `CREATE EXTENSION IF NOT
EXISTS unaccent`, then checks that `unaccent()` is callable on the migration
connection's `search_path`: a database that already has the extension in a
schema outside it fails the deploy with `unaccent() is not on the search_path`
instead of failing every search later, so install it in `public` or a schema on
the role's path. The check covers the connection that migrates, and the API must
see the extension too: that holds because both read the same `DATABASE_URL`, the
only connection setting `schema.prisma` has. Migrating with a different URL or
`search_path` than the API is not supported. The extension is _trusted_ from
PostgreSQL 13, so the database owner can create it without a superuser, and
`postgres:15-alpine` ships it; a managed database must allow it. If the migration did not run, a search answers
500 (`function unaccent(text) does not exist`) while the plain list keeps
working. `schema.prisma` does not declare it and `prisma migrate diff` reports
no drift. Searching does a sequential scan with or without it, as a substring
test cannot use a plain index.

_Rolling back._ Deploy the revert of the service first; the extension can stay,
since nothing else uses it and an unused extension is harmless. To remove it,
add a new forward migration with `DROP EXTENSION IF EXISTS unaccent` once the
revert is live. Do not use `prisma migrate resolve --rolled-back` for this:
Prisma only accepts it for a migration in a failed state and answers `P3012`
for one that was applied.

**Encounter history.** `GET /patients/:id/encounters?page=` returns one page of
the encounters of a simulated patient as
`{ "data": [...], "meta": { "total", "page", "pageSize" } }`, newest `date`
first (ties broken by `id`, descending, so pages do not shift). The page size is
fixed at 20, and `page` follows the same rule as the patient list: plain digits,
from 1 to 100000. The page and `meta.total` are read in one repeatable-read
transaction. A page past the last answers an empty `data` with the total. A
patient without encounters answers an empty page; a real or missing patient
answers 404 `PATIENT_NOT_FOUND`, an `id` that is not a UUID or an invalid `page`
answers 400, and any other query parameter answers 400 `VALIDATION_FAILED`.
Before this change the route returned every encounter in `data`, with no `meta`
and no query validation.

**Patient appointments.** `GET /patients/:id/appointments?page=` returns one
page of the appointments of a simulated patient as
`{ "data": [...], "meta": { "total", "page", "pageSize" } }`, newest `startTime`
first (ties broken by `id`, descending, so pages do not shift). It exists so a
client can offer the appointments an encounter may start from
(`POST /encounters` needs an `appointmentId`); the calendar below lists by
professional and cannot do it. The page size is fixed at 20 and `page` follows
the same rule as the encounter history: plain digits, from 1 to 100000, with the
page and `meta.total` read in one repeatable-read transaction. A page past the
last answers an empty `data` with the total. It is open to every clinical role. A
real or missing patient answers 404 `PATIENT_NOT_FOUND`, an `id` that is not a
UUID or an invalid `page` answers 400, and any other query parameter answers 400
`VALIDATION_FAILED`. Each appointment carries `hasEncounter`, true when an
encounter points at it, so a client can stop offering one (the count behind
it is not part of the answer).

**One encounter per appointment.** `POST /encounters` answers 409
`ENCOUNTER_ALREADY_RECORDED` ("That appointment already has an encounter") when
the appointment already has one, and 409 `APPOINTMENT_CANCELLED` ("A cancelled
appointment cannot have an encounter") when it is cancelled. Before this rule
both were accepted. An appointment of a real patient still answers 404
`APPOINTMENT_NOT_FOUND` first, whatever its state. The service checks first, and
a partial unique index on `Encounter.appointmentId`
(`Encounter_appointmentId_linked_key`, which skips encounters without an
appointment) settles two simultaneous requests: one write succeeds and the other
gets the same 409. The index is created by the migration
`20261213200000_encounter_one_per_appointment`, which **fails on a database where
an appointment already has two or more encounters** (older data could, because
both were accepted). A failure deletes and changes nothing; the query that lists
those appointments, and the way to recover (`prisma migrate resolve
--rolled-back`), are in the header of that migration. What to do with the extra
encounters is a data decision, since they are clinical records.

**Immunizations.** `GET /patients/:id/immunizations?page=` and
`POST /patients/:id/immunizations` are open to every clinical role and work only
with simulated patients. They use the same store as
`/simulation/immunizations/*` and `/practice`, so a record registered through
one entry point is listed by the other. `POST` takes
`{ "vaccineCode", "dateAdministered" }` under the same rules as the simulation
route (vaccine code nonblank, at most 120 characters, no control characters;
`dateAdministered` a real date as `YYYY-MM-DD`; any other field answers 400
`VALIDATION_FAILED`). It answers 201 with
`{ "data": { "id", "patientId", "vaccineCode", "dateAdministered", "payloadRNI" } }`.
The record, its simulated RNI payload (`docs/rni-payload.md`) and the audit
event with the verified actor are written in one transaction. `GET` pages like
the encounter history (20 per page, the same `page` rule, one repeatable-read
transaction), newest `dateAdministered` first with ties broken by `id`,
descending. Records registered before the payload existed list `payloadRNI` as
`null`. A real or missing patient answers 404 `PATIENT_NOT_FOUND`, and an `id`
that is not a UUID answers 400. No data is sent to the real RNI. The unused
`Immunization` model is left untouched. `GET /patients/:id/vaccination-schedule`
answers `{ "applies", "premature", "doses": [{ "code", "name", "dose",
"ageMonths", "dueOn", "status", "administeredOn" }] }` in `data`: a practice
subset of the PNI calendar from birth to 36 months, counted from the date of
birth (never the corrected age), with the extra pneumococcal dose of a premature
patient; `applies` is false, with no doses, from 6 years of age. A `status` is
`DONE`, `UPCOMING`, `DUE`, `OVERDUE`, `DEFERRED` or `LAPSED`: `DEFERRED` is the BCG
of a patient who weighed under 2000 g at birth, until they are a year old, and
`LAPSED` is the hepatitis B at birth after its 7 days, no longer given. A registration
counts for a dose when its `vaccineCode`, trimmed and
upper-cased, is a code of the calendar; the registration endpoints still take any
code. Nothing is stored, and a passive patient can be read. See
`docs/vaccination-schedule.md`.

**Supervision calendar.** `GET /patients/:id/supervision-calendar` answers
`{ "applies", "controls": [{ "code", "name", "kind", "periodFrom", "periodTo",
"lateTo", "status", "performedOn", "timing" }] }` in `data`: the 19 health supervision controls and
consultations of the Norma Técnica N° 218 that have a period, with the ideal
period (`periodFrom` to `periodTo`) and the late one (up to `lateTo`, or `null`),
counted from the date of birth. A `status` is `UPCOMING`, `IN_PERIOD` or `LATE`
for a control with no record, `NOT_RECORDED` once its periods are over, and `DONE`
(with `performedOn` and a `timing` of `IDEAL` or `LATE`) when the health control
`supervision-control` has a record of it (`POST /patients/:id/health-controls`).
`applies` is false, with no controls, past 9 years 11 months 29 days. The read
stores nothing, and a passive patient can be read. See
`docs/supervision-calendar.md`.

**Encounter edit.** `PATCH /encounters/:id` edits the four SOAP fields and moves
`status` to any `EncounterStatus` (an explicit `null` status is rejected with 400;
`COMPLETED` needs a diagnosis, see **Encounter diagnoses** below).
A body may carry any of them: what it leaves out stays as it was, and a section is
emptied by sending it as empty text. The frontend sends only what the user
changed, so a section saved from another tab is not written back. There is no
version check: when two tabs change the same section the last save wins. Nothing else is editable: `patientId`, `appointmentId`,
`professionalId`, and `date` are fixed at creation, and a body that sends them
is rejected with 400 `VALIDATION_FAILED`. A `COMPLETED` encounter cannot be
edited at all, `status` included, and answers 409 `ENCOUNTER_COMPLETED`; the
check and the write are one conditional update, so an edit cannot slip in after a
concurrent completion. A missing encounter and one that belongs to a real patient
answer the same 404 `ENCOUNTER_NOT_FOUND`. The plan names no transition table, so
only `COMPLETED` is locked (for example `CANCELLED` can still move back to
`IN_PROGRESS`).

**Health problems.** A patient has a list of CIE-10 health problems, active or
resolved, loaded by the professional (they are not derived from the encounter
diagnoses). `POST /patients/:id/problems` with `{ "code", "startedOn"? }` adds
one (201; the code is in the diagnosis catalog and the day is a real
`YYYY-MM-DD`, not in the future and not before the birth; 409
`PROBLEM_ALREADY_ACTIVE` if the code is already active);
`POST /patients/:id/problems/:problemId/resolve` with `{ "resolvedOn"? }`
resolves it (200; 409 `PROBLEM_ALREADY_RESOLVED`, 404 `PROBLEM_NOT_FOUND`);
`GET /patients/:id/problems?page=` lists the active ones first and then the
resolved history, 50 to a page, each as
`{ "id", "code", "name", "status", "startedOn", "resolvedOn" }`. A passive
patient answers 409 `PATIENT_PASSIVE` on both writes and can still be read; a
missing or real patient answers 404. `GET /patients/:id/risk` answers
`{ "level": "G0" | "G1" | "G2" | "G3", "conditions": [{ "code", "name" }] }` in
`data`, computed at read time from the active problems (one level per active
chronic condition, G3 from three; a practice rule, not the MINSAL
stratification). `GET /patients/:id/ges` answers
`{ "guarantees": [{ "code", "name", "gesProblem" }] }` in `data`: the GES
problems that the active problems of the patient match for its age today (a
practice subset of five codes, not the official list; asthma and COPD are not
mapped). See `docs/health-problems.md`.

**Encounter diagnoses.** Every encounter the API answers (`POST /encounters`,
`PATCH /encounters/:id` and each item of the history) carries
`diagnoses: [{ "code", "name", "isPrincipal" }]`, the principal first and then by
code; an encounter without diagnoses answers `[]`. `POST /encounters` and
`PATCH /encounters/:id` accept an optional `diagnoses` list of
`{ "code", "isPrincipal" }` that **replaces** the whole list: `[]` clears it, and
leaving it out keeps it (`null` is a 400). A non-empty list has exactly one
principal, no repeated code, at most 10 entries, and every code in the catalog
that `GET /diagnoses?search=` searches; any other list answers 400
`VALIDATION_FAILED` naming the field (`diagnoses.1.code`), before anything is
read or written. The diagnoses follow the encounter's rules: a completed
encounter answers 409 `ENCOUNTER_COMPLETED` and a passive patient 409
`PATIENT_PASSIVE`, with the list unchanged. Replacing is one transaction under the
patient row lock and a lock on the encounter row, so two replacements of the same
encounter run one after the other. **Completing needs a diagnosis:** a write
that leaves an encounter `COMPLETED` (`POST /encounters` or `PATCH /encounters/:id`
with `status: "COMPLETED"`) must leave it with at least one diagnosis, the list
it sends or, when it sends none, the ones the encounter already has; otherwise it
answers 400 `VALIDATION_FAILED` on `diagnoses` and writes nothing. Completed
encounters that have none (recorded before the rule) are left as they are. The
catalog, the database guarantees and the rollback are in
`docs/encounter-diagnosis.md`.

**Appointment calendar.** `GET /appointments?professionalId=&from=&to=` returns the
appointments of one professional as `{ "data": [...] }`, earliest `startTime`
first (ties on `id`). All three parameters are required: `professionalId` is an
account id (see **Professionals** below), and `from` and `to`
are ISO 8601 instants with an explicit zone, the same format as a reservation.
An appointment is returned when it overlaps the window (`startTime < to` and
`endTime > from`), so one that straddles a boundary shows up. The range may be at
most 31 × 24 hours; a `to` that is not after `from`, or a longer range, answers
400 `INVALID_APPOINTMENT_RANGE`. The route is not paginated, so a window that
holds more than 1000 appointments answers the same 400
`INVALID_APPOINTMENT_RANGE` ("The range holds more than 1000 appointments;
shorten it") instead of cutting the list; the count includes cancelled
appointments and those of real patients that the list later leaves out. It
lists cancelled appointments too, so once a
cancelled slot is reserved again the list holds two rows with the same slot, one
`CANCELLED` and one live: a client that keys the calendar by slot must skip the
cancelled one. Appointments of real
patients are left out, because `Appointment.patientId` has no relation and the
list would otherwise expose their patient ids. Any other query parameter answers
400 `VALIDATION_FAILED`.

**Professionals.** A professional is an account (decision D2):
`Appointment`, `Encounter` and `WaitlistEntry` keep its `User.id` in
`professionalId`, with a foreign key. Any active account is one, whatever its
role. `POST /appointments` and `POST /waitlist` answer 404
`PROFESSIONAL_NOT_FOUND` for a missing or inactive account; a `professionalId`
that is not shaped like a UUID (any version) answers 400 `VALIDATION_FAILED`, on
reads too. What an account booked before being deactivated stays, but
`POST /encounters` answers 404 `PROFESSIONAL_NOT_FOUND` for its appointments. The migration
`20261227120000_professional_account` stops when a row names no account and
changes nothing: point those rows to an account (a data decision), run
`prisma migrate resolve --rolled-back 20261227120000_professional_account` and
deploy again.

**Appointment cancellation.** `PATCH /appointments/:id/cancel` sets the status to
`CANCELLED` and returns the appointment. It takes no body, yet like every
state-changing route it needs the browser admission headers and a JSON
`Content-Type`, or it answers 403. It is idempotent: a cancelled appointment is
returned unchanged. A missing appointment and one that
belongs to a real patient answer the same 404 `APPOINTMENT_NOT_FOUND`. An
appointment with an encounter cannot be cancelled: 409
`ENCOUNTER_ALREADY_RECORDED`. Cancelling and recording an encounter lock the
appointment's row, so neither can miss the other. The row
stays (it is the source of the future `AppointmentCancelled` rule) but it no
longer holds its slot (decision D9, 2026-12-12): the exact
`(professionalId, startTime, endTime)` is unique only among appointments that
are not `CANCELLED`, through a partial unique index created by the migration
`20261212180000_appointment_slot_release`. A new reservation for a cancelled slot
succeeds, while a second one for a live slot still answers 409
`APPOINTMENT_SLOT_TAKEN`, concurrent requests included (while the Redis lock
is held, a concurrent loser may answer `APPOINTMENT_SLOT_BEING_RESERVED`
instead). A reservation that sends `status: "CANCELLED"` is still accepted and
answers 201 even when a live appointment holds the slot, because a cancelled row
never holds one (before D9 it answered 409); the status stays an accepted input
and is not restricted. No new reservation is
accepted on a day the [institutional calendar](../../docs/institutional-calendar.md)
blocks as `GENERAL` or `AGENDA` (409 `APPOINTMENT_DAY_BLOCKED`). `schema.prisma` cannot
express that index, so the `Appointment` model declares no `@@unique`; declaring
it again would make Prisma recreate the full index.
`appointment-slot-index.spec.ts` guards this, and `appointments.live.spec.ts`
proves it against a real database. Rolling the migration back fails as soon as
any two appointments share an exact slot, cancelled ones included: resolve every
duplicate group first (moving or deleting rows is a data decision). Then roll
back with a new forward migration that carries the swap (the two statements in
the comment of the migration file, without its `BEGIN` and `COMMIT`) and put
`@@unique([professionalId, startTime, endTime])` back in `schema.prisma`: with
both, `prisma migrate diff` reports no drift, and without the migration it
does. Do not use `prisma migrate resolve --rolled-back` for this: Prisma only
accepts it for a migration in a failed state and answers `P3012` for an applied
one, as this one is.

Still denied for every role: `DELETE /patients/:id` (decision D7, 2026-12-12: no
delete, a logical deactivation is reconsidered only if needed) and all
`/families` routes (opening them is a separate access decision).

`access-boundary.http.spec.ts` proves the unbound module stays fail-closed;
`access-boundary.authenticated.http.spec.ts` covers roles, admission, and
negative cases with a session double; `local-bootstrap.http.spec.ts` proves the
real HTTPS startup with an RS256 access token.
`access-boundary.verified-token.http.spec.ts` drives the real access-token
verifier through the guard, and the isolated PostgreSQL 15 suite
(`npm run test:odontogram:postgres`) proves the simulated-only rule end to end
over HTTP. Appointment and odontogram controller HTTP suites and the opt-in
appointment live persistence suite override the concrete guard to test their own
behavior; they are **not authorization proof**. Real appointment integration
still requires separate authorization and explicit opt-in: supply its database
URL privately through `NINA_APPOINTMENTS_TEST_DATABASE_URL`; no credential or
default database URL is embedded. Only a PostgreSQL URL targeting `127.0.0.1` is
accepted, and skipped collection creates no database/Redis client. The opt-in
database specs `appointment-slot-index.db.spec.ts`,
`appointment-calendar.db.spec.ts`, `encounter-update.db.spec.ts`,
`encounter-history.db.spec.ts`, `patient-search.db.spec.ts` and
`simulated-immunization-rni.db.spec.ts` read the same two
variables (`NINA_APPOINTMENTS_LIVE_TESTS=1` and the URL) and need a database
that already ran `prisma migrate deploy`. `encounter-update.db.spec.ts` proves
the guarded encounter edit (409 for a completed encounter, the same 404 for a
real patient's, and no edit after a concurrent completion), and
`encounter-history.db.spec.ts` proves that the history pages cover every
encounter exactly once in a stable order, `appointment-calendar.db.spec.ts`
proves the 1000-appointment boundary on real rows, and `patient-search.db.spec.ts`
proves the accent-insensitive search (and that it never loses a match the plain
search finds) against the migrated extension, and
`simulated-immunization-rni.db.spec.ts` proves that the simulated RNI payload is
stored with its record and audit event in one transaction (nothing is written
when the audit fails) and matches the schema in `docs/rni-payload.md`. Because
audit events are append-only, it leaves its fixtures in the database, each run
under its own ids. This removes
a prior source literal, not credentials from Git history.

## API response contract

Every route served by Nest answers with one of two bodies (decision D3). The
global `ResponseEnvelopeInterceptor` and `HttpExceptionFilter` produce them, so
a handler returns its plain result and throws ordinary Nest exceptions.

- **Success:** `{ "data": <result> }`. A handler that returns nothing answers
  `{ "data": null }`. A handler that returns `paginated(items, { total, page,
pageSize })` answers `{ "data": [...], "meta": { "total", "page",
"pageSize" } }`; a plain array carries no `meta` until an endpoint paginates.
- **Error:** `{ "error": { "statusCode", "code", "message" } }`. This covers
  the guard's 401 and 403, `ValidationPipe` failures, unknown routes, and domain
  errors. Status codes, headers, and the data inside `data` are unchanged.

`code` is stable, so clients may branch on it. A domain error declares its own
code through `apiError(ApiErrorCode.X, message)` from `src/common/api-error.ts`:

| Code                              | Status | Raised when                                                 |
| --------------------------------- | ------ | ----------------------------------------------------------- |
| `PATIENT_NOT_FOUND`               | 404    | The patient does not exist or is not simulated              |
| `FAMILY_NOT_FOUND`                | 404    | The family does not exist or is not simulated               |
| `INVALID_FAMILY_REFERENCE`        | 400    | A patient's `familyId` is missing or not simulated          |
| `PATIENT_RUT_TAKEN`               | 409    | Another patient, real or simulated, already holds the RUT   |
| `APPOINTMENT_NOT_FOUND`           | 404    | The appointment does not exist or belongs to a real patient |
| `ENCOUNTER_NOT_FOUND`             | 404    | The encounter does not exist or belongs to a real patient   |
| `ENCOUNTER_COMPLETED`             | 409    | The encounter is `COMPLETED`, so it can no longer be edited |
| `ODONTOGRAM_NOT_FOUND`            | 404    | The patient has no odontogram yet                           |
| `ODONTOGRAM_VERSION_CONFLICT`     | 409    | `PUT` `expectedVersion` is not the current version          |
| `INVALID_TIME_RANGE`              | 400    | `endTime` is not after `startTime`                          |
| `INVALID_APPOINTMENT_RANGE`       | 400    | `to` is not after `from`, or the range exceeds 31 days      |
| `INVALID_TEETH_STATES`            | 400    | `teethStates` is `null`                                     |
| `INVALID_HISTORY_LIMIT`           | 400    | `limit` is outside 1 to 100                                 |
| `INVALID_BEFORE_VERSION`          | 400    | `beforeVersion` is negative or not an integer               |
| `PRESCRIPTION_ITEM_NOT_FOUND`     | 404    | The prescription has no such item                           |
| `PRESCRIPTION_EXTERNAL`           | 409    | Pharmacy does not act on an external prescription           |
| `INSUFFICIENT_STOCK`              | 409    | Not enough unexpired stock to deliver                       |
| `STOCK_RESERVED`                  | 409    | The units are reserved for other prescriptions              |
| `DISPENSING_EXCEEDS_PENDING`      | 409    | More than the item has pending                              |
| `DISPENSING_EVENT_MISMATCH`       | 409    | `eventId` was used for a different delivery                 |
| `DISPENSING_IN_PROGRESS`          | 409    | Another delivery of the prescription is running             |
| `DISPENSING_FAILED`               | 409    | Inconsistent history, or stock changed under the delivery   |
| `DISPENSING_SERVICE_UNAVAILABLE`  | 503    | The dispensing lock service is unavailable                  |
| `ARTICLE_NOT_FOUND`               | 404    | No article has that id                                      |
| `ARTICLE_CODE_TAKEN`              | 409    | Another article already has that code                       |
| `RECEPTION_NOT_FOUND`             | 404    | No reception has that id                                    |
| `RECEPTION_EVENT_MISMATCH`        | 409    | `eventId` was used for a different reception                |
| `RECEPTION_STOCK_LIMIT`           | 409    | The reception would take a batch past 1,000,000,000 units   |
| `WAREHOUSE_BUSY`                  | 409    | The warehouse kept receiving stock while it was changed     |
| `WAREHOUSE_NOT_FOUND`             | 404    | No warehouse has that id                                    |
| `WAREHOUSE_CODE_TAKEN`            | 409    | Another warehouse already has that code                     |
| `WAREHOUSE_STOCK_RESERVED`        | 409    | Issued prescriptions hold stock of the warehouse reserved   |
| `APPOINTMENT_SLOT_BEING_RESERVED` | 409    | Another request holds the lock for the exact slot           |
| `APPOINTMENT_SLOT_TAKEN`          | 409    | A non-cancelled appointment already holds the exact slot    |
| `APPOINTMENT_DAY_BLOCKED`         | 409    | The institutional calendar closes the agenda on that day    |
| `PROFESSIONAL_NOT_FOUND`          | 404    | The professional's account is missing or inactive           |
| `APPOINTMENT_RESERVATION_FAILED`  | 500    | The reservation failed for an unconfirmed reason            |
| `RESERVATION_SERVICE_UNAVAILABLE` | 503    | The slot lock service is unavailable                        |

Some of these codes cannot be reached over HTTP today and exist as defense in
depth: every `/families` route and `DELETE /patients/:id` are denied to all
roles, and DTO validation answers first, with `VALIDATION_FAILED`, for a `null`
`teethStates`, a bad `limit`, or a bad `beforeVersion`.

`PUT /patients/:patientId/odontogram` takes `{ teethStates, expectedVersion? }`.
With `expectedVersion` (an integer from 0; 0 means nothing is saved yet) the
write happens only if that is still the current version, and otherwise answers
409 `ODONTOGRAM_VERSION_CONFLICT` with nothing written. The comparison runs
under the patient row lock, so of several writers that read the same version
exactly one wins. Without `expectedVersion` the write replaces whatever is
current, as before. An explicit `null` or a non-integer `expectedVersion` is a
400 `VALIDATION_FAILED`.

Every other error gets a code derived from its status (`UNAUTHORIZED`,
`FORBIDDEN`, `NOT_FOUND`, `CONFLICT`, `BAD_REQUEST`, and so on). A malformed
path parameter (`ParseUUIDPipe`) answers 400 `BAD_REQUEST`. An explicit code is
accepted only when it is 1 to 64 characters of `A-Z`, `0-9`, and `_`, starting
with a letter.
`ValidationPipe` failures use `VALIDATION_FAILED` with every violation joined by
`; ` in `message`, plus `details`, one entry per violation, so a form can mark
the field. Nested fields use dotted paths (`tooth.state`). No other error has
`details`:

```json
{
  "error": {
    "statusCode": 400,
    "code": "VALIDATION_FAILED",
    "message": "rut must be a string; property isSimulated should not exist",
    "details": [
      { "field": "rut", "message": "rut must be a string" },
      {
        "field": "isSimulated",
        "message": "property isSimulated should not exist"
      }
    ]
  }
}
```

A NUL character (`\u0000`) in any string of a body, a query or a path
parameter, object keys included, answers the same 400 `VALIDATION_FAILED`, with
`<field> must not contain a NUL character` in `message` and one `details` entry
per field: PostgreSQL text cannot hold it, so it used to reach the database and
answer 500. The check runs before the `ValidationPipe`, and only the Nest routes
use it, not `/auth/*` or `/simulation/*`.

An oversized body answers 413 `PAYLOAD_TOO_LARGE`; malformed
JSON answers 400 `BAD_REQUEST` with the parser's own description of the body.
An unexpected failure answers 500 `INTERNAL_SERVER_ERROR` with the fixed message
`Internal server error`; the cause is logged on the server and never returned.

**Exception (decision D5).** Nest does not serve the Express routes mounted
before it, `/auth/*` and `/simulation/*`, nor the static frontend (`/practice`,
`/app/*` pages, `/_next/static/*`). They keep their own formats because the `/practice` app
already consumes them: errors are `{ "message": ... }`, the two `/simulation/*`
list operations answer `{ "kind": "simulation", ... }`, successful `/auth/*`,
`classify`, and `register` calls answer an empty 204, and static files answer
as plain files. `local-bootstrap.http.spec.ts` pins the error bodies.

## Browser authentication POST admission (not registered or exposed)

`BrowserRequestPolicy` defines admission for same-origin browser auth
POSTs, including login. Its `allowsStateChange` method applies the same checks to
state-changing clinical requests for the access boundary above; that method
accepts `POST`, `PUT`, `PATCH`, and `DELETE`, and lets a `DELETE` omit the JSON
content type (body parsers ignore a body that does not declare JSON); any
declared type must be JSON. The policy itself mounts no route. Local startup uses one canonical **HTTPS** browser origin and no HTTP
exemption. The operator supplies certificate files and browser trust separately;
the origin is not derived from request headers.

The constructor requires that explicit primitive HTTPS origin with exact
`URL.origin` spelling: no paths, credentials, wildcard, whitespace or defaults.
`allowsAuthenticationPost` denies malformed inputs and requires exact `POST`
with Node's alternating string `rawHeaders`, never a normalized-header fallback:

- One `Origin` byte-matching configuration; no Host/forwarded/Referer trust.
- One `X-NINA-CSRF-Protection: 1`, a public **nonsecret marker**, not a CSRF token,
  credential or identity proof.
- One `application/json` Content-Type, optionally only `charset=utf-8`. Media type
  and charset are case-insensitive; space/tab may surround the semicolon/equals,
  but no outer whitespace, quoted charset, extra parameters or simple types.
- Optional `Sec-Fetch-Site`, if present exactly `same-origin`; it never substitutes
  for the required Origin, marker or JSON media type.

Security header names are case-insensitive and any duplicate is denied, even
identical values. No CORS allowance is introduced. Later activation must apply
this policy to every authentication POST and verify ingress: proxies can strip
or combine duplicates before Node. Tests prove only the delivered Node header
representation, not unchanged wire bytes or browser/TLS operation.

Nonbrowser clients can forge these headers; admission proves neither identity
nor TLS and does not cover same-origin XSS or client-side CSRF. The policy does
not parse or validate a JSON body. Cookie retention/deletion, no-store registration,
login attempt limits, route/frontend activation and clinical authorization are
separate pending behaviors. No browser session flow or deployment is activated.

## Browser session cookie fields (not registered or exposed)

`BrowserSessionCookies` serializes two separate Set-Cookie field values, access
first, or returns `null` if either credential is invalid. It never emits an HTTP
response or sets browser cookies. Trusted internal callers must supply freshly
issued credentials: syntax checking proves no signature, identity, freshness,
session ownership or permission. Do not accept request values as issued tokens.

The required constructor configuration copies integer `accessMaxAgeSeconds`
(1–900) and `refreshMaxAgeSeconds` (1–34,560,000). There are no default activation
values, environment/clock reads, or dependencies on keys, hosts or services.
The 400-day application ceiling follows [Chrome's documented lifetime cap](https://developer.chrome.com/blog/cookie-max-age-expires?hl=en),
not a universal browser guarantee or backend session duration.

Fixed names are `__Host-nina-access` and `__Host-nina-refresh`, each with
`Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=<configured seconds>` and no
Domain. There is no insecure/LAN/localhost toggle or caller-selected attribute.
Access values require three nonempty base64url-alphabet segments; no JWT decode
or verification occurs. Refresh values require the existing canonical 32-byte,
43-character base64url format. Injection characters and oversized values deny;
each complete ASCII field is at most 4096 bytes, not the JWT verifier's 8192
input limit. Never truncate tokens or comma-join the two fields. Returning a pair
is not atomic browser storage or a guarantee of browser acceptance/retention.

`clear()` returns matching names, host-only scope, Path and security attributes,
empty values, `Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT`. Future emission
must use the same HTTPS host. This is deletion serialization, **not backend
revocation or working logout**; a future logout route must perform the accepted
server-side revocation independently. No raw refresh JSON/localStorage is added.

Explicit null backend expiry and no time/idle forced-login policy are unchanged.
Browser expiry, clearing, eviction or another browser can still require login;
future successful issuance/rotation may renew finite retention, never guarantee
permanent storage or retry consumed credentials. Response delay can leave an
access cookie after JWT expiry: JWT `exp` and current online session/account
checks remain authoritative. HttpOnly does not stop XSS-triggered requests;
SameSite does not replace Origin/CSRF admission. LAN requires the same-origin
HTTPS contract; actual address, certificate and ingress remain unset until
activation. Clinical blocking, request parsing, no-store registration, login limits and route
activation remain unchanged/deferred. No browser/TLS/deployment proof is claimed.

Protocol references: [MDN cookie attributes](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Set-Cookie),
[matching deletion](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/Cookies),
[RFC6265 limits/eviction](https://httpwg.org/specs/rfc6265.html#section-6.1),
and [OWASP session guidance](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html).

## Browser request session-cookie extraction (not registered or exposed)

`BrowserSessionCookieReader.read(request)` returns a fresh readonly snapshot with
nullable `accessToken` and `refreshToken`, or `null` for malformed or ambiguous
input. Missing Cookie fields and unrelated well-formed cookies yield both values
null. Either credential can appear independently: refresh extraction must remain
possible after the access cookie expires. Callers decide later which credential
their route requires; this reader performs no renewal or authentication.

The input must provide Node's alternating string `rawHeaders` array with valid
header names. Zero or one case-insensitive Cookie field is accepted; duplicate
fields deny even with identical values. There is no normalized-header,
Authorization, body, query, decoding or alternate-name fallback. Proxies can
alter duplicates before Node; later ingress verification remains necessary.

The deliberately narrow application grammar accepts a nonempty ASCII Cookie
value of at most8192 bytes: HTTP-token names, first `=` separating each name and
value, and unquoted RFC6265 cookie-octet values. Pairs are separated by semicolons
with zero or more following ASCII spaces. Leading/trailing whitespace, spaces
around `=`, tabs, quotes, backslashes, commas, controls, Unicode and empty or
malformed pairs deny the whole result. Unrelated empty values, literal `=` and
`%` remain allowed; this is not a generic/full RFC cookie parser.

Only exact case-sensitive `__Host-nina-access` and `__Host-nina-refresh` names
are extracted. Duplicate NINA names or an invalid present credential deny the
entire result, never first/last selection or partial success. Access input is
at most4096 characters with three nonempty base64url-alphabet segments; refresh
input is canonical32-byte/43-character base64url. Values are never trimmed,
decoded, concatenated or truncated. These are input bounds, not browser limits.

Parsing proves neither signature nor current account/session validity, CSRF
admission, identity, TLS or clinical permission. Request cookies do not reveal
their original Secure/HttpOnly/SameSite attributes. The existing access verifier,
online session checks and POST admission remain separate requirements. Null
backend expiry, no time/idle forced-login policy, consumed-refresh denial and the
temporary clinical block remain unchanged. No route, browser login/logout,
cookie emission, LAN/TLS configuration or deployment is activated.

References: [RFC6265 request-cookie syntax and semantics](https://httpwg.org/specs/rfc6265.html#section-4.2),
[Node rawHeaders](https://nodejs.org/api/http.html#messagerawheaders).

## Browser authentication no-store boundary (not registered or exposed)

`browserAuthNoStore` is a dependency-free functional Express middleware. It
replaces `Cache-Control` with exactly `no-store` before continuing once. It reads
no request properties or credentials and changes no status, body, unrelated
headers, cookies or session state. Header-write failures propagate rather than
continuing with an apparently protected response.

Future activation must register this middleware with `app.use(...)` on the
complete authentication boundary **before** `init()`/`listen()` and any body
parser. This must cover successful responses and all relevant failure paths,
including login rejection and malformed or oversized bodies. Nest module-only
middleware or an interceptor would run too late for earlier parser errors.
Later handlers, filters and ingress must not override this policy; the middleware
does not wrap response methods or prevent deliberate later header replacement.

`Cache-Control: no-store` instructs cooperative private and shared HTTP caches
not to store the request or response. `no-cache` or `private` alone are not
equivalent. This is not encryption, session revocation, a privacy guarantee, or
retroactive cache/history erasure. No additional cache headers or client-storage
clearing directives are emitted.

HTTP tests use only a tiny isolated test application, synthetic handlers and an
explicit test-only parser limit. They prove header behavior through success,
guard/handler errors and parser rejection; they do not activate authentication
routes or protect a running NINA deployment. Main bootstrap, the temporary
clinical block, null backend expiry, refresh policy and all remaining body,
attempt-limit, origin/TLS/ingress and authorization prerequisites stay unchanged.

References: [RFC9111 no-store](https://httpwg.org/specs/rfc9111.html#section-5.2.2.5),
[Nest functional/global middleware](https://docs.nestjs.com/middleware).

## Browser login-input extraction (not registered or exposed)

`BrowserLoginInputReader.read(body)` accepts an already-parsed plain record with
exactly two own enumerable data fields, `username` and `password`, both strings.
It returns a fresh frozen readonly snapshot or `null`, never partial extraction.
Null-prototype records are allowed; arrays, class/custom-prototype instances,
inherited, extra or symbol fields, accessors and malformed shapes are denied.
Credential getters are never invoked; throwing reflective operations fail closed.
Inputs are not mutated, coerced, trimmed, canonicalized or Unicode-normalized.

Username input is at most 128 UTF-16 code units. Password input is at most 1024
UTF-8 bytes, with a cheap 1024-code-unit bound before byte counting. These are
transport ceilings, **not authentication eligibility**: empty, short or otherwise
ineligible strings may pass extraction. Existing username canonicalization and
password verification remain authoritative, including Unicode validity checks.
No identity, password hashing, cookie fallback, session operation or logging is
performed. The snapshot still contains sensitive input; callers must not log it.

This reader cannot detect duplicate raw JSON keys already collapsed by parsing
or enforce pre-parser request-byte limits. Those parser protections and login
attempt controls remain activation prerequisites; this is not complete request
resource protection. No route, middleware, module or frontend is registered.
The temporary clinical block, null backend expiry, strict consumed-refresh denial,
and pending origin/TLS/ingress requirements remain unchanged. No browser login,
HTTP runtime, database or deployment proof is claimed by these pure reader tests.

## Bounded browser HTTP JSON input (not registered or exposed)

`createBrowserAuthJson({ maxBytes, readTimeoutMs })` creates an unregistered
dependency-free Express middleware. Both limits are mandatory copied positive
safe integers: bytes cannot exceed Node's Buffer maximum and the read deadline
cannot exceed 2,147,483,647 milliseconds. There are no production values/defaults
or environment reads. A body-read deadline is **not session expiry**.

The reader requires untouched binary IncomingMessage input: no body marker,
earlier consumption/reader, ended/destroyed stream or text encoding. It accepts
absent Content-Encoding or exactly one case-insensitive identity value only;
compressed, unknown, combined and duplicate encodings are denied, not inflated.
Actual entity bytes are counted before retaining chunks; HTTP transfer/chunk
framing is excluded. Content-Length is only an early rejection hint. The crossing
chunk is not retained and input is never truncated or partially parsed.

Oversize input receives generic 413, unsupported encoding 415, invalid input 400
and an unfinished read 408 where writable. Rejected connections close without
waiting for an attacker-controlled tail. Abort/error/response completion clears
the reader's own buffers/listeners/timer; only successful complete reads continue
once. Disconnected clients may receive no response. No shared server/socket
timeout policy is changed. The accumulator bound excludes socket/runtime buffers,
a delivered chunk, bounded copying/decoding and concurrency; this is not complete
DoS protection or an ingress/header-timeout policy.

Complete bounded bytes must pass `isUtf8` before UTF-8 decoding and JSON.parse.
Empty, BOM-prefixed, malformed and trailing-junk JSON is rejected without repair.
Before publishing the parsed body or continuing, an iterative lexical scan of the
original text rejects repeated decoded keys within each object with generic 400.
Native JSON.parse remains the syntax authority and decodes each complete key
token; escaped equivalents collide, including nested objects inside arrays.
Object-local sets avoid prototype-name hazards and allow keys repeated across
different objects. String escapes and punctuation inside values do not create
keys. Comparison does not normalize Unicode, case or surrogate code units.

The scanner does not recursively parse a JSON grammar or reparse subtrees. Its
traversal and auxiliary storage are bounded by source size; parsing, decoded
strings, sets and concurrency still consume resources. The read deadline bounds
asynchronous body reading, not synchronous parsing/scanning or total CPU time.
All other valid JSON values are preserved: parsing is not authentication or the
login reader's exact-field/string validation. Attempt controls and the other
activation requirements below remain pending.

Future activation requires early no-store → request admission → this reader →
handler, before/bypassing default parsers. Module-only placement after a global
parser is insufficient. No main/AppModule, route or frontend registration occurs.
Isolated HTTP tests prove owned synthetic loopback behavior, including rejection
before client end; not real NINA/browser/TLS/proxy/deployment protection. Node or
proxy framing errors before middleware cannot promise its no-store header. The
clinical block, null backend expiry, strict consumed-refresh denial and pending
canonical origin/TLS/LAN ingress/authorization requirements remain unchanged.

## Isolated browser login composition (not registered or exposed)

`createBrowserLoginHandler(services, config)` composes the existing protections;
it registers no route and leaves the clinical block unchanged. Supply typed
creation/access/revocation ports and explicit canonical HTTPS origin, JSON byte
and read-deadline limits, access/refresh cookie ages, and the mandatory login
attempt policy described below. Existing constructors
validate and copy configuration; there are no environment reads or defaults.

The boundary runs no-store → exact POST/Origin/public-CSRF-marker admission →
bounded duplicate-safe JSON → exact login-input extraction → synchronous
count-all attempt reservation → `create(username, password, null)` → session-bound access issuance → complete
cookie-pair serialization. Success is empty HTTP 204 with two separate Secure,
HttpOnly, SameSite=Strict, host-only cookie fields. No credentials, session IDs
or identity are returned in JSON or logged. Backend expiry remains explicit null;
finite access-token/cookie retention is not a time/idle forced-login policy.

Admission returns generic 403 before reading the body or calling services;
invalid login shape returns 400, attempt admission denial 429, creation denial
401, and internal failure 500.
The body reader retains its generic 400/408/413/415 responses. Application-handled
responses are no-store; rejected connections close without unbounded draining.
Disconnected clients and pre-application Node/proxy failures may receive nothing.

Only a known-created, not-yet-dispatched session gets one best-effort owner-scoped
revocation attempt after issuance/serialization failure or lost response. Buffered
cookies are removed before cleanup, or the response is destroyed if removal fails.
Creation null/throw can hide an ambiguous commit: never invent an ID or retry.
Cleanup false/throw proves no rollback. Once dispatch is attempted, delivery is
ambiguous, even if the write throws: no automatic revocation on later socket close,
retry, refresh grace, family/account revocation or uninterrupted-access promise.

`browser-login.http.spec.ts` uses only a tiny parser-disabled Nest application,
owned loopback clients, ephemeral RSA keys and typed service doubles. It checks
successful online validation, admission/body rejection, failure cleanup,
disconnects and concurrent isolation; it is not actual NINA/browser/TLS/database
or deployment proof. Activation still needs canonical HTTPS/trusted ingress,
pre-parser production wiring, server/proxy limits, explicitly configured attempt
policy and
whole-application negative proof. Scrypt queue bounds are not throttling. Resume,
voluntary logout, frontend and accepted clinical permissions remain separate.

## Temporary login-attempt admission

`BrowserLoginAttempts` is instantiated once inside `createBrowserLoginHandler`;
`createBrowserSessionHandlers` requires its policy through `BrowserLoginConfig`.
Local startup reads the four thresholds from the operator environment; there
are no threshold defaults. Callers must provide finite positive safe integers:
`windowMs`, `maxAttemptsPerUsername`, `maxAttemptsGlobal`, and
`maxTrackedUsernames`. The constructor copies all four values. No deployment
numbers are selected here.

After request/body/input validation and before the first credential-service await,
the handler synchronously reserves one global and canonical-username attempt.
Existing ASCII trim/lowercase username rules merge aliases; unknown legal names
use the same accounting without querying account existence first. Invalid
canonical usernames deny before credential work. Every admitted attempt counts,
including successful login, null/throw, issuance failure and client disconnect.
There are no refunds, success resets, account locks or session mutations by the
gate. Existing login-only failure compensation remains unchanged.

All usernames share one fixed window driven by a monotonic clock. At elapsed
`>= windowMs`, counters and tracked names reset together; rejected requests do not
extend it. Invalid, throwing or backward clock observations deny safely without
resetting state. Global and per-username counters are bounded; a full username map
rejects new names without evicting existing buckets. Exhaustion and invalid
canonical usernames return the same generic no-store HTTP 429 failure, without
cookies, identity/rate-limit details, credential work, issuance or revocation.
No passwords, addresses, cookies or tokens are retained by the gate, and forwarded
headers are never admission identity.

This is temporary count-all admission, not protection from all denial of service.
Correct credentials can be delayed by per-name, global or map exhaustion; a
fixed-window boundary permits bursts across adjacent windows. Enforcement covers
only **one Node process/isolate with a reused handler graph**. Restarting the
process or recreating the graph resets counters; multiple workers/replicas or
separately constructed login paths need shared enforcement before exposure.
Parsing and all pre-admission work, other endpoints, network/proxy limits and
multi-instance deployments are not protected by this gate. Local startup uses
one process and one reused handler graph.

Active sessions, null backend expiry, refresh, voluntary logout and the clinical
guard are unchanged. The isolated HTTP lifecycle regression exhausts login and
then exercises refresh/logout while another valid session stays independent.
Unit/HTTP tests cover reservations while creation is pending, fixed-window edges,
configuration copying, clock failures, capacity, aliases and failure accounting;
they are not real browser, TLS, database or deployment proof.

## Isolated browser refresh composition (not registered or exposed)

`createBrowserRefreshHandler(services, config)` composes typed rotation/access
ports with explicit canonical HTTPS origin, JSON byte/read-deadline limits and
cookie ages. It registers no route, changes no existing service or clinical
guard, and reads no environment/default credentials. Mount it before other body
readers only when production activation is separately authorized.

The order is no-store → exact POST/Origin/public-CSRF-marker admission → bounded
duplicate-safe JSON → empty object `{}` → strict cookie extraction → one rotation
→ online session-bound access issuance → complete cookie-pair serialization.
Refresh-only requests work without a current access credential; a malformed
companion access cookie still rejects the entire envelope. There is no credential
or identity fallback from the body, query, Authorization header or access token.
Success is empty HTTP 204 with two separate Secure/HttpOnly/SameSite=Strict,
host-only cookie fields, never credentials, session IDs or identity in JSON/logs.

Admission returns generic 403; nonempty/nonobject JSON returns 400; missing or
malformed refresh cookies and rotation denial return 401. The existing body
reader retains 400/408/413/415. Dependency throws, issuance failure and cookie
serialization/header failures return generic 500 where writable. Application
responses are no-store; rejection closes without unbounded draining. Disconnected
clients and pre-application Node/proxy failures may receive nothing.

Serialize both cookie fields before setting either. Before dispatch failure,
remove any buffered credential fields or destroy the response if removal fails.
After dispatch is attempted, even a thrown write has an ambiguous outcome.
Unlike new-session login cleanup, refresh never compensates an existing session:
no automatic session/family/account revocation, retry, stale acceptance, grace or
successor recovery. A rotation commit followed by issuance failure or a lost
response can strand the browser; neither null nor failure proves rollback.
Explicit null backend expiry and voluntary logout remain unchanged; finite access
and cookie ages do not impose time/idle forced login or permanent browser storage.

`browser-refresh.http.spec.ts` uses parser-disabled tiny Nest, owned loopback,
ephemeral RSA keys and typed doubles, including stateful rotation doubles. These
prove HTTP ordering/denial/failure isolation, not live PostgreSQL races, rollback,
TLS or actual browser storage. Production HTTPS/trusted ingress, pre-parser
wiring/limits/attempt controls, frontend single-flight refresh, verified-session
logout and accepted clinical resource permissions remain separate requirements.

## Isolated browser logout composition (not activated)

`createBrowserLogoutHandler` is an unregistered factory, not a production route
or provider. It composes the existing policy, bounded duplicate-safe JSON reader,
strict cookie reader, access verifier and revocation services. The caller supplies
an explicit canonical HTTPS origin, JSON byte/deadline limits and cookie config;
there are no defaults, environment reads, signing keys or deployment changes.

No-store runs first, then POST/Origin/public CSRF admission, untouched bounded JSON
and exactly `{}`, then strict cookies, before any authentication service. Client
body, query, Authorization and identity headers never select a session or owner.
Missing or malformed credential envelopes deny generically without deletion.

| Credential envelope                                    | Revocation authority                                                                                                                               |
| ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Refresh present                                        | Atomic `RefreshSessionRevocationService.revoke`; a canonically verified access companion constrains its session/owner/version and mismatches deny. |
| Access missing, expired or unverifiable; valid refresh | Refresh alone authenticates; null access supplies no identity. No expired claims are decoded or trusted.                                           |
| Refresh absent                                         | Canonical current `verifySession` followed by `SessionService.revoke` using only its verified session ID/current owner.                            |

A present invalid, consumed or uncertain refresh never falls back to access-only
revocation. Without a verified companion the refresh service receives exactly one
argument, not a supplied undefined binding. The handler checks response viability
after verification before starting revocation and again after settlement. Only
settled literal `true` permits empty 204 and both matching host-only HttpOnly,
Secure, SameSite=Strict deletion cookies with Max-Age=0 and epoch Expires.

Admission/shape/authentication failures are generic 403/400/401; parser failures
retain 400/408/413/415. Thrown dependencies or deletion serialization/header errors
return generic 500 only while writable. False/throw/uncertain settlement never
emits deletion cookies or retries. A partial buffered pair is removed before a
failure response; removal failure or attempted end destroys the response. Lost
responses cannot undo revocation, prove browser deletion or promise recovery.
There is no rotation, issuance, compensation, family/account/all-session revoke,
grace, backend time/idle expiry or uninterrupted-access guarantee.

`browser-logout.http.spec.ts` uses tiny parser/logger-disabled Nest, ephemeral RSA
keys, typed doubles and owned loopback with cleanup. It proves both HTTP branches,
strict denial/order, mismatch/no-fallback, settled deletion and disconnect/header
fault boundaries, not real database concurrency, TLS or browser storage. B2's
separate PostgreSQL proof remains the database evidence. Production registration,
HTTPS/ingress/attempt controls, frontend logout/single-flight and accepted clinical
permissions remain separate; the temporary clinical block is unchanged.

## Internal access credentials (not registered or exposed)

`AccessCredentialService` is constructor-configured and unregistered. Its
`issue(sessionId, ownerId, authVersion)` first requires successful online
`SessionService.validate`. `verifySession(token)` is the single verification
pipeline: it verifies the signature and strict header/claims before a fresh online
check, then returns `{ sessionId, account }`. The session ID comes from the
verified signed `sid`; the account is the **current** online identity, not token
roles or client-supplied identity. `verify(token)` calls this same pipeline and
projects only the account, preserving its account-only API and `null` failures.
Each invocation performs its own online validation without cached authorization.
Errors or online denial return `null`, with no supplied values logged. Invalid
configuration throws only a generic configuration error.

The exported `VerifiedAccessSession` interface has readonly `sessionId` and
`account` fields. This is a TypeScript contract, not runtime freezing, a guarantee
against concurrent revocation, or permission to revoke a session. No unverified
JWT decoding, second verifier or authentication bypass is introduced. The result
supports later owner-bound operations; it does not implement logout, select an
expired-access logout policy, register a route/provider, or grant clinical access.

Callers must explicitly supply matching local RSA private/public `KeyObject`s
with at least 2048-bit moduli, exact issuer/audience strings, and an integer
`lifetimeSeconds` of 1–900. Configuration and keys are copied at construction.
There are no defaults, environment reads, remote key lookups, or provisioning
mechanisms. Direct `jsonwebtoken` 9.0.3 fixes RS256; the protected type is
`nina-access+jwt`. No token-selected key, algorithm negotiation, or insecure
compatibility option is enabled.

Tokens contain only `sub`, `sid`, `authVersion`, `iat`, `exp`, `iss`, and `aud`.
Verification bounds input to 8192 characters, requires exact header/claim shape,
UUID identities, a bounded integer authentication version and nonnegative safe
integer dates, rejects future issuance and excess lifetime, and denies at the
exact expiry boundary, including after awaited online validation. Tokens carry
no username, role, refresh credential, or clinical permission.

This short credential lifetime is **not a backend session duration or forced-login
policy**. Explicit null backend expiry remains unchanged; finite or revoked
sessions still fail online validation even with a cryptographically valid token.
Issuance/verification adds no renewal, recovery, or uninterrupted-access promise.
The temporary clinical block above remains intact: no browser login, HTTP
transport, cookie policy, module registration, or clinical access is activated.
Deterministic tests use ephemeral keys, fake time and session doubles. Both
verification APIs share the malformed-input, signature, header and claim denial
matrices. Tests also cover account-only compatibility, current identity/version
and revocation denials, post-await token expiry/clock rollback, and independent
concurrent session/owner results. Existing session tests independently cover
nullable expiry. No live database, HTTP, browser or logout proof is claimed by
these credential tests.

## Local account password hashing foundation (not exposed)

The auth module provides a reusable password hash/verify foundation and an
unexposed account-schema foundation; it does not create account-management or
authentication routes. Accounts are NINA-managed: the account command
creates every role, and administrators and instructors also create students in
the app. The initial release is limited to fictitious patients. Roles are
explicitly assigned as `ADMIN`, `INSTRUCTOR`, or `STUDENT`; no administrator
clinical access, instructor-wide case access, or clinical identity linkage is
implied. Password inputs must contain 6–128 Unicode code points and no more
than 1,024 UTF-8 bytes. Inputs are used exactly as supplied: whitespace is not
trimmed and Unicode is not normalized.
Ill-formed UTF-16 surrogate sequences are rejected; valid paired Unicode is
preserved as supplied.

Hashes use a versioned canonical format with a random 16-byte salt and Node's
asynchronous scrypt implementation fixed at N=131,072, r=8, p=1, a 64-byte key,
and an explicit 192 MiB memory limit. The parser rejects unknown versions,
parameters, noncanonical base64url, oversized values, and malformed fields
before running scrypt. At most two derivations run concurrently, with up to 64
queued, enough for a course of 60 signing in at once; additional work is
rejected with a capacity error, which sign-in answers as busy (`503`) and never
as a wrong password. Plaintext passwords and stored hashes must not be logged.

This uses OWASP's documented scrypt alternative; OWASP prefers Argon2id for new
systems. See the [Password Storage Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html)
and [Node.js `crypto.scrypt`](https://nodejs.org/api/crypto.html#cryptoscryptpassword-salt-keylen-options-callback).

Usernames are trimmed only at their outer whitespace and canonicalized to
lowercase ASCII; accepted names are 3–32 characters using letters, digits,
periods, underscores, or hyphens, and must start with a letter or digit. The
additive migration enforces the canonical form and nonnegative `authVersion`
with SQL checks that Prisma's schema DSL cannot represent. It has not been
deployed to an existing application database; isolated PostgreSQL15 proof is
separate from deployment. No account rows, default credentials, or administrator
are seeded. `authVersion` does not activate authentication by itself; the
unregistered creation service below rechecks the credential snapshot only.

## Internal credential authentication (not registered or exposed)

`CredentialAuthenticationService.authenticate(username, password)` composes the
existing canonical username and bounded scrypt helpers with a narrowly selected
Prisma account lookup. Only an active account with matching credentials returns
a fresh `{ id, username, role, authVersion }` snapshot. Password/hash material,
clinical identity, and resource permissions are never returned or inferred.

All rejected credentials, missing/inactive accounts, and caught database or
verifier errors return `null`; supplied material and underlying errors are not
logged or propagated. The one exception is a full hashing queue, which throws,
for a known and an unknown name alike. Inactive accounts still use their stored password hash.
Missing accounts use a lazy per-service random nonaccount hash through the same
bounded helpers, shared across concurrent preparations and retried on a later
call if preparation fails. Even a dummy match cannot authenticate a missing
account. The first missing-account request includes hash preparation; malformed
inputs/hashes and infrastructure failures may take different paths. This does
not promise equal response timing, request throttling, or an HTTP error policy.

This service is deliberately unregistered: no route, global guard, token,
account, secret configuration, or session policy is added. The identity snapshot
is not a session and does not establish ongoing account activity or revocation
checks. It does not activate authentication or grant clinical access; global
fail-closed authentication and resource authorization remain future work. Tests
use mocked Prisma, synthetic inputs, and actual password-helper composition
without starting the application or connecting to a database.

## Session persistence foundation (not registered or exposed)

The additive `AuthSession` and `RefreshToken` schema records account-bound
sessions, issued `authVersion`, nullable expiration, session revocation and
refresh-token consumption. Each token row stores only a unique canonical
64-character lowercase SHA-256 digest, with SQL C-collation and format checks;
no raw token or password is copied. Separate retained token rows support future
replay analysis; the internal rotation contract is described below.
Restrictive foreign keys prevent deleting or reassigning referenced accounts
and sessions while dependent rows remain. No clinical identity is linked.

New session/token timestamps use `TIMESTAMPTZ(3)` (Prisma `Timestamptz(3)`),
representing instants independently of the database session's display time zone.
The original migration requires finite creation/expiration times and expiration
after creation. The follow-up
`20261021200000_allow_nonexpiring_auth_sessions` migration permits explicit null
expiry in both tables while retaining finite creation and ordered finite expiry
for existing rows. Revocation/consumption remain nullable, finite when present,
and not before creation. Only the expiry nullability and named lifetime checks
change: no data backfill, defaults, foreign-key/index changes or infinity
sentinels are introduced. Existing finite values are not rewritten.

For controlled nonpublic student practice, the selected backend outcome is no
time/inactivity-based forced login, with voluntary logout and security/account
revocation retained. Persistence and internal creation, validation and rotation support explicit null
expiry as described below. Undefined or malformed expiry
is not an implicit nonexpiring credential. Row checks do not establish cross-row
null/finite expiry matching; service changes must preserve that binding and all
account checks. Repository `strictNullChecks: false` means a passing API build
does not prove runtime null support.

These migrations have not been applied to an existing application database. Offline
schema/SQL assertions and Prisma validation/generation are not PostgreSQL runtime
or concurrency proof. No route, guard, module registration, account or browser
persistence is added. Remembered login across browser closure remains future
integration, not a promise of perpetual access.
Global fail-closed authentication and resource authorization remain required
before protected API or dispensing exposure.

Rollback before deployment is limited to this persistence unit. After null rows
exist, restoring NOT NULL requires a separate migration/data decision; no row
rewriting, deletion, or automatic database downgrade is authorized here.

## Internal session creation (not registered or exposed)

`SessionCreationService.create(username, password, expiresAt)` composes credential
verification with a bounded serializable transaction. The third argument is
required: exact `null` explicitly requests no time-based expiry; an actual valid
finite future `Date` retains legacy finite expiry. Omitted, undefined, malformed,
invalid or Date-like values deny before credential/database work. Finite expiry
is captured numerically before awaiting credentials and rechecked after account
lookup and transaction settlement, independently of mutable Date objects. Null
survives clock advancement without skipping current account identity, activity
or `authVersion` checks. The session and initial refresh row are created atomically
with shared creation timestamps and identical null or cloned finite expiry.
`CreatedSession.expiresAt` returns `Date | null`. A fresh 32-byte CSPRNG credential is persisted only
as its lowercase SHA-256 digest; raw refresh material and a minimal current
account identity are returned only after successful commit and a final expiry
check. PostgreSQL aborts one of two overlapping serializable transactions, even
for different accounts; that write conflict (`P2034`) saved nothing, so the
transaction runs again after a random pause, up to twenty times in all. Any other rejection or caught
dependency/transaction/commit failure returns `null` without retry or exposing
details. A failure response does not prove no row was committed, including when
expiration passes during commit. A full hashing queue is thrown to the caller
before any write.

Transaction wait/execution bounds are infrastructure limits, not session lifetime
policy. Explicit-null issuance implements the selected no-time-expiry practice
policy internally; it does not activate public login or browser persistence.
Tests use typed dependency doubles and a controlled clock; they do not prove live
PostgreSQL rollback, races or isolation. Creation alone does not establish an
ongoing check or logout integration; the internal collaborator below provides
validation without exposing it through the application.
Refresh rotation is internal-only as described below; JWT verification,
HTTP/cookie transport, global guards and account-security operations that advance
`authVersion` remain future work.

## Internal session validation (not registered or exposed)

`SessionService.validate(sessionId, ownerId, authVersion)` expects access claims
already verified by a future authenticating caller; these identifiers are not
bearer credentials. Canonical lowercase UUIDs and an integer version in
`0..2147483647` are required before database access. A bounded repeatable-read
snapshot checks owner/account binding, both stored versions, current activity,
revocation and finite creation no later than the current time. Expiry must be
exactly `null` (no time-based expiration) or an actual valid, finite, unexpired
`Date`; undefined, wrong types, invalid dates and Date-like objects are rejected.
Null expiry does not bypass any account, ownership or security check.

Finite expiry is captured numerically inside the transaction and rechecked after
awaited settlement; null remains nonexpiring across clock advancement. The
returned identity contains only minimal current database fields, not claimed
roles or clinical permissions. Denials and caught lookup/transaction/commit
errors return `null` without retry or diagnostics. The snapshot does not guarantee
latest-at-return revocation visibility or retroactively cancel in-flight work.

Validation performs no writes. Owner-scoped revocation remains unchanged and
works independently of expiry, including owned null-expiry sessions. Initial
nonexpiring issuance belongs to the credential-backed creation service;
validation and rotation do not create initial sessions. Typed dependency doubles and a controlled
clock cover internal boundaries, not live PostgreSQL rollback, races or isolation.
No routes, module registration, JWT verification, cookies, frontend persistence,
or public logout button are added.

## Internal owner-scoped session revocation (not registered or exposed)

`SessionService.revoke(sessionId, ownerId)` also requires a future caller that
already verified its access credential; identifiers alone are not bearer
credentials. Malformed IDs are rejected before database work. A bounded
repeatable-read transaction reads only owner, creation and revocation fields;
missing or foreign sessions return `false`, even if already revoked. Owned
already-revoked sessions return `true` without timestamp rewriting. Otherwise a
conditional owner/session/unrevoked update records a timestamp no earlier than
finite creation, including when the wall clock moves backward. Refresh rows and
clinical permissions are untouched.

Success requires an already-revoked owned session or exactly one conditional
update, and is returned only after transaction settlement. Zero writes and
caught lookup/write/transaction/commit failures return `false` without diagnostics
or retry; false does not establish whether a commit occurred. No public logout,
in-flight cancellation guarantee, session lifetime policy or transport is added.
Isolated typed revocation doubles preserve validation's no-write tests; these
checks do not prove live PostgreSQL rollback, concurrency or isolation.

## Internal refresh-authenticated session revocation (not registered or exposed)

`RefreshSessionRevocationService.revoke(refreshToken, expectedBinding?)` authenticates
the current refresh credential and revokes only its linked owner-bound session in
one bounded Serializable transaction (`maxWait=2000`, `timeout=5000`). It accepts
only canonical 43-character/32-byte base64url input and looks up its SHA-256 digest.
The minimal selection reads token/session IDs, lifecycle timestamps, account ID,
activity and authentication versions; it does not select usernames, roles or
password hashes. Unconsumed/unrevoked state, exact linkage, current activity/version,
creation ordering and matching null-or-finite future expiry are required.

An omitted second argument permits refresh-only authentication. A supplied
`VerifiedAccessSession` constrains session ID, account ID and version only; those
values are snapshotted before awaits, never select the lookup or replace refresh
authentication. A supplied malformed constraint, including explicit `undefined`,
denies rather than being ignored. No JWT decoding or access verification occurs
here; the caller must already have verified any supplied access binding.

The operation conditionally consumes only the presented token, then conditionally
revokes only the matched session; each update must affect exactly one row. Count
failure or invalid time after an await throws inside the transaction callback to
request abort rather than commit partial consumption. Captured numeric expiry and
owner/version state resist caller/double mutation across awaits. The clock must
remain finite, Date-representable and nondecreasing during the operation. True is
returned only after transaction settlement and a final time/expiry check. False
or a caught dependency/serialization/commit failure does not establish rollback
or whether revocation took effect. Only a write conflict (`P2034`), which revoked
nothing, runs the transaction again after a random pause, up to twenty times in
all; no other retry is attempted. A failed post-settlement
time check cannot undo an already committed operation.

No successor, random credential, rotation, issuance, account-version write,
family/all-session or other-token mutation occurs. Explicit null backend expiry,
consumed-token denial and the clinical block stay unchanged. This internal class
activates no provider, HTTP/logout route, cookie deletion, frontend or deployment.
Typed Prisma doubles prove checks, scoped calls, callback-abort intent and awaited
settlement, not actual PostgreSQL rollback, contention, latest-at-return account
state or in-flight cancellation. Real owned-database service proof remains separate.

### Isolated PostgreSQL revocation proof

Run only with permission to create disposable local Docker resources:

```sh
node apps/api/scripts/verify-odontogram-postgres.cjs --suite=auth-session-revocation
```

Run from the repository root. The explicit auth branch applies **all existing
migrations**, generates a temporary Prisma client, and runs only
`src/modules/auth/refresh-session-revocation.live.spec.ts` (18 scenarios).
Ordinary Jest runs skip this suite without creating a client. No application
schema, HTTP registration or deployment settings are changed.

The runner requires an **already cached** `postgres:15-alpine` image; it never
pulls one. It uses generated ephemeral SCRAM credentials in private temporary
files, a dedicated labelled Docker network with one container, a loopback-only
port, tmpfs database storage and owned-resource cleanup. Ambient database URLs
and credential/session environment variables are not inherited. This is resource
isolation, **not an air-gap or a claim that network egress is disabled**.

Actual revocation and rotation services use independent real Prisma clients.
One scenario also starts the real HTTPS API and signs in with a generated,
isolated account. It checks empty success, secure session cookies, the signed
access token's owner and session, and the persisted refresh-token hash. TLS and signing keys and the test
password are generated for the run; the disposable database is removed by the
runner. This is an HTTPS client test, not a browser or Windows deployment proof.
The proof covers null/finite expiry, state and binding denials, owner/session
and sibling-token isolation, double logout, and rotation/logout in both lock
orders. Server-side advisory/row-lock barriers plus identified backend blocking
evidence establish contention before release; sleeps only poll that evidence.
A session-update trigger verifies the prior token claim, records its observation
through a nontransactional sequence, then raises to prove durable rollback.
A separate injected lost-settlement acknowledgement follows an actual committed
transaction: denial can coexist with committed consumption/revocation. That is
**not a real disconnect test**, and denial never promises rollback, retry safety,
or uninterrupted access. These checks do not establish browser/HTTP/TLS behavior,
latest-at-return revocation visibility, or in-flight cancellation.

## Internal refresh rotation (not registered or exposed)

`RefreshRotationService.rotate(refreshToken)` accepts only canonical 32-byte
base64url material compatible with initial issuance. Its SHA-256 digest locates
the persisted credential. A bounded serializable transaction verifies token,
session/owner/account linkage, current activity/version, revocation, finite
creation ordering and exact token/session expiry binding. Expiry must be paired
explicit `null` values (no time-based expiration), or actual valid finite future
`Date` values representing the same instant. Mixed null/finite, missing,
undefined, malformed, invalid or unequal expiries deny before writes; Date-like
objects are not accepted. It conditionally consumes one unconsumed row and creates one fresh digest-only
successor in the same session, retaining the existing expiration without a new
duration or extension. Old rows remain. Raw successor material and minimal current
identity are returned only after transaction settlement. Successor persistence
and the result retain exact null, or independent Dates cloned from the captured
finite instant. After settlement, the captured finite expiry is rechecked even
if Date objects have mutated; null survives clock advancement. Initial issuance
is handled separately by the credential-backed creation service, not rotation.

A write conflict (`P2034`), as when many sessions renew at once, consumed
nothing, so rotation runs the transaction again after a random pause, up to twenty
times in all; a repeated token is then read as consumed and denied.

For controlled nonpublic testers, consumed-token reuse **denies without automatic
session, family or account revocation**. Missing/invalid credentials, conditional
losers, conflicts that outlast those attempts and other caught dependency/commit
failures return `null`, without diagnostics, grace, stale acceptance or
automatic retry. Raw input
and successor material are never persisted or logged. An ambiguous commit or lost
response may leave the client without its successor even while its session stays
valid: null does not prove no commit, and lost-response recovery or uninterrupted
access is not promised. No account/session revocation or version write occurs.

The service remains unregistered: no HTTP/JWT/cookie transport, browser storage,
public login, lifetime policy or production rollout is activated. Controlled clock,
randomness and typed transaction doubles test these boundaries; they do not prove
live PostgreSQL rollback, races or serializable isolation.

## Training-account PostgreSQL assertion SQL (import-only)

`scripts/training-accounts-postgres-sql.cjs` builds a bounded transaction that
asserts the training-account migration's constraints using a caller-provided
format-validated scrypt hash and UUID. It performs no database, filesystem, process,
or environment access. The generated SQL contains the hash for fixture inserts:
callers must not log the SQL or any input values. Its fixed checkpoint metadata
contains only stage names and expected SQLSTATEs. The synthetic tests inspect
the builder and existing migration text; they do not prove PostgreSQL runtime
behavior or connect to a database.

## Training-account PostgreSQL recovery foundation (import-only)

`scripts/verify-training-accounts-postgres.cjs` contains import-only recovery
helpers, not a command or database runner. It records only fixed stage/reason
codes, bounded process status, and allowlisted SQLSTATE/Node codes in a private
recovery manifest. Resource removal requires independent inspection of the
factory-created run identity, exact image ID, labels, and name; uncertain or
foreign resources retain the private evidence. Creation calls are tracked until
settled; cleanup waits for them before inspecting or removing resources. A pass
requires successful proof and confirmed cleanup. Cleanup executor calls receive
a fixed five-second bound and no proof-abort signal. Its tests use synthetic
executors only; they do not connect to PostgreSQL or invoke Docker.

The helper also accepts only the fixed `proof_sql` and `postgres_env` artifact
kinds, stored as `proof.sql` and `postgres.env` inside its factory-owned private
root. Content is bounded, written once to exclusive mode-0600 files, and never
copied into the metadata-only recovery manifest. The manifest records intent
before file creation and the created file's device/inode before content is
written; ambiguous writes, legacy unregistered files, replacements, links, or
foreign inventory retain recovery evidence. Version-one manifests reopen with
an empty artifact inventory and never adopt files by name. No cross-process
concurrency guarantee is made; this lifecycle does not read environment values
or create credentials, and its tests use synthetic content only.

`validatePreparedArtifacts(context)` is a read-only check for active prepared
fixtures. It revalidates the canonical private root and both complete registered
files, including mode, owner, link count, device, inode, and size, then returns
only the two fixed artifact paths. It refuses pending, finalizing, or already
completed recovery contexts and does not provide deletion authority.

## Training-account PostgreSQL fixture preparation (import-only)

Run `npm run build --workspace=@nina/api` before importing
`scripts/training-accounts-postgres-fixture.cjs`; it loads the compiled password
hasher, not TypeScript source. Preparation reads only the fixed account migration
and compiled helper. `readTrainingAccountMigration()` exposes the same bounded,
canonical-file-validated migration read without accepting a caller-supplied path.
The compiled helper executes from its validated source bytes with only its
`node:buffer` and `node:crypto` dependencies, rather than resolving through the
module cache. Preparation generates separate random synthetic account and database
credentials, and writes bounded SQL and PostgreSQL environment content through
the private recovery API. Its frozen result contains only generated names,
private artifact paths, and fixed assertion metadata. It does not start
PostgreSQL or Docker and never reads ambient environment configuration.

Scrypt work cannot be cancelled once started. Callers must await fixture
preparation to settle before beginning resource reconciliation or finalization;
this import-only helper does not establish cross-process concurrency safety.

## Training-account PostgreSQL command planning (import-only)

`scripts/training-accounts-postgres-plan.cjs` produces frozen argument arrays
for a fixed cached-image inspection, isolated network/container creation,
readiness check, and SQL assertion command. It accepts only a factory-owned
recovery context and the matching prepared fixture; it does not execute
commands or read environment variables. Before planning the bind mount, it
revalidates both complete private artifacts and their recorded file identities.
The container plan uses the fixed `postgres:15-alpine` reference only for image
inspection, then requires the recovery context's bound immutable image ID.
It requests an internal bridge, no host ports or persistent volumes, a
read-only root filesystem with bounded temporary filesystems, and a read-only
SQL bind mount. The entrypoint runs as root so it can initialize PostgreSQL's
temporary data directory; the assertion command also runs as root to read the
mode-0600 SQL mount and sets `PGPASSWORD` only inside the container process
environment. PostgreSQL host authentication is configured by the generated
fixture for SCRAM. These are planned arguments, not evidence that Docker,
image availability, mount permissions, initialization, or database assertions
have succeeded. The container flags follow the [Docker create CLI contract](https://docs.docker.com/reference/cli/docker/container/create/),
and the root-to-`postgres` initialization behavior comes from the
[official PostgreSQL image entrypoint](https://github.com/docker-library/postgres/blob/master/docker-entrypoint.sh).
Synthetic tests inspect the plan without invoking Docker.

`scripts/training-accounts-postgres-runtime.cjs` exports an import-only
`runTrainingAccountPostgresProof({ signal } = {})` entry point. It owns fixture
preparation, fixed `/usr/bin/docker` execution through the local daemon socket,
image and owned-resource observations, bounded readiness, authenticated TCP
server-version validation, exact SQL receipt parsing, and independent owned
resource cleanup. Child processes receive a small fixed environment; failed
stdout is never treated as proof, and recovery evidence is retained whenever
proof or cleanup is incomplete. Its VM tests use synthetic dependencies only:
they do not demonstrate Docker availability, a running PostgreSQL server, or
live database proof.

## Training-account PostgreSQL image observations (import-only)

`training-accounts-postgres-observations.cjs` validates bounded JSON returned
by the fixed `postgres:15-alpine` image inspection plan. It accepts only Linux
images for explicitly supported `amd64` and `arm64` architectures, a canonical
immutable image ID, the expected tag association, and PostgreSQL 15 startup
metadata (`PG_MAJOR`, `PG_VERSION`, `PGDATA`, entrypoint, command, and user).
The result contains only the immutable ID and safe version/architecture fields;
rejected observations use a fixed generic error. This confirms inspected tag
metadata association only. It does not establish publisher provenance or the
version of a running database server, and does not execute Docker.

Image `Config.User` may be omitted or explicitly empty; any other explicit value
is rejected. This image-metadata rule does not relax the separate container
isolation requirement that the actual container `Config.User` is exactly `0`.

Resource-inspection recovery diagnostics may include one closed inspection phase
(`network_created`, `container_created`, or `container_running`) and a fixed
predicate such as `network_id`, `ports_shape`, `planned_bind_options`, or
`actual_bind_mode`. Other predicate values identify only a broad validator
group. Command failures record the phase without claiming a validator
predicate. Raw inspection values, error text, paths, environment data, and
credentials are never persisted; older version-one and version-two recovery
manifests remain readable without these optional fields.

The same module's `validateTrainingPostgresNetwork()` checks one bounded
network-inspection object against a factory-owned recovery context. It requires
the registered network ID/name, exact owner/run labels, an internal bridge,
and only the expected registered container membership for the requested
phase. The frozen result contains confirmation metadata, not resource-removal
authority. The recovery-state read API exposes persisted proof and cleanup
flags but not its transient finalizing flag; callers must serialize validation
against finalization rather than treating this validator as a finalization
lock. Synthetic tests do not prove a live daemon's inspection behavior.

`validateTrainingPostgresMounts(context, containerJson)` is the import-only
mount-specific check. It obtains the SQL source path from the private artifact
identity validator rather than accepting a caller path, then checks the exact
three tmpfs options and sole read-only SQL bind in planned and actual mount
inspection records. Its frozen response only confirms the mount contract; it
does not confirm the container identity or grant cleanup authority.

`validateTrainingPostgresIsolation()` composes that network check with the
read-only prepared-artifact identity/lifecycle check and one bounded container
inspection. It confirms the registered image, labels, runtime state, root-readonly
and non-privileged flags, internal-network attachment, unpublished ports, exact
tmpfs options, and the sole read-only SQL bind. It rejects actual named/anonymous
volume mounts and unrelated mounts while allowing the image's declared PGDATA
volume metadata. Its frozen result contains only fixed ownership and safety
metadata; it grants no cleanup authority and does not constitute live Docker
evidence. The caller must serialize inspection against recovery finalization.

Before endpoint allocation, the created phase may report an explicitly empty
container endpoint `NetworkID` only when its `EndpointID` is also explicitly
empty and the inspected network has no members. Missing or malformed identities,
an allocated endpoint with an empty network ID, and any running endpoint without
matching non-empty member and container endpoint IDs are rejected. The exact
registered network ID remains accepted in either phase.

For the actual bind observation, `Mode` may be absent, empty, or exactly `ro`;
`RW` must still be `false`, and the planned mount must still be `ReadOnly: true`
with the exact owned source and destination. This accepts Docker 29.7.2's
structured read-only bind shape, which may report an empty `Mode`; the raw mode
from the historical failed inspection was not retained or confirmed. Writable,
compound, and unknown mode strings remain rejected.

The command planner also exposes fixed `inspect_network`,
`inspect_container`, and `server_version` operations. Resource inspection uses
one formatted JSON object for the ownership validators. The version probe uses
authenticated TCP to the owned container and bounds PostgreSQL statement and
lock time; it checks the server's numeric version rather than trusting image
metadata. `wait_ready` has both a bounded in-container retry loop and a bounded
client timeout. These are import-only plans and tests: they do not invoke Docker
or establish runtime isolation.

## Training-account PostgreSQL SQL receipts (import-only)

The assertion SQL emits one versioned, run-ID-bound text row only after each
successful top-level check or expected SQLSTATE rejection. Its final success
record follows both `ROLLBACK` and the post-rollback empty-table assertion.
`parseTrainingAccountSqlReceipt()` accepts only the exact 15-record order, fixed
checkpoint names/states, a zero numeric child exit status, and at most 8 KiB of
stdout. It returns frozen counts and fixed metadata without forwarding raw
output. The planned `psql` command uses quiet, tuples-only, unaligned output and
disables password prompting; it retains `ON_ERROR_STOP` and does not enable query
echoing. These import-only components structurally test the receipt protocol;
they do not establish PostgreSQL syntax, child-close, cleanup, or runtime proof.

Run the ordinary API checks with `npm --workspace @nina/api test` and
`npm --workspace @nina/api run lint`.

All pull requests and pushes to both `feature/appointments` and `main` run the API
checks, the isolated PostgreSQL 15 regression suite and the seed suite in GitHub
Actions. CI uses
a temporary hosted runner and pulls the test image there; the local suite below still
requires `postgres:15-alpine` to be present before running.

## Synthetic simulation PostgreSQL fixtures

Build the API, then run the isolated fixture check:

```sh
npm --workspace @nina/api run build
node apps/api/scripts/verify-odontogram-postgres.cjs --suite=simulation-postgres
```

The check requires the local `postgres:15-alpine` image and Docker. It creates a
runner-owned temporary PostgreSQL container, applies migrations, inserts a
synthetic student and simulated patient, verifies their persistence, and removes
owned resources. It does not run the browser or the real API.

### Real local browser integration

Build the API and the static frontend, then run:

```sh
npm --workspace @nina/api run build
npm --workspace @nina/frontend run build:static
node apps/api/scripts/verify-odontogram-postgres.cjs --suite=simulation-real
```

This also requires Chromium, OpenSSL, `certutil`, and a free loopback port 3001.
The runner starts the real HTTPS API with per-run TLS and signing keys, drives
an isolated Chromium profile, verifies registration, audit and session state in
PostgreSQL, and cleans up. It does not use your running app or personal browser profile.

## Local accounts

No route creates accounts. After building the API, this creates one:

```sh
npm --workspace @nina/api run account:create -- --username <name> --role <role>
```

| Option       | Meaning                                                                                                |
| ------------ | ------------------------------------------------------------------------------------------------------ |
| `--username` | 3 to 32 ASCII letters, digits, `.`, `_` or `-`, starting with a letter or digit. Stored in lower case. |
| `--role`     | `ADMIN`, `INSTRUCTOR` or `STUDENT`.                                                                    |

The password, 6 to 128 characters, is asked twice on a terminal and never shown;
when piped, the first line of the input is taken. It is never an argument, which
the shell history and the process list would keep. Like the seed, it reads
`DATABASE_URL` and refuses any host other than this machine. It exits with 1 and
writes nothing on a refusal, a username that exists included: it does not change
passwords, roles or deactivate accounts. On success it prints
`ACCOUNT_CREATED username=… role=…`.

The app creates students too, for administrators and instructors:
see [accounts](../../docs/accounts.md).

## Synthetic population seed

The seed fills a local database with a synthetic population, the dataset that
BI reads (plan decision D4): families, simulated patients, appointments, SOAP
encounters with their CIE-10 diagnoses, medications with their batches, prescriptions and deliveries. Build
the API, then name one or more existing accounts as the professionals:

```sh
npm --workspace @nina/api run build
npm --workspace @nina/api run seed -- --professional <username> [--professional <username> …]
```

| Option                      | Default              | Meaning                                                                                                       |
| --------------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------- |
| `--professional <username>` | required, may repeat | An existing, active account. Its appointments show in its agenda. The seed never creates accounts.            |
| `--families N`              | 100                  | Families, 1 to 10000.                                                                                         |
| `--patients N`              | 400                  | Patients, 1 to 50000. The first ones give every family a member.                                              |
| `--seed N`                  | 20261214             | Seed of the pseudo-random generator.                                                                          |
| `--anchor YYYY-MM-DD`       | 2026-12-14           | A Monday. The dataset has 8 weeks of history before it and 2 weeks of upcoming agenda from it, in Chile time. |

It reads `DATABASE_URL` and refuses any host other than this machine
(`localhost`, `127.x.x.x` or `::1`), and a `host` query parameter. On success it
prints one line, `SEED_COMPLETED families=… patients=… appointments=…
encounters=… medications=… batches=… prescriptions=… prescriptionItems=…
dispensings=… completedPrescriptions=…`, with the rows of the dataset.

- **Deterministic.** The same options always build the same rows, ids included
  (name-based UUIDs), so a second run with the same options writes nothing new
  and the counts stay the same. A run with other options builds another dataset.
- **Refusals, before anything is written.** A `--professional` that is not an
  existing, active account. Data already in the database that overlaps the
  dataset: a family or medication code (`SEED-…`), a patient RUT, or a slot of a
  professional taken by a live appointment the seed did not write. Seed an empty
  database, or repeat the exact options of the dataset it holds.
- **Synthetic data.** Every patient and family is simulated (`isSimulated`), with
  a practice RUT (the band and check digit of the patient form), dictionary
  names and addresses on streets that say they are fictitious.
- **Agenda grid.** Appointments sit on weekdays, in 30-minute slots from 08:00 to
  17:30, never two live ones in the same slot of a professional. Each live
  appointment before the anchor has one completed encounter.
- **Diagnoses.** Each encounter gets the CIE-10 code of its clinical case as the
  principal diagnosis (for example "Diabetes mellitus tipo 2 en control" gets
  `E11.9`), and one in three also gets a secondary comorbidity from a short list
  (`E78.5`, `E66.9`, `I10`, `K21.9`) chosen by its position, never repeating the
  principal. No random number is drawn for them, so the dataset a seed produced
  before diagnoses existed is the same one now: every other row and id is
  unchanged, and a database seeded earlier gets only the new rows when the same
  options are run again.
- **Pharmacy.** Deliveries go through `PharmacyDispatchService`, one dispatch per
  prescription from the default warehouse, taking the lots that expire first, so
  stock, allocations, shortage reasons and the outbox stay consistent; some
  prescriptions are delivered whole, some only their first item with a reason for
  the rest, some not at all. A delivery already stored is left as it is, and
  what a run made before dispatches left pending when interrupted is delivered.
  Expired batches are refused against today's date, and the seed's batches expire
  one to three years after the anchor: with an old `--anchor`, pass a recent one.

Live proof: `npm --workspace @nina/api run test:seed:postgres` builds the API
and runs `scripts/verify-odontogram-postgres.cjs --suite=seed`. In a
runner-owned PostgreSQL 15 container with every migration it runs the compiled
command: an unknown account, an inactive account and a remote `DATABASE_URL` are
refused and write nothing; a run creates exactly the rows of the plan (every
patient and family simulated, appointments of the named account, every
encounter with exactly one principal diagnosis and some with a secondary, each
item of a dispatch allocated whole or left with its reason, the stock reduced by
exactly what was delivered, one
outbox row per completed prescription); a second run with the same options
prints the same line and leaves every count and the stock as they were; and a
run with another `--seed` is refused as overlapping. CI runs this suite in the
API job, on the API it has already built, after the regression suite.

## Odontogram PostgreSQL 15 regression

Run `npm --workspace @nina/api run test:odontogram:postgres` to exercise the
real Prisma service and history migration against a temporary PostgreSQL 15
container. The runner uses only an already-cached `postgres:15-alpine` image;
it never pulls images or reads `.env` files or an ambient database URL.

The suite creates a uniquely labelled, per-run Docker bridge network with only
its PostgreSQL container attached, publishes an ephemeral host port only on
`127.0.0.1`, and keeps PostgreSQL data in container tmpfs. PostgreSQL trust
authentication is acceptable here only because unrelated containers are not
members of the dedicated network and the host binding is loopback; all records
are synthetic. The dedicated bridge permits outbound container traffic. The
network is not marked `--internal`: Docker did not expose the requested
loopback mapping from an internal network, and the host could not route to its
container IP. The runner verifies the exact container and network identities,
then removes only those owned resources in cleanup. It refuses to continue if
the image is absent, isolation checks fail, or cleanup cannot be asserted.

The migration test deploys predecessor migrations first, inserts one synthetic
legacy odontogram with a fixed timestamp, and then deploys the history
migration. The live Jest spec is gated by runner-created ownership evidence and
is not enabled by an arbitrary `DATABASE_URL`. The runner generates a separate
Prisma client from the copied temporary schema; its environment-file path stays
inside that temporary directory, where no `.env` file is created. Docker calls
have per-operation timeouts. If creation times out or a signal cancels the run,
cleanup reconciles only the unique per-run names with matching ownership labels
before deleting exact inspected IDs. Do not run the live spec directly against
another database.

The shared local subprocess runner trims successful decoded stdout by default.
An internal caller may set `preserveStdout: true` to receive that decoded string
unchanged, including whitespace and line endings; this does not promise raw-byte
preservation. The option must be a boolean and is captured once before spawning.
Nonzero exits, timeouts, cancellation, output bounds, and redacted error behavior
remain unchanged; failed-command stdout is never returned.

## Pharmacy partial-dispensing ledger

The additive dispensing migration records events (`PrescriptionDispensing`) for
a prescription and positive per-item/per-batch allocations
(`PrescriptionDispensingAllocation`). A prescription can have multiple events;
the unique event/item/batch tuple prevents duplicate lot rows within one event.
Indexes support prescription history and item/batch allocation lookups.

Database foreign keys require referenced records to exist and restrict their
deletion or identity changes while referenced. A SQL check requires allocation
quantity greater than zero. Row triggers reject ordinary `UPDATE` and `DELETE`
on both new tables. This is not administrator-proof protection: privileged
trigger bypass and `TRUNCATE` are not covered. The migration does not modify
existing records, prescription statuses, stock, or materialized counters, and
does not fabricate a legacy backfill.

`calculateDispensingBalance(prescribedQuantity, deliveredQuantities)` returns
`delivered` and `pending` for one item's **known, complete** allocation history.
It validates positive safe integers, rejects overdelivery without clamping,
and never mutates history. An empty complete history means zero delivered;
missing legacy history is not a complete history. In particular, an existing
`DISPENSED` prescription without ledger records has unknown delivery provenance,
not evidence of zero delivery or permission to dispense again.

Foreign keys and the pure balance helper do not enforce cross-record medication
matching, concurrent delivery limits, stock decreases or status transitions.
The internal service below owns those rules.
The ledger itself adds no endpoint, operator identity or RabbitMQ flow.

### Internal transactional dispatch

`PharmacyDispatchService.dispatch(request)` delivers a whole prescription from
one warehouse, or rejects it. It is exposed over HTTP for one patient's
prescription (`docs/prescriptions.md`, Dispatching). The caller supplies a UUID
event ID, matched as an exact, case-sensitive string (the HTTP layer lowercases
it), and the medication of each line is derived from the stored prescription
item. Under the operating contract that all deliveries are recorded in NINA, an
empty `ISSUED` ledger is complete zero history. Unknown imported history requires
reconciliation; there is no implicit import or backfill. New terminal-state
deliveries reject.

A ReadCommitted Prisma transaction locks the prescription, validates complete
history across all its items, and locks the articles, their batches and the
warehouses in deterministic order. Expiry is evaluated after acquiring batch
locks. Conditional stock decrements, event, allocations, shortage reasons and
prescription status commit together: partial delivery stays `ISSUED`, and
completion of every item becomes `DISPENSED`. Prescription and batch row locks,
not a Redis lease, own database serialization.

An exact successful repeat is answered before terminal-state rejection, without
writes. Reusing an event ID for different content rejects; a concurrent global ID
collision escapes the transaction without blind retry. No historical balance
snapshot is invented. Mock tests verify orchestration and failure propagation,
not PostgreSQL rollback or concurrency. See the isolated database proof below.

### Redis admission

`PharmacyLockService.withPrescriptionLock(prescriptionId, work)` acquires a
prescription-scoped lease with a fresh owner UUID per attempt (not the event
UUID). The exact prescription ID is JSON-encoded without normalization. Busy
leases reject with 409; connection/command errors or unexpected replies reject
with a sanitized 503 before any transactional call. On acquisition it runs the
work once and preserves its exact result or original error.

`PharmacyLockService` uses pharmacy-owned `PHARMACY_REDIS`, lazy coalesced connects,
bounded 1.5-second sockets/commands and `SET NX PX` with a ten-second lease. Its
explicit-URL factory reads no environment and never connects eagerly. Finally
release uses owner-checked Lua; an expired predecessor cannot delete a successor's
lease, and release failure logs only a fixed warning without masking the outcome.
Shutdown destroys only its opened client. `PrescriptionsModule` registers it for
the dispatch endpoint, with `REDIS_URL` or the local default.
Dependency-double tests are not live Redis evidence. PostgreSQL row locks, stock checks and event uniqueness remain
the correctness authority if a transaction outlives its Redis lease.

### Redis proof guard foundation (unwired)

`verify-pharmacy-redis-runtime.cjs` is import-only. It validates private0700/0600
owned canonical proof/config paths, exact authentication/persistence settings,
credential-bearing loopback URL and explicit Docker identity/network observations.
The contract requires one labelled Redis7 container, an unprivileged current UID,
readonly root/config, tmpfs data and no unrelated mounts or network members.
Privileged mode must be explicitly disabled.
Rejected values are never included in guard diagnostics.

It does not discover environment configuration, inspect Docker, import Redis or
load the compiled adapter. Fixture tests establish guard behavior, not live Redis
proof. A future owned orchestrator must obtain observations from the pinned local
socket before loading any client.

`verify-pharmacy-redis-lease.cjs` is an import-only assertion component. It accepts
explicit caller-owned client/service instances and a fixture key; it constructs
no client, loads no adapter and discovers no URL or environment configuration.
Assertions cover Redis7, NX/PX10000, owner-safe Lua, bounded natural expiry and
successor preservation. Its dependency-double tests do not establish live Redis
proof. Disposable orchestration and actual runtime execution remain unwired.

`verify-pharmacy-redis-scenarios.cjs` is the guarded scenario child, not an
orchestrator. Explicit run UUID/private proof arguments bind exact-ID observations
obtained internally through the pinned socket. Existing guards run before the
canonical compiled adapter is loaded or any client is created; only then does the
child delegate to the lease assertions with its owned instances. Finally destroys
all opened clients, including partial startup failures; CLI errors are generic.
The disposable runner invokes this child. VM startup tests are safety evidence,
not live Redis proof.

`pharmacy-redis-resource-identity.cjs` is an import-only context/observation
contract. It checks canonical private-root/run/image inputs, exact Redis resource
names/labels/image identity and target-specific absence errors. These predicates
neither inspect Docker nor grant removal authority. Its shared synthetic fixture
creates only an empty private directory and metadata, never authentication files.
Creation tracking and reconciliation use these contracts; actual runtime proof remains pending.

`pharmacy-redis-resources.cjs` supplies an opaque run/image/private-root tracker.
The future orchestrator wraps its bounded create operation with `captureCreation`
so uncertainty is registered before awaiting Docker output. Cleanup internally
inspects only exact known IDs or the fresh UUID-bound name through the pinned
socket, verifies Redis ownership/image identity and removes the container before
an empty owned network. Created/stopped fixtures are valid cleanup targets;
foreign members, ambiguous errors and unproved absence fail closed. Cleanup has
its own bounded deadline, independent of an aborted creation signal. Unit executor
doubles establish these state transitions, not disposable Docker cleanup proof.

### Disposable Redis verification

The import-only `pharmacy-redis-runner-fixture.cjs` prepares private authentication,
proof files and fixed creation arguments. It does not execute Docker, load clients
or grant connection authority; the orchestrator owns those guarded operations.

`npm run test:pharmacy:redis --workspace=@nina/api` builds the actual adapter and
runs `verify-pharmacy-redis.cjs --isolated`. Run it only with authorization for
fresh local disposable Redis resources and their own loopback connections.
The runner requires the pinned cached `redis:7-alpine` image; it never pulls.
Private0700 storage contains only two0600 files with fresh authentication/proof.
The owned UID/GID, readonly config/root, ephemeral data, dropped capabilities,
explicit loopback port and dedicated labelled network must pass existing guards
before readiness clients or the guarded scenario child can connect.

SIGINT/SIGTERM and deadlines settle bounded subprocesses before independent
ownership-checked cleanup. Overall PASS requires exact resource absence;
uncertain cleanup retains private recovery files and fails. No existing services,
ambient credentials, PostgreSQL, application configuration or endpoints are used.
The orchestrator's VM tests are not live proof: actual Redis7/ten-second expiry
and disposable cleanup still require a separately authorized real run.

### Calendar-date batch expiry

`isBatchExpired(expirationLabel, evaluationInstant)` is a pure policy helper.
Supply a real, canonical `YYYY-MM-DD` Gregorian label and a finite `Date` instant.
Four-digit proleptic Gregorian years include `0000`; malformed labels and
impossible dates are rejected rather than normalized.

A batch remains valid throughout its indicated date in `America/Santiago` and
expires only when the evaluation instant's local calendar date is later. The
helper uses explicit Gregorian/Latin-numbered ICU timezone data, not server
timezone, a fixed UTC offset, or a 24-hour duration. Clock changes may repeat
hours or skip midnight without changing this calendar-date rule.

The expiry predicate does not interpret stored timestamps or select stock.
`prepareEligibleBatches(batches, medicationId, evaluationInstant)` provides a pure
allocator-input projection for the confirmed calendar-date storage convention:
finite `Batch.expirationDate` values must encode a four-digit Gregorian date at
UTC midnight. Their UTC label is preserved, never shifted into Santiago's previous
date. Non-midnight, invalid and out-of-range timestamps are rejected, not repaired
or rewritten in the database.

The projection validates the evaluation instant even for empty input, medication
identities, and every relevant batch's ID, unique ID, safe nonnegative stock and
date encoding before filtering matching medication, positive stock and nonexpired
dates. Records belonging to other valid medication IDs are ignored without
examining their remaining fields. IDs are matched exactly, not trimmed or normalized.
Results preserve input order and clone dates; `allocateStock` handles chronological
ordering, ordinal-ID ties and insufficient-stock rejection. No stock is mutated.
The internal service composes this projection inside its locked transaction;
isolated runtime verification and application integration remain pending.

### Isolated PostgreSQL 15 ledger proof

For the real internal service baseline, run
`npm run test:pharmacy:dispensing:postgres --workspace=@nina/api`. It builds first
and selects a separate authenticated `pharmacy-dispensing` mode using the same
owned-resource lifecycle. A guarded child rechecks private proof/client paths,
datasource binding, exact resource labels/image/loopback mapping and sole network
membership before constructing real temporary Prisma clients. Direct and
transitive service imports bind only to that isolated generated client.

The baseline calls the actual compiled dispatch service for three deliveries,
the last of which completes the prescription, checks partial/full status across two items, exact stock/history and
the shortage reasons, and rejects an expired lot without mutation. It additionally proves exact replay after
terminal completion and rejects changed quantity/item/prescription keys, comparing
deterministic full-row snapshots of patients, medications, batches, prescriptions,
items, events, allocations and shortages after every call.

A fixture-only allocation trigger first checks that its transaction sees the
expected stock decrement, then raises `PHARMACY_PROOF_ROLLBACK_STOCK_VISIBLE`.
The actual service must propagate that marker and leave the complete snapshot
unchanged, with no failed event. Trigger/function cleanup runs in `finally`; their
absence and a successful retry using the same event ID prove recovery. The printed
baseline summary remains compatible with the shared runner and is emitted only
after these extra assertions pass.

The contention proof holds a real prescription or shared batch row lock while two
separate, single-connection clients call the actual service. It observes both
writer backend PID/start identities actively waiting in the expected `FOR UPDATE`
query, with blocker paths reaching the held backend (including soft queueing
through the peer). Only that observation releases the gate; polling is not timing
proof. Same-prescription requests cannot exceed pending quantity, and different
prescriptions cannot overdraw shared stock. Exact outcomes, recorded allocations,
stock, statuses and loser history are asserted. Observation has a three-second
deadline and monitor statements are bounded; fixture clients alone use a
15-second transaction timeout. Finally releases gates, settles launched work and
disconnects all clients. Concurrent identical requests also queue at the held
prescription row, then return identical recorded results with only one stock
decrement/event/allocation and terminal status. Different prescriptions sharing
one event UUID queue at the held batch after both absent replay lookups; stock is
sufficient for both requests. Exactly one native Prisma `P2002` rejection must
identify model `PrescriptionDispensing` and target `["id"]`. Only the winner's
delivery persists; the loser's stock decrement rolls back and its prescription,
items and history remain unchanged. Assertion/observer unit tests alone do not
prove database concurrency.
The suite does not expose an endpoint or use Redis.
Both existing modes remain available unchanged; never invoke the child directly
with an ambient datasource or bypass its runner-issued ownership checks.

Run `npm run test:pharmacy:postgres --workspace=@nina/api` with an already-cached
`postgres:15-alpine` image and local Docker. It reuses the owned-resource runner;
no arguments still selects the unchanged odontogram suite. Unknown arguments
fail before resource creation. No real or ambient database is used.

The pharmacy suite creates random database/user/password values, passes them in
an exclusive mode-0600 temporary env-file and uses SCRAM host authentication.
Passwords and the generated datasource are redacted from subprocess failures;
credentials never appear in argv or saved proof output. Temporary storage and
only exact inspected, labelled run-owned container/network IDs are cleaned up.
The dedicated bridge permits outbound traffic; the published host port is
loopback-only, data is tmpfs and image pulls remain disabled.

Predecessor migrations deploy first; synthetic ISSUED, DISPENSED and CANCELLED
prescriptions are snapshotted with quantities, stock and timestamps. After the
ledger migration, the snapshot must match and both ledger tables must be empty.
SQL scenarios check successful multiple events/default timestamps, four specific
FKs, zero/negative quantity checks, duplicate tuples, both tables' UPDATE/DELETE
triggers and referenced parents' DELETE/identity restrictions. Every rejection
checks its SQLSTATE/constraint (or exact trigger message) and unchanged history.
To prove the event-to-allocation FK separately from its masking append-only
trigger, only that trigger is disabled inside a rolled-back fixture transaction;
its restored guard is then checked again.

This proves migration constraints, not cross-medication/prescription matching,
expiry eligibility, service transactions, concurrency or administrator resistance.
The existing deterministic helper tests and offline Prisma checks remain useful;
run the isolated command before claiming live database proof.

## Training-account PostgreSQL proof command

Build the API before using this command so fixture preparation can load the
compiled password hasher. Help is inert; review the invocation before requesting
a separately authorized isolated run:

```sh
npm run build --workspace=@nina/api
npm run training-accounts:postgres --workspace=@nina/api -- --help
npm run training-accounts:postgres --workspace=@nina/api -- --run-isolated
```

Only the exact `--run-isolated` option starts the proof runtime. It uses the
cached PostgreSQL 15 image through the local Docker daemon, creates an isolated
synthetic-account fixture, and cleans up only resources its recovery checks
confirm as owned. Private proof credentials remain in private fixture artifacts;
command output is limited to fixed status and validated outcome booleans.
Incomplete proof or cleanup retains recovery evidence. The command does not
target an existing application database. Do not claim live proof unless the
separately authorized run completes with proof and owned cleanup both confirmed.
