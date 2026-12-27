import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  courseDocument,
  courseKey,
  courseNames,
  courseNamesError,
  courseRowErrors,
  courseText,
  createCourseFailureMessage,
  createdByLostAttempt,
  takenRows,
} from '../src/lib/course.ts';
import { ApiError, SubmissionUnconfirmedError } from '../src/lib/api-client.ts';

const refusal = (details) =>
  new ApiError({
    code: 'VALIDATION_FAILED',
    statusCode: 400,
    message: 'x',
    details,
  });

test('a pasted list is one name per line, tidied, without the empty ones', () => {
  assert.deepEqual(
    courseNames('  Ana Pérez \r\n\r\nLuis\tSoto\n   \nEva   Díaz'),
    ['Ana Pérez', 'Luis Soto', 'Eva Díaz'],
  );
});

test('a pasted numbered or bulleted list loses its markers', () => {
  const pasted = [
    '1. Benjamín Rojas',
    '2) Catalina Díaz',
    '3.- Diego Soto',
    '4 - Elena Vidal',
    '5.Fabián Mora',
    '6\tGabriela Ríos',
    '7º Hugo Peña',
    '10.º Hilda Sáez',
    '11.° Ignacio Toro',
    '- Inés Lagos',
    '• Joaquín Vera',
    '*Karla Núñez',
    '8.',
    '9',
  ].join('\n');

  assert.deepEqual(courseNames(pasted), [
    'Benjamín Rojas',
    'Catalina Díaz',
    'Diego Soto',
    'Elena Vidal',
    'Fabián Mora',
    'Gabriela Ríos',
    'Hugo Peña',
    'Hilda Sáez',
    'Ignacio Toro',
    'Inés Lagos',
    'Joaquín Vera',
    'Karla Núñez',
  ]);
  // A number that does not number the line stays.
  for (const name of ['12.345.678-9 Luis Paz', 'Luis Paz 2', '3ro Medio'])
    assert.deepEqual(courseNames(name), [name]);
});

test('a course takes from one to sixty names of a reasonable length', () => {
  assert.match(courseNamesError([]), /Pega al menos un nombre/);
  assert.match(courseNamesError(Array(61).fill('Ana')), /hasta 60.*61/);
  assert.match(courseNamesError(['a'.repeat(101)]), /100 caracteres/);
  assert.equal(courseNamesError(Array(60).fill('Ana')), undefined);
});

test('each row tells what stops it: an unusable or a repeated user name', () => {
  const errors = courseRowErrors(
    ['ana', '', 'ANA', 'eva soto', 'eva'].map((username) => ({ username })),
  );

  assert.deepEqual(
    errors.map((error) => error?.slice(0, 4)),
    [undefined, 'Usa ', 'Este', 'Usa ', undefined],
  );
});

test('the rows the API refused are found by their place in the list', () => {
  assert.deepEqual(
    takenRows(
      refusal([
        { field: 'usernames.2', message: 'x' },
        { field: 'password', message: 'x' },
      ]),
    ),
    [2],
  );
  assert.deepEqual(takenRows(refusal(undefined)), []);
  assert.deepEqual(takenRows(new Error()), []);
});

test('a refused course tells why', () => {
  assert.match(
    createCourseFailureMessage(
      refusal([{ field: 'usernames.0', message: 'x' }]),
    ),
    /No se creó ninguna cuenta/,
  );
  assert.match(createCourseFailureMessage(refusal()), /Revisa los datos/);
  assert.match(
    createCourseFailureMessage(new SubmissionUnconfirmedError()),
    /otra vez sin cambiar la lista/,
  );
  assert.match(
    createCourseFailureMessage(new Error()),
    /No se pudo crear el curso/,
  );
});

test('a retry after a lost answer finds the course already saved', () => {
  const rows = [{ username: 'ana.perez' }, { username: 'Luis.Soto' }];
  const allTaken = refusal([
    { field: 'usernames.0' },
    { field: 'usernames.1' },
  ]);
  const lost = courseKey(rows);

  assert.equal(createdByLostAttempt(allTaken, rows, lost), true);
  // No answer lost, another list, or only some taken: nothing is assumed.
  assert.equal(createdByLostAttempt(allTaken, rows, undefined), false);
  assert.equal(createdByLostAttempt(allTaken, rows.slice(1), lost), false);
  assert.equal(
    createdByLostAttempt(refusal([{ field: 'usernames.1' }]), rows, lost),
    false,
  );
});

test('the created accounts are copied in two columns and printed as a table', () => {
  const rows = [
    { name: 'Ana Pérez', username: 'ana.perez' },
    { name: 'Luis Soto', username: 'luis.soto' },
  ];

  assert.equal(courseText(rows), 'Ana Pérez\tana.perez\nLuis Soto\tluis.soto');
  assert.deepEqual(courseDocument(rows).rows, [
    ['Ana Pérez', 'ana.perez'],
    ['Luis Soto', 'luis.soto'],
  ]);
});
