import { createStateDb } from '../src/table';

/** Some databases only take objects and lists in a JSON column, not a bare number or text. */
test('every value is stored inside an object, and comes back as it was', async () => {
  const rows: { id: number; key: string; value: unknown }[] = [];
  const query = {
    findMany: async () => rows,
    create: async ({ data }: { data: { key: string; value: unknown } }) =>
      void rows.push({ id: rows.length + 1, ...data }),
    update: async ({ where, data }: { where: { id: number }; data: object }) =>
      void Object.assign(rows[where.id - 1], data),
  };
  const db = createStateDb({ db: { query: () => query } } as never);
  const values = [5, 'text', null, { a: 1 }, [1]];
  for (const [i, value] of values.entries()) await db.insert(`k${i}`, value);
  await db.write(1, 6);
  for (const { value } of rows)
    expect(Object.prototype.toString.call(value)).toBe('[object Object]');
  expect((await db.findAll()).map(({ value }) => value)).toEqual([6, 'text', null, { a: 1 }, [1]]);
});
