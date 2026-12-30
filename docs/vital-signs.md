# Vital signs

Structured vital signs for simulated patients. Each request records one
reading: a set of measurements taken at one moment, optionally during an
encounter. Readings are never edited or deleted; to correct a value, record a
new reading.

> **The ranges below are assumptions.** They were chosen as placeholders for a
> training system and have **not** been confirmed by a clinical criterion. The
> alert thresholds are adult values; children have different ones. Confirm or
> replace them in `apps/api/src/modules/vital-signs/vital-signs-rules.ts`
> before relying on them.

## Endpoints

Both routes accept every clinical role (`ADMIN`, `INSTRUCTOR`, `STUDENT`) and
only simulated patients: a real or missing patient answers
`404 PATIENT_NOT_FOUND`. Responses use the standard envelope.

### `POST /patients/:patientId/vital-signs`

Every field is optional, but the body must carry at least one sign.

| Field | Unit | Type | Plausible range (assumption) |
|---|---|---|---|
| `weightKg` | kg | number, up to 2 decimals | 0.3 – 350 |
| `heightCm` | cm | number, up to 1 decimal | 20 – 250 |
| `headCircumferenceCm` | cm | number, up to 1 decimal | 20 – 65 |
| `systolicMmHg` | mmHg | integer | 50 – 300 |
| `diastolicMmHg` | mmHg | integer | 20 – 200 |
| `heartRateBpm` | beats/min | integer | 20 – 300 |
| `respiratoryRatePerMin` | breaths/min | integer | 4 – 80 |
| `temperatureC` | °C | number, up to 1 decimal | 30 – 45 |
| `temperatureSite` | | `AXILLARY`, `RECTAL`, `ORAL` or `TYMPANIC` | |
| `oxygenSaturationPct` | % | integer | 50 – 100 |
| `capillaryGlucoseMgDl` | mg/dL | integer | 10 – 1000 |
| `waistCm` | cm | number, up to 1 decimal | 40 – 200 |
| `painScale` | | integer | 0 – 10 |
| `encounterId` | | UUID | |

`painScale` is what the patient answers from 0 (no pain) to 10. **0 is a value,
not an empty field:** `null` means that nobody asked. The head circumference,
the waist and the pain raise no alert.

The patient sheet asks for `headCircumferenceCm` while the patient is **under
3 years old** (assumption); the API takes it at any age and checks only the
range. While a reading is written, the sheet shows the BMI that its weight and
height give ("IMC (calculado)"), rounded as below. There is no nutritional
classification of it: that depends on the age.

Rules across fields:

- Blood pressure goes as a pair, and `systolicMmHg` must be greater than
  `diastolicMmHg`.
- `temperatureC` and `temperatureSite` go together.
- `encounterId`, when given, must be an encounter of the same patient
  (`404 ENCOUNTER_NOT_FOUND` otherwise) that is not completed
  (`409 ENCOUNTER_COMPLETED`).

A value outside its range, a wrong type, too many decimals, an unknown field or
a broken rule answers `400 VALIDATION_FAILED` with one `details` entry per
field. Success answers `201` with the stored reading.

### `GET /patients/:patientId/vital-signs?page=N`

Readings of the patient, newest first, 20 per page, with `meta`
(`total`, `page`, `pageSize`).

## The reading

Each reading carries the stored fields (`id`, `patientId`, `encounterId`,
`recordedById`, `recordedAt` and every sign, `null` when not measured) plus two
derived values that are never stored:

- `bmi`: weight over height squared, rounded to one decimal; `null` unless both
  were measured in that reading.
- `alerts`: the alert codes the reading raises. An alert never blocks the
  reading; it only flags it.

| Alert | Fires when (assumption, adult values) |
|---|---|
| `HIGH_BLOOD_PRESSURE` | systolic ≥ 140 or diastolic ≥ 90 |
| `LOW_BLOOD_PRESSURE` | systolic < 90 |
| `TACHYCARDIA` | heart rate > 100 |
| `BRADYCARDIA` | heart rate < 50 |
| `TACHYPNEA` | respiratory rate > 24 |
| `BRADYPNEA` | respiratory rate < 10 |
| `FEVER` | temperature ≥ 38.0 |
| `HYPOTHERMIA` | temperature < 35.0 |
| `LOW_OXYGEN_SATURATION` | saturation < 90 |
| `HYPOGLYCEMIA` | capillary glucose < 70 |
| `HYPERGLYCEMIA` | capillary glucose ≥ 200 |

## Storage

Migration `20261215120000_vital_signs_reading` adds the `VitalSignsReading`
table and the `TemperatureSite` enum; it changes nothing that exists. The
database itself refuses a reading of a real patient: a composite foreign key to
`Patient(id, isSimulated)` plus a `CHECK` that `patientSimulated` is true.
While a reading is linked to an encounter, the encounter row is held with
`FOR SHARE`, so it cannot become completed between the check and the insert.

Migration `20261231210000_clinical_care` adds `waistCm` and `painScale`. The
readings taken before it have neither.

Migration `20261231241000_head_circumference` adds `headCircumferenceCm`, with
the same effect on earlier readings.

Not covered yet: a preparation step before the encounter, growth percentiles and
clinical forms.
