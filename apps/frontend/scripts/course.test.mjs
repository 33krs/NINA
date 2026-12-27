import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  courseDocument,
  courseNames,
  courseNamesError,
  courseRowErrors,
  courseText,
  createCourseFailureMessage,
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
    /Revisa la lista de cuentas/,
  );
  assert.match(
    createCourseFailureMessage(new Error()),
    /No se pudo crear el curso/,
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
