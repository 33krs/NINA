# Patient background (the primary record)

What a patient brings to every encounter: allergies, usual medicines, surgeries, habits and the family history. There is **one per patient**, and everyone who attends the patient reads and edits the same one.

| Field                | Content                                                  |
| -------------------- | -------------------------------------------------------- |
| `allergies`          | Free text, up to 2000 characters                         |
| `regularMedications` | Free text, up to 2000 characters                         |
| `surgeries`          | Free text, up to 2000 characters                         |
| `habits`             | Free text, up to 2000 characters                         |
| `other`              | Free text, up to 2000 characters                         |
| `familyHistory`      | Up to 30 pairs of `condition` (text) and `relationship`  |
| `version`            | Grows by one with every save; `0` means nothing recorded |

`relationship` is one of `MOTHER`, `FATHER`, `SIBLING`, `CHILD`, `GRANDPARENT`, `UNCLE_AUNT` or `OTHER`.

The pathologies of the patient itself are not here: they are its problems, coded in CIE-10 ([health-problems.md](health-problems.md)).

## Rules

- **Everything is optional.** Texts are trimmed, and an absent, `null` or blank one means nothing recorded. Nothing recorded is not the same as "has none": an application must not read a missing allergy as "no allergies".
- **`GET /patients/:id/background`** always answers a background. A patient without one gets every field empty, version `0` and no editor. A passive patient can be read.
- **`PUT /patients/:id/background`** replaces the whole background and sends the `version` that was read. If someone saved in between, it answers 409 `BACKGROUND_VERSION_CONFLICT` and stores nothing.
- A passive patient answers 409 `PATIENT_PASSIVE` to a save; a real or missing patient is 404 `PATIENT_NOT_FOUND`.
- Only the last editor and the time of the last save are kept. There is no history of versions.

## Creating a patient with its record

`POST /patients` also accepts `background` (the fields above, without `version`) and `problems` (up to 20 of `{ "code", "startedOn"? }`). The patient, its background and its problems are stored **together or not at all**. A wrong problem names its place, such as `problems.1.code`: a code outside the catalog, a repeated one, or a start day in the future or before the birth.

## In the app

- **Pacientes** has two parts: **Agregar paciente**, open first, and **Buscar paciente**. **Buscar paciente** lists the patients by surname, 20 per page, and narrows them once a RUT or name of at least two characters is typed.
- The form asks for the day of birth first. Only for a child under two years does it ask for the birth data and offer "Recién nacido sin RUN"; another day of birth drops what had been typed there.
- Once created, a panel says so and offers **Ir a la ficha** or **Agregar otro paciente**.
- The sheet shows the background after the personal data, with **Editar antecedentes**. A save over a newer version keeps what was typed and explains what happened.

## Storage

`PatientBackground` has the patient as its key, and `FamilyHistoryEntry` holds the family rows in order. The composite foreign key to `Patient(id, isSimulated)` and a `CHECK` make the database refuse the background of a real patient. Saves of one patient run one after another on the patient row, so of two first saves only one is stored.

The migration `20261231200000_patient_background` changes no existing row. Its header has the rollback.
