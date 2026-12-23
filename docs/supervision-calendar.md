# Health supervision calendar

The patient sheet shows which **health supervision controls** of the Norma Técnica N° 218 (Minsal, 2021, "Norma Técnica para la Supervisión de Salud Integral de Niños y Niñas de 0 a 9 años en la Atención Primaria de Salud") correspond to the age of a patient under 10, and which come next. Which controls were done is recorded through the [health controls](health-controls.md) engine, and the calendar says which are done and which have no record.

## The controls

Figura III-3 of the norm lists the controls by age, and chapter 3.2 gives each one a **period**: an "Ideal" one and, for most, a "Tardío" one, written as months and days from birth. NINA keeps the 19 controls and consultations that have a period, with the names of the figure:

| Code                         | Control                                                        | Ideal period                                                           | Late period                         |
| ---------------------------- | -------------------------------------------------------------- | ---------------------------------------------------------------------- | ----------------------------------- |
| `CONTROL_DYAD`               | Control de salud de la díada                                   | Antes de los 10 días de vida                                           | Entre 11 a 28 días de vida          |
| `CONTROL_1M`                 | Control de salud infantil del primer mes                       | 28 días a 1 mes 5 días                                                 | 1 mes 6 días a 1 mes 20 días        |
| `CONTROL_2M`                 | Control de salud infantil de los 2 meses                       | 1 mes 21 días - 2 meses 10 días                                        | 2 meses 11 días - 2 meses 20 días   |
| `CONTROL_3M`                 | Control de salud infantil de los 3 meses                       | 2 mes 21 días - 3 meses 10 días                                        | 3 meses 11 días - 3 meses 20 días   |
| `CONTROL_4M`                 | Control de salud infantil de los 4 meses                       | 3 mes 21 días - 4 meses 10 días                                        | 4 meses 11 días - 4 meses 29 días   |
| `NUTRITION_5M`               | Consulta nutricional de los 5 meses                            | 5 meses a 5 meses 29 días                                              | none                                |
| `CONTROL_6M`                 | Control de salud infantil de los 6 meses                       | 5 meses 21 días - 6 meses 10 días                                      | 6 meses 11 días - 7 meses 20 días   |
| `CONTROL_8M`                 | Control de salud infantil de los 8 meses + evaluación del DSM  | 7 meses 21 días - 8 meses 10 días                                      | 8 meses 11 días - 11 meses 20 días  |
| `CONTROL_12M`                | Control de salud infantil de los 12 meses                      | 11 meses 21 días - 12 meses 29 días                                    | 13 meses - 17 meses 20 días         |
| `CONTROL_18M`                | Control de salud infantil de los 18 meses + evaluación del DSM | 17 meses 21 días - 18 meses 29 días                                    | 19 meses - 23 meses 20 días         |
| `CONTROL_2Y`                 | Control de salud infantil de los 2 años                        | 23 meses 21 días - 24 meses 20 días                                    | 24 meses 21 días - 35 meses 20 días |
| `CONTROL_3Y`                 | Control de salud infantil de los 3 años + evaluación del DSM   | 35 meses 21 días - 36 meses 20 días                                    | 36 meses 21 días - 47 meses 20 días |
| `NUTRITION_3Y6M`             | Consulta nutricional de los 3 años y 6 meses                   | 42 a 47 meses (3 años 6 meses - 3 años 11 meses y 29 días)             | none                                |
| `CONTROL_4Y`                 | Control de salud infantil de los 4 años                        | 47 meses 21 días - 48 meses 20 días                                    | 48 meses 21 días - 60 meses 29 días |
| `CONTROL_5Y` to `CONTROL_9Y` | Control de salud infantil de los 5, 6, 7, 8 and 9 años         | "5 años - 5 años 11 meses 29 días", and the same for each year up to 9 | none                                |

A bound "M meses D días" is the date of birth plus M months (ending on the last day of a shorter month, as in the [vaccination calendar](vaccination-schedule.md)) plus D days, and both ends of a period are included. The periods count from birth, also for a premature patient.

## States

A control with no record is placed against its periods:

- `UPCOMING`: before its period.
- `IN_PERIOD`: in the ideal period, or in the only period when the norm gives one.
- `LATE`: in the "Tardío" period.
- `NOT_RECORDED`: its periods are over and there is no record. NINA only knows what was recorded, so this does not say the control was not done.

