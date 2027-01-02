# Accounts

Administrators and instructors give students their accounts from the app.

## Who can do what

| Action                 | Administrator            | Instructor    | Student |
| ---------------------- | ------------------------ | ------------- | ------- |
| See the "Cuentas" page | Yes                      | Yes           | No      |
| List accounts          | Students and instructors | Students      | No      |
| Create an account      | Students only            | Students only | No      |
| Create a course        | Students only            | Students only | No      |
| Set a password         | Students and instructors | No            | No      |

Instructor and administrator accounts are still created with
`account:create` (see the [development guide](development.md#5-create-the-first-account)).

## Rules

- A user name is 3 to 32 ASCII letters, digits, `.`, `_` or `-`, starting with a
  letter or digit. It is stored in lower case.
- A password is 6 to 128 characters of any kind. The minimum is short on purpose:
  NINA is a training simulation on the machine that runs it.
- The role of an account created in the app is always `STUDENT`; the request has
  no role field, and one that carries it is refused.
- The password is shown while it is typed: whoever creates the account hands it
  to the student.

## Creating a course

"Crear curso" takes a pasted list of names, one per line, and one password for
all of them, up to 60 at a time. A numbered or bulleted list can be pasted as it
is: `1.`, `2)`, `3.-` or `-` in front of a name is left out.

1. NINA proposes a user name for each: "Ana Pérez" becomes `ana.perez`, without
   accents, and `ana.perez2` when that one is taken or earlier in the list. A
   name with no Latin letters gets none, to be typed.
2. The list is checked on screen: each user name can be changed or removed.
3. All the accounts are created, or none: when one is taken, its row says so.
   If the answer is lost, press the button again without changing the list: a
   course already saved is shown, not created twice.
4. The created list, with the names, can be copied or printed. The password is
   not on it.

Only the user name is stored, not the full name, so that list cannot be read
again once closed. With a shared password a student can sign in as another, and
what they do is recorded under that user name; an administrator can give any of
them a password of their own.

## Setting a password

"Cambiar contraseña" asks only for the new password: the old one is not needed,
which is how a forgotten one is replaced. It ends every session of that account,
so whoever had it open signs in again. An administrator's password cannot be
changed from the app.

## Signing in together

A whole course can sign in, stay signed in and sign out at the same moment: sessions
renew every few minutes and may do so together. Passwords are checked two at a
time and the rest wait their turn, so the last ones take some seconds. Should
the server have more waiting than it takes, the screen says it is busy and asks
to try again; it never says the password is wrong.

## Routes

| Route                            | What it does                                             |
| -------------------------------- | -------------------------------------------------------- |
| `GET /accounts?page=`            | The accounts the caller manages, newest first, 20 a page |
| `POST /accounts`                 | Creates a student: `{ "username", "password" }`          |
| `POST /accounts/course-proposal` | `{ "names" }` → a user name for each; writes nothing     |
| `POST /accounts/course`          | `{ "usernames", "password" }`: all students or none      |
| `PUT /accounts/:id/password`     | Sets a password: `{ "password" }`                        |

Setting a password needs an `ADMIN` session; the others, an `ADMIN` or
`INSTRUCTOR` one. A taken user name answers `409 ACCOUNT_USERNAME_TAKEN`, or in a
course `400 VALIDATION_FAILED` naming each row (`usernames.2`). An account that
is not a student or instructor answers `404 ACCOUNT_NOT_FOUND`. No answer ever holds a
password or its hash.
