const WINDOW = 10 * 60_000;
const SLICE = 60_000;
const SYNC_EVERY = 10_000;

export interface AccountState {
  /** Raised when every browser of the account must become unknown again. */
  epoch: number;
  attackAt?: number;
  guessingUntil?: number;
  suspiciousAt?: number;
  containedAt?: number;
  /** Logins from before this no longer count. For versions that keep no list of sessions. */
  validFrom?: number;
}

export interface StateDb {
  findAll(): Promise<{ id: number; key: string; value: unknown }[]>;
  insert(key: string, value: unknown): Promise<void>;
  write(id: number, value: unknown): Promise<void>;
  remove(ids: number[]): Promise<void>;
}

export interface State {
  get(userId: string): AccountState;
  update(userId: string, change: Partial<AccountState>): Promise<void>;
  /** Counts a failed login and returns the failures of the last 10 minutes on every instance. */
  addFailure(userId: string): number;
  failures(userId: string): number;
  meta: { get(key: string): unknown; set(key: string, value: unknown): Promise<void> };
  sync(): Promise<void>;
  /** The first read. Rejects when it fails: unknown state must not pass for a clean one. */
  load(): Promise<void>;
  start(): void;
  stop(): void;
}

const latest = (a?: number, b?: number) =>
  a === undefined ? b : b === undefined ? a : Math.max(a, b);

const compact = (state: AccountState): AccountState =>
  Object.fromEntries(Object.entries(state).filter(([, value]) => value !== undefined)) as never;

/** The same text whatever the order of the parts, which some databases change. */
const toText = (value: unknown) =>
  JSON.stringify(value, (_key, part) =>
    part !== null && typeof part === 'object' && !Array.isArray(part)
      ? Object.fromEntries(Object.entries(part).sort(([a], [b]) => (a < b ? -1 : 1)))
      : part
  );

/** Without what is too long ago to matter. What tells browsers and logins apart stays. */
const withoutOld = (state: AccountState, now: number): AccountState => {
  const keep = (at?: number) => (isRecent(at, now) ? at : undefined);
  return compact({
    ...state,
    attackAt: keep(state.attackAt),
    guessingUntil: keep(state.guessingUntil),
    suspiciousAt: keep(state.suspiciousAt),
  });
};
const isEmpty = (state: AccountState) => state.epoch === 0 && Object.keys(state).length === 1;

/** Combines what two instances know, whatever the order they wrote it in. */
export const merge = (a: AccountState, b: AccountState): AccountState => {
  const [newer, older] = a.epoch >= b.epoch ? [a, b] : [b, a];
  // A new epoch starts from what its writer knew: that is how a restored account gets clean.
  if (newer.epoch !== older.epoch) {
    return compact({ ...newer, validFrom: latest(a.validFrom, b.validFrom) });
  }
  return compact({
    epoch: newer.epoch,
    attackAt: latest(a.attackAt, b.attackAt),
    guessingUntil: latest(a.guessingUntil, b.guessingUntil),
    suspiciousAt: latest(a.suspiciousAt, b.suspiciousAt),
    containedAt: latest(a.containedAt, b.containedAt),
    validFrom: latest(a.validFrom, b.validFrom),
  });
};

/** Failures per minute. */
type Slices = Record<string, number>;

