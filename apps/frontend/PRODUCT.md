# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Nursing students working at a PC during a class. Instructors and
administrators use the same application (roles `ADMIN`, `INSTRUCTOR`,
`STUDENT`).

## Product Purpose

A training simulation of RAYEN, the clinical record system of Chilean primary
care. Students practise the record work (patients, agenda, encounters, vital
signs, health controls, immunizations and pharmacy) with simulated patients
only.

## Positioning

Primary-care record practice that runs on the class computer, with no real
patient anywhere in it.

## Operating Context

- Used in class, on a PC with keyboard and mouse.
- Installed on Windows with Docker and opened at `https://localhost:3001`; it
  works without internet once installed.
- Prescriptions and reports are printed from the browser.
- The interface is in neutral Spanish and uses the terms of Chilean primary
  care (ficha, RUN, GES, FONASA).

## Capabilities and Constraints

- Screens: sign-in, patients (search, intake form, patient record), agenda,
  pharmacy, accounts and `/practice`.
- A passive patient's record is read-only.
- The frontend is a static export served by the API: no remote fonts, images or
  scripts at run time.

## Brand Commitments

- Name: NINA. There is no logo or other brand asset.
- The visual identity is to be replaced. Busy screens may be reorganised.
  Functions and interface texts stay.

## Evidence on Hand

Demo data with simulated patients (`nina seed --anchor <Monday>`). There are no
photographs, testimonials or institutional logos, and none are to be invented.

## Product Principles

1. The design serves the functions and texts that exist.
2. Everything shown is practice data; nothing may read as a real person's
   record.
3. It has to work on a class computer with no internet.

## Accessibility & Inclusion

AA contrast, visible keyboard focus and reduced motion respected.

## Brand commitments

- Conventional clinical-software look (user choice, 2026-12-28): white surfaces, one blue for actions, state colours only where they carry clinical meaning.
- A patient's record stays on one page with every section reachable by scrolling; no tabs between sections.
