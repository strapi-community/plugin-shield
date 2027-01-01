import { createHmac, randomBytes } from 'node:crypto';

const BUCKETS = 10;

interface Entry {
  /** Hits per time bucket, keyed by bucket number. Never more than `BUCKETS` of them. */
  hits: Map<number, number>;
  /** Hashed member -> the bucket it was last seen in. */
  members?: Map<string, number>;
}

export interface Counters {
  hit(key: string, windowMs: number, by?: number): number;
  distinct(key: string, member: string, windowMs: number): number;
  get(key: string, windowMs: number): number;
  size(): number;
  entries(): ReadonlyMap<string, ReadonlyMap<string, Entry>>;
}

/**
 * Sliding-window counters with a hard size limit. Callers build keys from what an attacker
 * sends, so the limit is what stops them from filling the memory: the keys used least
 * recently go first. The limit is per kind of key, the part before the first colon, so a flood
 * of one kind cannot push out another. Keys and members are kept as a keyed hash: that fixes
 * their size, and members can be secrets.
 */
export const createCounters = ({
  now,
  maxKeys = 10_000,
  maxMembers = 200,
  maxTotalMembers = 100_000,
}: {
  now: () => number;
  maxKeys?: number;
  maxMembers?: number;
  maxTotalMembers?: number;
}): Counters => {
  const kinds = new Map<string, Map<string, Entry>>();
  /** Members held per kind of key. */
  const totals = new Map<string, number>();
  const secret = randomBytes(32);

  const bucketOf = (windowMs: number) => Math.floor(now() / (windowMs / BUCKETS));

  const hash = (text: string) => createHmac('sha256', secret).update(text).digest('base64');

  const kindOf = (key: string) => (key.includes(':') ? key.slice(0, key.indexOf(':')) : '');
  const addTotal = (kind: string, change: number) =>
    totals.set(kind, (totals.get(kind) ?? 0) + change);
  const dropOldest = (kind: string, entries: Map<string, Entry>) => {
    const [id, entry] = entries.entries().next().value as [string, Entry];
    addTotal(kind, -(entry.members?.size ?? 0));
    entries.delete(id);
  };

  /** Finds an entry and marks it as just used. */
  const find = (key: string, create: boolean): Entry | undefined => {
    const kind = kindOf(key);
    let entries = kinds.get(kind);
    if (!entries) kinds.set(kind, (entries = new Map()));
    const id = hash(key);
    const entry = entries.get(id) ?? (create ? { hits: new Map() } : undefined);
    if (!entry) return undefined;
    entries.delete(id);
    entries.set(id, entry);
    if (entries.size > maxKeys) dropOldest(kind, entries);
    return entry;
  };
  const touch = (key: string) => find(key, true) as Entry;

  const drop = (
    map: Map<unknown, number> | undefined,
    isOld: (key: unknown, value: number) => boolean
  ) => {
    map?.forEach((value, key) => isOld(key, value) && map.delete(key));
  };

  const total = (entry: Entry, windowMs: number) => {
    const oldest = bucketOf(windowMs) - BUCKETS + 1;
    drop(entry.hits, (bucket) => (bucket as number) < oldest);
    let sum = 0;
    for (const count of entry.hits.values()) sum += count;
    return sum;
  };

  return {
    hit(key, windowMs, by = 1) {
      const entry = touch(key);
      const bucket = bucketOf(windowMs);
      entry.hits.set(bucket, (entry.hits.get(bucket) ?? 0) + by);
      return total(entry, windowMs);
    },

    distinct(key, member, windowMs) {
      const entry = touch(key);
      const members = (entry.members ??= new Map());
      const bucket = bucketOf(windowMs);
      const before = members.size;
      drop(members, (_member, seen) => seen <= bucket - BUCKETS);
      const id = hash(member);
      if (members.has(id) || members.size < maxMembers) members.set(id, bucket);
      const kind = kindOf(key);
      addTotal(kind, members.size - before);
      const entries = kinds.get(kind) as Map<string, Entry>;
      while ((totals.get(kind) ?? 0) > maxTotalMembers && entries.size > 1)
        dropOldest(kind, entries);
      return members.size;
    },

    get(key, windowMs) {
      const entry = find(key, false);
      return entry ? total(entry, windowMs) : 0;
    },

    size: () => [...kinds.values()].reduce((sum, entries) => sum + entries.size, 0),
    entries: () => kinds,
  };
};
