import { describe, expect, it } from '@jest/globals';
import { canonicalizeUsername } from '../auth/username';
import { proposeUsernames, usernameBase } from './usernames';

describe('user names proposed from a list of names', () => {
  it.each([
    ['Ana Pérez', 'ana.perez'],
    ['  Iñaki   Muñoz\t Soto ', 'inaki.munoz.soto'],
    ["Bernardo O'Higgins", 'bernardo.ohiggins'],
    ['Jean-Paul Díaz', 'jean-paul.diaz'],
    ['Pérez, Ana', 'perez.ana'],
    ['(Ana) María P.', 'ana.maria.p'],
    [
      'María Fernanda Valentina Contreras Sepúlveda',
      'maria.fernanda.valentina.contrer',
    ],
    ['中文', ''],
    ['---', ''],
  ])('reads %s as %s', (name, base) => {
    expect(usernameBase(name)).toBe(base);
  });

  it('numbers the ones taken, in the database or earlier in the list', () => {
    expect(
      proposeUsernames(
        ['Ana Pérez', 'Ana Perez', 'ANA PÉREZ'],
        new Set(['ana.perez', 'ana.perez3']),
      ),
    ).toEqual(['ana.perez2', 'ana.perez4', 'ana.perez5']);
  });

  it('proposes only names an account can have, and none for an unreadable one', () => {
    const long = 'a'.repeat(40);
    const proposed = proposeUsernames(
      ['Li', long, long, 'María Fernanda Valentina Contr. P.', '中文'],
      new Set(),
    );

    expect(proposed.at(-1)).toBe('');
    for (const username of proposed.slice(0, -1))
      expect(canonicalizeUsername(username)).toBe(username);
    expect(new Set(proposed).size).toBe(proposed.length);
    expect(proposed[0]).toBe('li2');
  });
});
