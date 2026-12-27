# Patient identification and sex

RAYEN's admission identifies a patient in one of three ways, and NINA follows it.

| `identificationType` | RAYEN | Identified by |
|---|---|---|
| `RUN` | Normal | `rut` |
| `NEWBORN_NO_RUN` | RN sin RUN | `motherId`: the mother, another simulated patient; or `motherName` + `motherRut` when she is not a patient |
| `FOREIGN_NO_RUN` | Extranjero sin RUN | `foreignDocumentNumber` + `foreignDocumentCountry` |

**Assumptions:** identifying a newborn by the mother, and a foreigner by a document number with its country, are NINA's reading of the manual. The RAYEN manuals name the three types but do not list their fields.

## Rules

- **Each type has its own identifier and nothing else.** A `RUN` patient has a `rut`, no mother and no foreign document. The other two types have no `rut`.
- **`identificationType` defaults to `RUN`.** A client that sends only a `rut`, as every client did before, still creates a RUN patient.
- **The RUT stays unique**, across real and simulated patients. A repeated one answers 409 `PATIENT_RUT_TAKEN`, as before.
- **The foreign document** is trimmed and must have 1 to 30 characters. The country is two capital letters (ISO 3166-1 alpha-2). Country and number are unique together: a repeated pair answers 409 `PATIENT_DOCUMENT_TAKEN`.
- **The mother** must be an existing simulated patient. Otherwise the answer is 400 `INVALID_MOTHER_REFERENCE`, the same answer whether she is real or missing.
- **A mother written by hand** needs both her name (1 to 200 characters) and her RUT (1 to 20), trimmed. They cannot travel with `motherId`, and no patient is created for her.
- **A RUT can be assigned later.** `PATCH /patients/:id` with a `rut` turns a patient without RUN into a RUN patient and clears the mother, linked or written, and the foreign document. Nothing goes the other way: the update accepts neither `identificationType` nor the mother or document fields.
- **Sex** is `FEMALE`, `MALE` or `INDETERMINATE` (an **assumption** to confirm against the registry NINA imitates).
  - It is required to create a patient.
  - It can be changed, but never cleared: `null` is refused, and so is a `null` RUT.
  - Patients created before this change have no sex recorded until someone sets it.

Each identification problem is answered with 400 `VALIDATION_FAILED` and one detail per field: missing for the type, present against it, or malformed.

## Storage

The database enforces the same rules. Rows created through the API never reach these checks:

- **`Patient_identification_check`** pairs each type with its identifier.
- **`Patient_mother_check`** keeps the name and the RUT of a mother written by hand together.
- **Three more `CHECK`s** cover the country format, a trimmed document of 1 to 30 characters, and a patient who is not their own mother.
- **The foreign key `(motherId, isSimulated) -> Patient(id, isSimulated)`** reuses the patient's own flag, as the family foreign key does. A simulated newborn can only have a simulated mother.
- **A mother with newborns linked to her cannot be deleted** (`RESTRICT`).

The migration `20261217120000_patient_identification_and_sex` changes no existing row:

- Every existing patient already has a RUT, so they all become `RUN` by default.
- Their sex stays empty.

Its header has the rollback. The rollback only works while no patient without RUN exists.
