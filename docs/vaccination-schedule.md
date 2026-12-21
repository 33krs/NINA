# Vaccination schedule

The patient sheet shows which doses of a **practice subset of Chile's national immunization calendar** (PNI) are done, due, overdue or upcoming, from birth to 36 months. It is NINA's own training structure: it claims no conformance with the real PNI and nothing is sent anywhere.

## Ages are counted from birth

A premature infant in stable condition is vaccinated at the **chronological** age, the same as one born at term: the schedule is not corrected for prematurity. That is what the Australian Immunisation Handbook, the Canadian Immunization Guide, Safer Care Victoria and the 2020 review of Revista Médica Clínica Las Condes say, and vaccinating by corrected age is the usual cause of a premature infant's delayed doses. The [corrected age](patient-gestational-age.md) stays a display for follow-up of development and plays no part in this calendar.

Prematurity does matter in one place: it adds a dose (see the table). The birth weight matters in another: it can defer the BCG (see below).

## The calendar

**Assumption** (a practice subset, from a secondary source): the doses and ages come from a news article of 2026-01-13 (13.cl, "Calendario de vacunación 2026") and the Minsal press release of 2026-08-27 about the pneumococcal vaccine. The official pages (`vacunas.minsal.cl`, ChileAtiende) could not be read when this was written, so check them before relying on a dose. The codes are NINA's own.

| Code         | Vaccine                    | Doses, in months from birth  |
| ------------ | -------------------------- | ---------------------------- |
| `BCG`        | BCG                        | 0                            |
| `HEPB`       | Hepatitis B                | 0                            |
| `HEXAVALENT` | Hexavalente                | 2, 4, 6, 18                  |
| `PCV`        | Neumocócica conjugada      | 2, 4, 12, and 6 if premature |
| `MENB`       | Meningocócica B            | 2, 4, 18                     |
| `MENACWY`    | Meningocócica tetravalente | 12                           |
| `MMR`        | Tres Vírica                | 12, 36                       |
| `HEPA`       | Hepatitis A                | 18                           |
| `VARICELLA`  | Varicela                   | 18, 36                       |

- The pneumococcal product (PCV13, replaced by PCV20 from 2026-09-01) does not change the schedule, so one code covers both.
- **Premature** is fewer than 37 completed weeks of gestation, as in [patient gestational age](patient-gestational-age.md). **Assumption:** the source says only "si el bebé fue prematuro, recibe también un refuerzo de la Neumocócica" at 6 months, without a definition by weeks or weight. A patient without a recorded gestational age gets the calendar of a patient born at term. For a premature patient the pneumococcal dose at 12 months is the fourth.
- The calendar ends at 36 months. A patient of **6 years or more** gets no doses (`applies: false`): the next doses are given by school grade, whose age the sources do not state, and an adult would otherwise read as overdue for every infant dose.

## Which registration covers which dose

Immunizations are registered with a free-text `vaccineCode` (see the API README), and that does not change. A registration counts for the calendar when its code, trimmed and upper-cased, is one of the codes above (`bcg`, `Hexavalent`).

The Nth earliest registration of a code (by `dateAdministered`) covers the Nth dose of that code in the patient's calendar. A registration of another code (`practice-vaccine`, say) and the registrations beyond the doses of the calendar are ignored. A dose given before its due date still counts: the calendar does not judge intervals or minimum ages.

## Status of a dose

The **due date** is the date of birth plus the age in months; a month ends on the last day of a shorter one (born on January 31, the 2-month dose is due on March 31, and born on December 31, on February 28). Today is the calendar day in Chile (`America/Santiago`).

- `DONE`: a registration covers it; `administeredOn` is its day.
- `UPCOMING`: before the due date.
- `DUE`: from the due date.
- `OVERDUE`: from one month after the due date. **Assumption:** the PNI states ages, not windows.
- `DEFERRED`: the dose waits for a condition the calendar cannot see. Today only the BCG of a patient who weighed under 2000 g at birth (next section).
- `LAPSED`: the window of the dose closed and it is no longer given, so it is not a gap to catch up. Today only the hepatitis B at birth, after its 7 days (see "The hepatitis B at birth").

## The BCG and the birth weight

