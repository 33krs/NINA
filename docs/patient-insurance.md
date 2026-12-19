# Patient health insurance (previsión)

RAYEN's admission requires a patient's _Previsión_. NINA records it with two fields.

| Field             | Values                                                                               |
| ----------------- | ------------------------------------------------------------------------------------ |
| `healthInsurance` | `FONASA`, `ISAPRE`, `CAPREDENA`, `DIPRECA`, `NONE` (no insurance, a private patient) |
| `fonasaTier`      | `A`, `B`, `C`, `D`: FONASA's income tier                                             |

**Assumption:** this list of values. The RAYEN admission manual names the field but does not list its values; these come from FONASA's public classification.

## Rules

- **Creating a patient requires `healthInsurance`.** A missing or `null` value answers 400 `VALIDATION_FAILED`.
- **The tier goes exactly with FONASA.** A FONASA patient needs a `fonasaTier`; any other previsión must not send one. Each case answers 400 with one detail on `fonasaTier`.
- **The previsión can be changed** with `PATCH /patients/:id`, never cleared: `null` is refused for both fields.
  - A `fonasaTier` travels only together with `healthInsurance`. A tier sent alone answers 400, so a tier is never checked against a stored previsión that a concurrent edit could change.
  - Changing to anything but FONASA clears the tier.
  - An edit that does not mention the previsión leaves it as it is.
  - A passive patient answers 409 `PATIENT_PASSIVE`, like every other edit (docs/patient-status.md).
- **Patients created before this change** have no previsión recorded (`null` in both fields) until someone sets it. The application shows them as "Sin registrar".

## In the application

- **The create form** asks for the "Previsión" and, only when FONASA is chosen, the "Tramo de FONASA". A tier left chosen after switching to another previsión is not sent.
- **The patient sheet** shows a "Previsión" row: "FONASA tramo B", "ISAPRE", "Sin previsión (particular)", or "Sin registrar".
- **The seed** gives every simulated patient a previsión by position, so every other seeded value stays as before. **Assumption:** the mix (most patients in FONASA, about one in six in an ISAPRE, every value present once a run seeds 16 patients or more). Patients a seed run already wrote before this change keep no previsión: a repeated run writes nothing new.

**Not modeled:** RAYEN's _Fecha de Vigencia_, _Tipo de Beneficiario_, _Clasificación Beneficiario_ and the admission alerts (PRAIS, Chile Crece Contigo and others), and any effect of the previsión on billing or GES. RAYEN has them, but the manuals give no rules for them.

## Storage

**`Patient_fonasaTier_check`** enforces the pairing in the database: a tier exactly when the previsión is FONASA, and neither when no previsión is recorded. It uses `IS NOT DISTINCT FROM` because a `CHECK` that evaluates to `NULL` passes, and a plain `=` would let a tier in next to a null previsión.

The migration `20261219120000_patient_health_insurance` changes no existing row: both columns are nullable and start empty.
