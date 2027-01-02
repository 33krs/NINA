<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/logo-dark.svg">
    <img src="docs/images/logo.svg" alt="NINA" width="280">
  </picture>
</p>

<p align="center">
  <strong>A clinical record for nursing students to practise Chilean primary care.</strong><br>
  Made for Liceo Cristo Redentor, Los Álamos. Inspired by part of RAYEN. Simulated patients only.
</p>

<p align="center">
  <a href="https://github.com/33krs/NINA/actions/workflows/api-ci.yml"><img src="https://github.com/33krs/NINA/actions/workflows/api-ci.yml/badge.svg?branch=main" alt="API CI status"></a>
</p>

![A practice patient's record in NINA, with allergies, risk level and chronic conditions](docs/images/patient-record.png)

## About

NINA was born for the nursing students in 3ro and 4to medio (the last two years
of secondary school) at Liceo Cristo Redentor, in Los Álamos, Chile.

Chilean primary care keeps its clinical records in systems such as RAYEN.
Learning to use one takes practice, and practice should never happen on a real
person's record.

NINA takes **part of RAYEN as its inspiration** and turns it into a training
environment: a class gets its own primary-care record, running on its own
computers, filled with fictitious patients. It is not a copy of the whole system.
The interface is in Spanish and uses the terms of Chilean primary care (ficha,
RUN, GES, FONASA).

> [!IMPORTANT]
> NINA is an independent educational project, **not affiliated with or endorsed
> by RAYEN or its owners**. It is not for clinical use: never load data of real
> people. The clinical content of the practice patients has not been validated by
> a clinician.

## What students practise

| Area           | Includes                                                                                |
| -------------- | --------------------------------------------------------------------------------------- |
| Patients       | Search and intake, with or without a RUN; background, family and insurance              |
| Patient record | Conditions with ICD-10, GES and risk level; vital signs, health controls and encounters |
| Agenda         | Weekly appointments by professional, cancellations and a waiting list                   |
| Immunizations  | Vaccine records and the vaccination schedule                                            |
| Pharmacy       | Dispensing, stock by batch and expiry, orders, receptions, movements and reports        |
| Printing       | Patient records, dispatch slips and reports                                             |
| Accounts       | Administrator, instructor and student roles                                             |

Twenty [practice patients](docs/practice-patients.md) of every age group can be
loaded, with their families, histories, appointments and prescriptions.

## Screenshots

### Agenda

![Weekly agenda with appointments by professional](docs/images/agenda.png)

### Pharmacy

![Pharmacy stock by article, batch and expiry date](docs/images/pharmacy.png)

## Install with Docker (Windows)

To use NINA, not to change it. The only requirement is
[Docker Desktop](https://www.docker.com/products/docker-desktop/) with its
default WSL 2 engine: no Node.js, database or settings file.

1. Install Docker Desktop and open it.
2. Download this repository (**Code → Download ZIP**) and unzip it.
3. Double-click `nina-start.cmd`. The first time needs internet and takes several
   minutes. Windows asks to trust the certificate of `https://localhost:3001`:
   accept it.
4. Double-click `nina-account.cmd` to create the administrator, and sign in.

| To                      | Do                                                                                       |
| ----------------------- | ---------------------------------------------------------------------------------------- |
| Start                   | `nina-start.cmd`                                                                         |
| Stop                    | `nina-stop.cmd`                                                                          |
| Update                  | Unzip the new version and run its `nina-start.cmd`; the data stays                       |
| Load practice patients  | `docker compose -f compose.app.yml exec app nina seed`, after creating the administrator |
| Delete all data         | `docker compose -f compose.app.yml down -v` (cannot be undone)                           |
| Untrust the certificate | Open `certmgr.msc` and delete `localhost` from the trusted root authorities              |

If NINA no longer starts after a power cut or a forced shutdown during a **first**
start, delete all data as above and start again. Never delete an installation that
has data: save the output of `docker compose -f compose.app.yml logs app` and ask
for help.

The data and the keys live in Docker volumes of the `nina-app` project, not in
the folder. Only the computer itself reaches NINA: the one port published is
`127.0.0.1:3001`.

The same stack runs on Linux and macOS with
`docker compose -f compose.app.yml up -d --wait`; trusting the certificate is
[up to you](docs/development.md#trust-the-certificate).

## Built with

A TypeScript monorepo managed with Turborepo.

| Part            | What it is                                                                   |
| --------------- | ---------------------------------------------------------------------------- |
| `apps/api`      | NestJS and Prisma on PostgreSQL and Redis. It also serves the app over HTTPS |
| `apps/frontend` | Next.js and React, built as static files                                     |
| `packages/`     | Shared UI and lint and TypeScript settings                                   |

## Documentation

- [Development](docs/development.md): run from source, verify a change,
  troubleshooting
- [API README](apps/api/README.md): routes, access rules and the history of each
  decision
- [`docs/`](docs/): one document per feature, with the rules and the assumptions

## License

NINA's code is released under the [MIT License](LICENSE). The diagnosis
catalogue comes from a third party and keeps its own source and terms: see
[encounter diagnoses](docs/encounter-diagnosis.md).