The Norma Técnica N° 218 (Minsal, 2021) gives the BCG to a "RN ≥2000 g de peso, antes de egresar de la maternidad", lists "RN con menos de 2.000 g de peso, (al alcanzar este peso se debe vacunar)" among its contraindications, and puts the "menores de un año no vacunados al nacer" in its target population (Tabla III-15: "BCG: RN con peso ≥ 2000 g"). So a newborn under 2000 g is not vaccinated at birth, but when that weight is reached. NINA records only the [birth weight](patient-birth-weight.md), not the weight today, so it cannot say when that is: it would call the dose overdue while the baby is simply still too small.

The BCG dose of a patient is `DEFERRED` when **all** of these hold:

- the recorded birth weight is under 2000 g (exactly 2000 g is not deferred, and a patient without a recorded weight keeps the usual statuses);
- no BCG is registered for them (a registered BCG is `DONE`, whatever the weight and the age);
- they are under a year old. **Assumption:** the norm names the unvaccinated "menores de un año", so the deferral ends on the first birthday (a month ends on the last day of a shorter one) and the dose then follows the usual rules, overdue as before. The norm says nothing else about a late BCG, and the contacts of tuberculosis under 5 years are not modeled.

Only the BCG changes: every other dose and field of the answer is the one of a patient of usual weight, and `dueOn` stays the date of birth. A premature patient under 2000 g gets both the deferred BCG and the extra pneumococcal dose.

## The hepatitis B at birth

The weight does **not** change it, on purpose. Tabla III-15 says that a newborn under 2000 g who is medically stable gets it "bajo criterio médico, dentro de las 24 horas", and only an unstable one waits for "peso > 2000 gramos" and stabilization: a clinical state NINA does not record.

What the norm does set is a time limit. It says a hospitalized newborn "podrá recibir la vacuna hasta los 7 días post nacimiento. Pasado los 7 días deberá continuar con esquema de vacunación hexavalente a los 2, 4, 6 y 18 meses", and after an out-of-hospital birth the dose is given "dentro de las 72 horas siguientes al nacimiento", otherwise the schedule starts "a los 2, 4, 6 y 18 meses". So the hepatitis B dose at birth (`HEPB`, dose 1) is `LAPSED`, not `OVERDUE`, when **all** of these hold:

- no hepatitis B is registered for them (a registered one is `DONE`, whatever the day it was given or the patient's age);
- more than 7 days have passed since the date of birth (on the 7th day it is still `DUE`; the day count is whole days, so a month end or a leap day does not move it). **Assumption:** NINA does not know whether the birth was in a hospital, so it uses the longest window the norm gives, 7 days. A birth outside a hospital (72 hours) or a healthy newborn (24 hours) reads `DUE` longer than the norm says.

The weight and the gestational age play no part in the window, and only this dose changes: the hexavalent at 2, 4, 6 and 18 months already carries the hepatitis B and keeps its usual statuses, as does every other dose and field of the answer. A `LAPSED` dose is neither pending nor a gap: the sheet does not count it in its summary.

## The endpoint

`GET /patients/:patientId/vaccination-schedule`, open to every clinical role, answers

```json
{
  "data": {
    "applies": true,
    "premature": false,
    "doses": [
      {
        "code": "HEXAVALENT",
        "name": "Hexavalente",
        "dose": 1,
        "ageMonths": 2,
        "dueOn": "2026-03-15",
        "status": "DONE",
        "administeredOn": "2026-03-20"
      }
    ]
  }
}
```

`status` is one of `DONE`, `UPCOMING`, `DUE`, `OVERDUE`, `DEFERRED` and `LAPSED`, in age order (and within an age, in the order of the table). A real or missing patient answers 404 `PATIENT_NOT_FOUND` and an `id` that is not a UUID answers 400. Nothing is stored: the calendar is computed on every read from the date of birth, the gestational age and the registrations, which are read in one repeatable-read snapshot. A passive patient can be read, like its immunizations, and the read takes no lock.

## In the app

The sheet shows a "Calendario de vacunación" block under the immunizations while the calendar applies. A line sums it up ("Al día", or how many doses are overdue and due) and names the next dose; a note says that the ages count from birth, also for a premature patient, and mentions its extra dose; each dose is listed with its vaccine, dose number, age and status, with the day it was given or was due.

**Not modeled:** the doses given by school grade, campaigns (influenza, COVID-19), the maternal conditions of the BCG and hepatitis B doses (a mother with hepatitis B surface antigen follows 0-2-4-6), the weight today (so when a deferred BCG becomes due), whether the birth was in a hospital (the 72 hours and the 24 hours of the hepatitis B), a BCG of a child of one year or more, contraindications and minimum intervals, a form to register a dose, a catalog on the registration endpoints, and any change to the RNI payload.
