# Accounts

Administrators and instructors give students their accounts from the app.

## Who can do what

| Action                 | Administrator            | Instructor    | Student |
| ---------------------- | ------------------------ | ------------- | ------- |
| See the "Cuentas" page | Yes                      | Yes           | No      |
| List accounts          | Students and instructors | Students      | No      |
| Create an account      | Students only            | Students only | No      |

Instructor and administrator accounts are still created with
`account:create` (see the [README](../README.md#5-create-the-first-account)).

## Rules

- A user name is 3 to 32 ASCII letters, digits, `.`, `_` or `-`, starting with a
  letter or digit. It is stored in lower case.
- A password is 6 to 128 characters of any kind. The minimum is short on purpose:
  NINA is a training simulation on the machine that runs it.
- The role of an account created in the app is always `STUDENT`; the request has
  no role field, and one that carries it is refused.
- The password is shown while it is typed: whoever creates the account hands it
  to the student.

## Routes

| Route                 | What it does                                             |
| --------------------- | -------------------------------------------------------- |
| `GET /accounts?page=` | The accounts the caller manages, newest first, 20 a page |
| `POST /accounts`      | Creates a student: `{ "username", "password" }`          |

Both need an `ADMIN` or `INSTRUCTOR` session. A taken user name answers
`409 ACCOUNT_USERNAME_TAKEN`. No answer ever holds a password or its hash.