A control with a record is `DONE`, whatever today is, with the day it was done (`performedOn`) and a `timing`: `IDEAL` when it was done up to the last day of its ideal period, `LATE` after it.

**Assumptions:**

- The late period starts the day after the ideal one ends. The norm writes some bounds as if every month had 30 days ("12 meses 29 días" then "13 meses"), so on some dates a day would belong to neither period; this keeps the periods contiguous.
- The dyad control is "antes de los 10 días de vida" and the late one "entre 11 a 28 días": the 10th day belongs to neither in the text. NINA counts days 0 to 9 as the ideal period and the 10th day onwards as late.
- The calendar stops applying the day after the last period of the norm, 9 years 11 months 29 days; from then on it answers `applies: false` and no controls.

## Left out

The norm gives no period for these, so they are not in the calendar: the oral health controls with a risk approach (CERO, done by dentistry in another program), the breastfeeding consultations (on demand), and the extra controls ("cada niño o niña puede tener más controles y consultas según sus necesidades de salud"). The different follow-up of premature newborns (their controls and corrected age) is not modeled either.

## Recording a control

A control is recorded as a record of the health control `supervision-control` (version 1, offered from birth to 9 full years): `POST /patients/:patientId/health-controls` with

```json
{
  "definitionId": "supervision-control",
  "answers": {
    "control": "CONTROL_2M",
    "performedOn": "2026-03-09",
    "notes": "optional"
  }
}
```

`control` is one of the codes above and `performedOn` the day it was done. The engine refuses with 400 `VALIDATION_FAILED`, on the field `answers.performedOn`, a day in the future and a day outside the periods of that control: from the first day of its ideal period to the last day of its late one, or of the ideal one when the norm gives no late period. **Assumption:** a control done outside every period of its own is another control, so it is not recorded as that one; the norm does not say what to do with it.

Records are only added. When a control has several records the last recorded one counts (a correction is a new record) and the others stay stored. Only a record of the patient, of this health control, with a known code and a real day counts; anything else stored under it is ignored.

## The endpoint

`GET /patients/:patientId/supervision-calendar`, open to every clinical role, answers

```json
{
  "data": {
    "applies": true,
    "controls": [
      {
        "code": "CONTROL_2M",
        "name": "Control de salud infantil de los 2 meses",
        "kind": "CONTROL",
        "periodFrom": "2026-03-08",
        "periodTo": "2026-03-25",
        "lateTo": "2026-04-04",
        "status": "IN_PERIOD",
        "performedOn": null,
        "timing": null
      }
    ]
  }
}
```

`kind` is `CONTROL` or `NUTRITION` (a nutritional consultation). `periodFrom` and `periodTo` are the first and last day of the ideal period, and `lateTo` the last day of the late one, or `null` when the norm gives none. `performedOn` and `timing` are `null` unless the control is `DONE`. A real or missing patient answers 404 `PATIENT_NOT_FOUND` and an `id` that is not a UUID answers 400. Nothing is stored by this read: the calendar is computed on every read from the date of birth and the supervision control records, and today is the calendar day in Chile (`America/Santiago`). A passive patient can be read, and the read takes no lock.

## In the app

The sheet shows a "Calendario de controles de salud" block under the vaccination calendar while the calendar applies. A line says what corresponds now ("Corresponde ahora: ..."), what is in its late period, and the next control ("Ningún control pendiente ahora" when none is pending); a note says that the periods count from birth and that a control figures as done when its day is recorded. The list shows the controls in their ideal or late period and the next three, each with the days of its period and a "Registrar" button. Two lists apart, closed at first, hold the controls done ("2 controles hechos", each with its day and whether it was in its ideal period) and the controls whose periods are over with no record ("3 controles de edades anteriores sin registro", also with "Registrar"). "Registrar" opens the form of the health control `supervision-control` with that control chosen, says the days it accepts and, once saved, refreshes the calendar. A passive patient shows no "Registrar", nor does a patient who is not offered the health control `supervision-control`: it is offered up to 9 full years of age, while the calendar runs to 9 years 11 months 29 days, so in the last days of that period the control cannot be recorded. A control already done has no button: a correction is a new record, made with "Registrar control de salud".

**Not modeled yet:** the CERO controls, the follow-up of premature newborns, and the breastfeeding consultations.
