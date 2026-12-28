# Professionals

Who attends in the center. They are fictitious and separate from the accounts: an account signs in and records, a professional has an agenda.

## Endpoints

| Route                      | Role                  | Result                                                            |
| -------------------------- | --------------------- | ----------------------------------------------------------------- |
| `GET /professionals`       | Any clinical role     | All of them, by name, inactive ones included.                     |
| `POST /professionals`      | `ADMIN`, `INSTRUCTOR` | Creates `{ "name", "profession", "specialty"? }`, active.         |
| `PATCH /professionals/:id` | `ADMIN`, `INSTRUCTOR` | Changes any of those or `isActive`. Only `specialty` may be null. |

`profession` is one of `PHYSICIAN`, `NURSE`, `MIDWIFE`, `DENTIST`, `PSYCHOLOGIST`, `NUTRITIONIST`, `PHYSIOTHERAPIST`, `SOCIAL_WORKER`, `TECHNICIAN` or `OTHER`. A professional that does not exist answers 404 `PROFESSIONAL_NOT_FOUND`.

None is deleted. An inactive one keeps their appointments, which can still be listed and cancelled, and takes no new appointment, encounter or waiting patient (404 `PROFESSIONAL_NOT_FOUND`). A deactivation waits for the writes in flight.

## Agenda

- Each professional has one live appointment per slot; two professionals can have one at the same time. The unique index over `(professionalId, startTime, endTime)` decides.
- The agenda shows a week, Monday to Sunday, by hour. It opens on the current one with "Todos los profesionales" and every appointment; choosing one professional shows theirs and their waitlist. "Ir al día" opens the week of any day.
- One request reads at most 1000 appointments: a week of everyone past that does not load.
- A reservation asks who attends and for whom. A patient who already has an appointment at that time is told, not refused.
- The grid offers slots from 08:00 to 18:00. An appointment made through the API at another time is shown with its hours, in its slot or under "Otro horario".
- "Administrar profesionales" is offered to administrators and instructors.

## Who recorded an encounter

`Encounter.professionalId` is the professional of the appointment. `Encounter.recordedById` is the account that recorded the encounter. It is null for the encounters recorded before it was kept: the professional of an appointment never proved who wrote.

## Migration

`20261231220000_professionals` creates a professional for every account that an appointment, an encounter or a waitlist names, **with the same id**, so no row is rewritten: only the foreign keys change. Its name is the username and its profession is `OTHER`: edit them in the agenda. Its rollback is written in the migration file, in one transaction that also removes its row of `_prisma_migrations`; it works only while every professional has an account of the same id.

The seed brings its own professionals. A database seeded with the old `--professional` option holds other ids, so a new run is refused as overlapping: seed an empty database.
