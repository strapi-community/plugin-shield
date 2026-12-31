import { createState, merge, type StateDb } from '../src/core/state';

const MINUTE = 60_000;
let time = 0;
const now = () => time;

const fakeDb = () => {
  let rows: { id: number; key: string; value: unknown }[] = [];
  let next = 1;
  const writes = { count: 0 };
  const db: StateDb = {
    findAll: async () => structuredClone(rows),
    insert: async (key, value) => {
      writes.count += 1;
      rows.push({ id: next++, key, value: structuredClone(value) });
    },
    write: async (id, value) => {
      writes.count += 1;
      const row = rows.find((r) => r.id === id);
      if (row) row.value = structuredClone(value);
    },
    remove: async (ids) => {
      rows = rows.filter((r) => !ids.includes(r.id));
    },
  };
  return { db, writes, rows: () => rows, wipe: () => (rows = []) };
};
const make = (db: StateDb, instanceId = 'one') =>
  createState({ db, now, instanceId, log: { error: () => {} } });

beforeEach(() => {
  time = 1_000_000_000;
});

test('merge keeps the latest facts, and a new epoch clears older suspicion', () => {
  expect(
    merge({ epoch: 1, attackAt: 5, guessingUntil: 9 }, { epoch: 1, attackAt: 7, containedAt: 3 })
  ).toEqual({
    epoch: 1,
    attackAt: 7,
    guessingUntil: 9,
    containedAt: 3,
  });
  expect(merge({ epoch: 2 }, { epoch: 1, attackAt: 4, suspiciousAt: 8, containedAt: 8 })).toEqual({
    epoch: 2,
  });
  expect(merge({ epoch: 1, suspiciousAt: 2 }, { epoch: 2, containedAt: 9 })).toEqual({
    epoch: 2,
    containedAt: 9,
  });
});

test('an unknown account has epoch 0 and reads never touch the database', async () => {
  const { db } = fakeDb();
  const findAll = vi.spyOn(db, 'findAll');
  const state = make(db);
  expect(state.get('1')).toEqual({ epoch: 0 });
  expect(findAll).not.toHaveBeenCalled();
});

test('failures add up across instances and expire after 10 minutes', async () => {
  const { db } = fakeDb();
  const one = make(db, 'one');
  const two = make(db, 'two');
  for (let i = 0; i < 6; i += 1) one.addFailure('1');
  for (let i = 0; i < 5; i += 1) two.addFailure('1');
  await one.sync();
  await two.sync();
  await one.sync();
  expect([one.failures('1'), two.failures('1')]).toEqual([11, 11]);
  time += 11 * MINUTE;
  expect(one.addFailure('1')).toBe(1);
});

test('attack writes wait for the sync, containment is written at once', async () => {
  const { db, writes } = fakeDb();
  const state = make(db);
  await state.update('1', { attackAt: time });
  await state.update('1', { guessingUntil: time + 9 });
  expect(writes.count).toBe(0);
  await state.sync();
  expect(writes.count).toBe(1);
  await state.sync();
  expect(writes.count).toBe(1);
  await state.update('1', { epoch: 1, containedAt: 7 });
  expect(writes.count).toBe(2);
});

test('another instance sees containment after a sync, and a restart loads it', async () => {
  const { db } = fakeDb();
  await make(db, 'one').update('1', { epoch: 1, containedAt: 7 });
  const two = make(db, 'two');
  await two.load();
  expect(two.get('1')).toEqual({ epoch: 1, containedAt: 7 });
});

test('an emptied table is written back', async () => {
  const { db, rows, wipe } = fakeDb();
  const state = make(db);
  await state.update('1', { epoch: 3 });
  await state.meta.set('release', 'a@b.c');
  wipe();
  await state.sync();
  expect(rows().map(({ key, value }) => [key, value])).toEqual([
    ['account:1', { epoch: 3 }],
    ['meta:release', 'a@b.c'],
  ]);
});

test('two rows for one account are merged into one', async () => {
  const { db, rows } = fakeDb();
  await db.insert('account:1', { epoch: 1, attackAt: time });
  await db.insert('account:1', { epoch: 1, containedAt: 4 });
  const state = make(db);
  await state.load();
  await state.sync();
  expect(state.get('1')).toEqual({ epoch: 1, attackAt: time, containedAt: 4 });
  expect(rows()).toHaveLength(1);
});

test('a database error is survived and keeps the change for later', async () => {
  const { db, rows } = fakeDb();
  const state = make(db);
  const insert = vi.spyOn(db, 'insert').mockRejectedValueOnce(new Error('down'));
  await state.update('1', { epoch: 1, containedAt: 7 });
  expect(state.get('1').containedAt).toBe(7);
  insert.mockRestore();
  await state.sync();
  expect(rows()).toHaveLength(1);
});

test('a first load that fails is an error, not an empty state', async () => {
  const { db } = fakeDb();
  vi.spyOn(db, 'findAll').mockRejectedValue(new Error('down'));
  await expect(make(db).load()).rejects.toThrow('down');
});

test('a value set while the previous one is being written is not lost', async () => {
  const { db, rows } = fakeDb();
  const state = make(db);
  await state.meta.set('release', 'first');
  const write = db.write;
  let second: Promise<void> | undefined;
  db.write = async (id, value) => {
    second ??= state.meta.set('release', 'third');
    await write(id, value);
  };
  await state.meta.set('release', 'second');
  await second;
  expect(state.meta.get('release')).toBe('third');
  expect(rows()[0].value).toBe('third');
});

test('a database that gives the parts of a value back in another order causes no writes', async () => {
  const { db, writes } = fakeDb();
  const { findAll } = db;
  db.findAll = async () =>
    (await findAll()).map((row) => ({
      ...row,
      value: Object.fromEntries(Object.entries(row.value as object).reverse()),
    }));
  const state = make(db);
  await state.update('1', { epoch: 1, attackAt: time, suspiciousAt: time });
  const { count } = writes;
  await state.sync();
  await state.sync();
  expect(writes.count).toBe(count);
});

test('an attack that is long over leaves nothing behind, on any instance', async () => {
  const { db, rows } = fakeDb();
  const one = make(db, 'one');
  const two = make(db, 'two');
  await one.update('1', { attackAt: time, guessingUntil: time + MINUTE });
  await one.update('2', { epoch: 3, attackAt: time, suspiciousAt: time });
  await one.sync();
  await two.sync();
  expect(rows()).toHaveLength(2);
  time += 25 * 60 * MINUTE;
  await one.sync();
  await two.sync();
  await one.sync();
  // The second keeps what decides which browsers are known.
  expect(rows().map(({ key, value }) => [key, value])).toEqual([['account:2', { epoch: 3 }]]);
  expect([one.get('1'), two.get('1')]).toEqual([{ epoch: 0 }, { epoch: 0 }]);
});