export const createState = ({
  db,
  now,
  instanceId,
  log,
}: {
  db: StateDb;
  now: () => number;
  instanceId: string;
  log: { error(line: string): unknown };
}): State => {
  const accounts = new Map<string, AccountState>();
  const meta = new Map<string, unknown>();
  const own = new Map<string, Slices>();
  let others = new Map<string, Slices[]>();
  const dirty = new Set<string>();
  let timer: NodeJS.Timeout | undefined;
  let queue: Promise<void> = Promise.resolve();

  const fresh = (slices: Slices): Slices => {
    const oldest = now() - WINDOW;
    return Object.fromEntries(Object.entries(slices).filter(([at]) => Number(at) > oldest));
  };
  const sum = (slices: Slices) => Object.values(fresh(slices)).reduce((a, b) => a + b, 0);

  const failures = (userId: string) =>
    [own.get(userId) ?? {}, ...(others.get(userId) ?? [])].reduce((n, s) => n + sum(s), 0);

  /** What this instance wants stored, by row key. */
  const wanted = () => {
    const rows = new Map<string, unknown>();
    accounts.forEach((value, id) => rows.set(`account:${id}`, value));
    meta.forEach((value, key) => rows.set(`meta:${key}`, value));
    own.forEach((slices, id) => rows.set(`failures:${id}:${instanceId}`, slices));
    return rows;
  };

  const exchange = async () => {
    own.forEach((slices, id) => {
      const left = fresh(slices);
      if (Object.keys(left).length > 0) own.set(id, left);
      else own.delete(id);
    });

    accounts.forEach((account, id) => {
      const left = withoutOld(account, now());
      accounts.set(id, left);
      if (!isEmpty(left)) return;
      accounts.delete(id);
      dirty.delete(`account:${id}`);
    });

    const stored = await db.findAll();
    const ids = new Map<string, number>();
    const current = new Map<string, string>();
    const extra: number[] = [];
    others = new Map();

    for (const { id, key, value } of stored) {
      const [kind, name, instance] = key.split(':');
      if (kind === 'failures') {
        if (instance === instanceId ? !own.has(name) : sum(value as Slices) === 0) {
          extra.push(id);
          continue;
        }
        if (instance !== instanceId) {
          others.set(name, [...(others.get(name) ?? []), value as Slices]);
          continue;
        }
      }
      if (kind === 'account') {
        const known = accounts.get(name);
        const merged = known ? merge(known, value as AccountState) : (value as AccountState);
        const state = withoutOld(merged, now());
        if (isEmpty(state)) {
          accounts.delete(name);
          dirty.delete(key);
          extra.push(id);
          continue;
        }
        accounts.set(name, state);
      }
      if (kind === 'meta' && !dirty.has(key)) meta.set(key.slice('meta:'.length), value);
      if (ids.has(key)) {
        extra.push(id);
        dirty.add(key);
      } else {
        ids.set(key, id);
        current.set(key, toText(value));
      }
    }

    for (const [key, value] of wanted()) {
      const id = ids.get(key);
      const changed = id === undefined || dirty.has(key) || current.get(key) !== toText(value);
      if (!changed) continue;
      // Cleared before the write, so that a change made during it is written next time.
      dirty.delete(key);
      // Missing covers a table emptied by a data import: protection must outlive one.
      try {
        if (id === undefined) await db.insert(key, value);
        else await db.write(id, value);
      } catch (error) {
        dirty.add(key);
        throw error;
      }
    }
    if (extra.length > 0) await db.remove(extra);
  };

  /** One exchange at a time. A failed one leaves everything in memory for the next. */
  const sync = () => {
    queue = queue.then(exchange).catch((error) => {
      log.error(
        `shield: could not store its state, will try again (${(error as { code?: string }).code ?? (error as Error).name})`
      );
    });
    return queue;
  };

  return {
    get: (userId) => accounts.get(userId) ?? { epoch: 0 },

    async update(userId, change) {
      const before = accounts.get(userId) ?? { epoch: 0 };
      accounts.set(userId, compact({ ...before, ...change }));
      dirty.add(`account:${userId}`);
      // An attacker triggers the other changes at will, so those wait for the next sync.
      const urgent = 'epoch' in change || 'containedAt' in change || 'suspiciousAt' in change;
      if (urgent) await sync();
    },

    addFailure(userId) {
      const slices = own.get(userId) ?? {};
      const at = String(Math.floor(now() / SLICE) * SLICE);
      slices[at] = (slices[at] ?? 0) + 1;
      own.set(userId, slices);
      return failures(userId);
    },
    failures,

    meta: {
      get: (key) => meta.get(key),
      async set(key, value) {
        meta.set(key, value);
        dirty.add(`meta:${key}`);
        await sync();
      },
    },

    sync,
    load: exchange,
    start() {
      timer = setInterval(sync, SYNC_EVERY);
      timer.unref?.();
    },
    stop() {
      clearInterval(timer);
    },
  };
};

const DAY = 24 * 60 * 60_000;

/** How long an attack on an account, or a login that followed one, stays relevant. */
export const isRecent = (at: number | undefined, now: number) => at !== undefined && now - at < DAY;
