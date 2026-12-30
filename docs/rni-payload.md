# Simulated RNI payload

Every simulated immunization registered after migration
`20261213090000_simulated_immunization_rni_payload` stores a JSON document in
`SimulatedImmunization.payloadRNI`. It is built by `buildRniPayload()` in the
same database transaction as the record and its audit event, whether the record
comes from `POST /patients/:id/immunizations` or from
`/simulation/immunizations/register`. Records registered before the migration
keep `payloadRNI` as `null`.

This is a **training structure owned by NINA**. It imitates the kind of data a
national immunization registry (RNI) report carries, but it does not follow, and
does not claim to follow, any official RNI format. No data is ever sent to the
RNI or to any other external system.

## Fields

| Field | Content |
| --- | --- |
| `schema` | `nina.rni-simulated/v1` for a patient with a RUN. A patient without RUN gets `nina.rni-simulated/v2` (below). A future change of shape gets a new identifier. |
| `simulated` | Always `true`: the patient and the record are simulated. |
| `immunization.id` | The id of the `SimulatedImmunization` row. |
| `immunization.vaccineCode` | The vaccine code as registered. |
| `immunization.dateAdministered` | The date as registered, `YYYY-MM-DD`. |
| `patient.id` | The patient id. |
| `patient.run` | The patient's RUT as stored (RUN is the RNI name for it). |
| `patient.firstName`, `patient.lastName` | The names at the moment of registration. |
| `patient.dateOfBirth` | The birth date as a UTC calendar date, `YYYY-MM-DD`. |

The payload is a snapshot: a later change to the patient does not rewrite it.

## Example

```text
{
  "schema": "nina.rni-simulated/v1",
  "simulated": true,
  "immunization": {
    "id": "0b6f8c1e-6a8e-4f7e-9d43-2c1a5e9b7f10",
    "vaccineCode": "practice-vaccine",
    "dateAdministered": "2026-03-14"
  },
  "patient": {
    "id": "7c1d2f9a-3b4e-4c5d-8e6f-9a0b1c2d3e4f",
    "run": "11111111-1",
    "firstName": "Ana",
    "lastName": "Muñoz",
    "dateOfBirth": "1990-05-20"
  }
}
```

## JSON Schema

The tests validate every built payload against this schema, read from this
file, so the document and the code cannot drift apart.

```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "$id": "nina.rni-simulated/v1",
  "title": "NINA simulated RNI payload",
  "type": "object",
  "additionalProperties": false,
  "required": ["schema", "simulated", "immunization", "patient"],
  "properties": {
    "schema": { "const": "nina.rni-simulated/v1" },
    "simulated": { "const": true },
    "immunization": {
      "type": "object",
      "additionalProperties": false,
      "required": ["id", "vaccineCode", "dateAdministered"],
      "properties": {
        "id": { "type": "string", "minLength": 1 },
        "vaccineCode": { "type": "string", "minLength": 1, "maxLength": 120 },
        "dateAdministered": {
          "type": "string",
          "pattern": "^\\d{4}-\\d{2}-\\d{2}$"
        }
      }
    },
    "patient": {
      "type": "object",
      "additionalProperties": false,
      "required": ["id", "run", "firstName", "lastName", "dateOfBirth"],
      "properties": {
        "id": { "type": "string", "minLength": 1 },
        "run": { "type": "string", "minLength": 1 },
        "firstName": { "type": "string" },
        "lastName": { "type": "string" },
        "dateOfBirth": { "type": "string", "pattern": "^\\d{4}-\\d{2}-\\d{2}$" }
      }
    }
  }
}
```

## Version 2: patients without RUN

A newborn or a foreigner registered without RUN (`docs/patient-identification.md`) has no RUN to report, so their payload is `nina.rni-simulated/v2`. It is version 1 with `patient.run` replaced by `patient.identification`:

| `patient.identification` | Content |
| --- | --- |
| `{ "type": "NEWBORN_NO_RUN", "motherId": … }` | The id of the mother, another simulated patient. |
| `{ "type": "NEWBORN_NO_RUN", "motherName": …, "motherRut": … }` | A mother who is not a patient, as she was written by hand. |
| `{ "type": "FOREIGN_NO_RUN", "documentNumber": …, "documentCountry": … }` | The foreign document and its ISO 3166-1 alpha-2 country. |

A patient with a RUN still gets version 1, exactly as before, and no stored payload is ever rewritten: a newborn who later gets a RUN keeps the version 2 payloads of the immunizations registered before. A reader of `payloadRNI` therefore handles both versions, told apart by `schema`.

## Example, version 2

```text
{
  "schema": "nina.rni-simulated/v2",
  "simulated": true,
  "immunization": {
    "id": "0b6f8c1e-6a8e-4f7e-9d43-2c1a5e9b7f10",
    "vaccineCode": "practice-vaccine",
    "dateAdministered": "2026-03-14"
  },
  "patient": {
    "id": "7c1d2f9a-3b4e-4c5d-8e6f-9a0b1c2d3e4f",
    "identification": {
      "type": "NEWBORN_NO_RUN",
      "motherId": "5e2b7a1c-0f3d-4b8a-9c6e-1d2f3a4b5c6d"
    },
    "firstName": "Ana",
    "lastName": "Muñoz",
    "dateOfBirth": "2026-03-01"
  }
}
```

## JSON Schema, version 2

```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "$id": "nina.rni-simulated/v2",
  "title": "NINA simulated RNI payload, patient without RUN",
  "type": "object",
  "additionalProperties": false,
  "required": ["schema", "simulated", "immunization", "patient"],
  "properties": {
    "schema": { "const": "nina.rni-simulated/v2" },
    "simulated": { "const": true },
    "immunization": {
      "type": "object",
      "additionalProperties": false,
      "required": ["id", "vaccineCode", "dateAdministered"],
      "properties": {
        "id": { "type": "string", "minLength": 1 },
        "vaccineCode": { "type": "string", "minLength": 1, "maxLength": 120 },
        "dateAdministered": {
          "type": "string",
          "pattern": "^\\d{4}-\\d{2}-\\d{2}$"
        }
      }
    },
    "patient": {
      "type": "object",
      "additionalProperties": false,
      "required": ["id", "identification", "firstName", "lastName", "dateOfBirth"],
      "properties": {
        "id": { "type": "string", "minLength": 1 },
        "identification": {
          "oneOf": [
            {
              "type": "object",
              "additionalProperties": false,
              "required": ["type", "motherId"],
              "properties": {
                "type": { "const": "NEWBORN_NO_RUN" },
                "motherId": { "type": "string", "minLength": 1 }
              }
            },
            {
              "type": "object",
              "additionalProperties": false,
              "required": ["type", "motherName", "motherRut"],
              "properties": {
                "type": { "const": "NEWBORN_NO_RUN" },
                "motherName": { "type": "string", "minLength": 1, "maxLength": 200 },
                "motherRut": { "type": "string", "minLength": 1, "maxLength": 20 }
              }
            },
            {
              "type": "object",
              "additionalProperties": false,
              "required": ["type", "documentNumber", "documentCountry"],
              "properties": {
                "type": { "const": "FOREIGN_NO_RUN" },
                "documentNumber": { "type": "string", "minLength": 1, "maxLength": 30 },
                "documentCountry": { "type": "string", "pattern": "^[A-Z]{2}$" }
              }
            }
          ]
        },
        "firstName": { "type": "string" },
        "lastName": { "type": "string" },
        "dateOfBirth": { "type": "string", "pattern": "^\\d{4}-\\d{2}-\\d{2}$" }
      }
    }
  }
}
```
