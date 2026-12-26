# Institutional calendar

The days the institution does not work, as in RAYEN's "Calendario Institucional" (pharmacy manual v15.0.0.2, pages 64 to 68). Pharmacy reads it to set the next date of a delivery.

## Blocks

A block names a day, a type, a free text reason of up to 200 characters, who blocked it and when. There is one block in force per day.

| Type       | Label            | Effect                                               |
| ---------- | ---------------- | ---------------------------------------------------- |
| `GENERAL`  | Bloqueo general  | A calculated next dispatch date avoids the day       |
| `PHARMACY` | Bloqueo farmacia | A calculated next dispatch date avoids the day       |
| `AGENDA`   | Bloqueo agenda   | Recorded and shown; it does not yet close the agenda |

Only today and later days can be blocked or unblocked. Unblocking keeps the row, with who did it and when.

## Endpoints

| Endpoint                                          | Roles                 | Does                                       |
| ------------------------------------------------- | --------------------- | ------------------------------------------ |
| `GET /institutional-calendar?from=&to=`           | every clinical role   | The blocks and deliveries of up to 93 days |
| `POST /institutional-calendar/blocks`             | `ADMIN`, `INSTRUCTOR` | Blocks a day: `{ day, type, reason }`      |
| `POST /institutional-calendar/blocks/:id/removal` | `ADMIN`, `INSTRUCTOR` | Unblocks it                                |

The read answers `{ blocks, deliveries }`; `deliveries` counts, per day from today on, the issued prescriptions whose next delivery falls on it; an overdue one is not counted on its past day.

| Refusal                                       | Answer                         |
| --------------------------------------------- | ------------------------------ |
| A past day to block, or a wrong body or range | 400 `VALIDATION_FAILED`        |
| The day is already blocked                    | 409 `CALENDAR_DAY_BLOCKED`     |
| A past day to unblock                         | 409 `CALENDAR_DAY_PAST`        |
| No block in force with that id                | 404 `CALENDAR_BLOCK_NOT_FOUND` |

## The next dispatch date

The calculated date (30 days after the dispatch) that falls on a `GENERAL` or `PHARMACY` block moves to the previous day that is not blocked, always after today. With every day until it blocked, it stays. The delivery still covers 30 days.

Blocking a day changes no date already stored. A date pharmacy chooses by hand is respected; `dispatch-options` lists the closed days in `nextDispatch.closed` and the dispatch form warns of one.

## Assumptions

The manual does not say these:

- A weekend counts only if someone blocked it.
- Writing is for `ADMIN` and `INSTRUCTOR`.
- The reason is free text; RAYEN offers a list the manual does not show.
