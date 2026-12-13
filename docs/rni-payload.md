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
| `schema` | Always `nina.rni-simulated/v1`. A future change of shape gets a new identifier. |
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
