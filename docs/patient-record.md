# Patient record

The record of a patient is read on one page, `/app/patients?id=…`, with an index
of its sections beside it.

## Printing

"Imprimir ficha", in the header of the patient, asks which sections to print,
all of them chosen at first, and prints them with the browser, which also makes
the PDF. It is offered for passive patients too.

Ctrl+P (Cmd+P on a Mac) does the same on this page: it asks for the sections,
and pressed again it prints them. The print entry of the browser's own menu
cannot be taken by a page, so it prints the whole screen whatever was chosen.

- The sheet carries everything recorded in a section, not only the page on
  screen, and reads it when it is printed.
- A section with nothing says so. The vaccination and supervision calendars say
  that they do not apply to the age of the patient.
- If anything chosen cannot be read, nothing is printed.
- What is being typed in a form is not part of it.
- Every page says that it is a simulation and not an official record, and whose
  record it is.

The sheet of a delivery is printed from the pharmacy: see
[printing](pharmacy-inventory.md#printing).
