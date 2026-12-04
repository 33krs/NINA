# Real browser simulation proof
Branch: test/simulation-real-browser; delivery: ask-on-risk; runner: isolated PostgreSQL runner and browser checks.

## Specs
- S1: "convertir la prueba real del flujo de práctica en un test reproducible y aislado"; use synthetic data and owned local resources.

## Tasks
- [ ] T1 (S1): inline — implement opt-in real browser, API and PostgreSQL proof; verify cleanup and existing suites; independent verification required (security and process lifecycle).

## Log
- L1: "bien, continuemos con tu recomendacio"
- Existing frontend browser test mocks the API; existing PostgreSQL runner owns isolated resources. Baseline main 5ef97d1.
- Added unintegrated local HTTPS origin syntax helper and RED/GREEN tests; 22 frontend script tests pass. Independent recheck passed canonicalization corrections. Text validation alone does not prove loopback resolution or service ownership. Real browser/API/PostgreSQL integration remains pending.
- Step 1 partial: added explicit --suite=simulation-real parser and CLI fail-closed stub before resource creation; RED/GREEN and CLI regression pass. Runner suite 41 tests pass. Independent recheck found CLI guard covered; option remains unimplemented and cannot run a real scenario. Existing invalid-argument help text now lists the option.

- Resumed implementation after user confirmation; runner and browser integration remain incomplete.

- Added synthetic student/patient fixture generator, currently not connected to the runner. RED missing module, GREEN 1/1; independent fixture review found no blocker; runner suite passed 41/41 outside sandbox. Real API/browser integration remains incomplete.

- PostgreSQL-only checkpoint: --suite=simulation-postgres creates an owned SCRAM PostgreSQL 15 container, applies all migrations, writes and verifies synthetic fixtures and stored password hash, and removes owned resources. Live proof passed; fixture and runner tests passed 44/44. Independent review found no blocker. The browser/API integration and native review are pending; review STATUS requires a provider-bound untracked selection.

- Real-browser checkpoint: Chromium used the real local HTTPS API with the owned PostgreSQL 15.19 instance. Verified registration, isolated audit, renewal, logout and cleanup, including SIGTERM during Chromium startup. Runner/API script regressions 71/71, frontend script regressions 22/22, mock Chromium flow passed. Independent verifier confirmed the bounded Docker inspection inherits the browser process group after correction. Native review pending.
