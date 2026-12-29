---
version: 1
slug: "src-app-app-patients-patient-sheet-tsx"
primary_target: "src/app/app/patients/patient-sheet.tsx"
related_targets: []
---

# Direction contract: NINA screens

THESIS: A conventional clinical record that nursing students can read at a glance: the whole record is one page, and a menu on the left takes them to each section. No tabs.
OWN-WORLD: White cards on a near-white page (#f8fafc), near-black ink (#111827), one blue (#2563eb) for what can be pressed or where you are, red and amber only for clinical state. Inter, self-hosted.
STORY: Who the patient is and what must not be missed stays on screen while the student scrolls through the record.
FIRST VIEWPORT: Left sidebar with NINA, the four areas, "En esta ficha" with the record's sections and their counts, and the signed-in user; a pinned patient header (name, identification, age, sex, insurance, allergies, risk, one action); sections stacked below.
FORM: Operate. Chosen by the user from the decision round (seed:15c47649fcf15a36, safer re-roll, card "one-index"), with their words: like the usual one, but everything on one page, without switching tabs.
FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
