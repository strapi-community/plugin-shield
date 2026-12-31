import type { Core } from '@strapi/types';

import type { StateDb } from './core/state';

export const TABLE_UID = 'strapi::shield-state';

/**
 * An internal model, like the ones Strapi keeps webhooks and its own settings in. It is not a
 * content type, so no admin screen shows it and a data export leaves it out.
 */
export const tableModel = {
  uid: TABLE_UID,
  singularName: 'strapi_shield_state',
  tableName: 'strapi_shield_state',
  attributes: {
    id: { type: 'increments' },
    key: { type: 'string' },
    value: { type: 'json' },
  },
};

export const createStateDb = (strapi: Core.Strapi): StateDb => {
  // The uid is not a content type, so Strapi's types do not know it.
  const query = () => strapi.db.query(TABLE_UID as never);
  // Always inside an object: MySQL refuses a bare number or text in a JSON column.
  const wrap = (value: unknown) => ({ value: { value } });
  return {
    findAll: async () => {
      const rows = (await query().findMany({ orderBy: { id: 'asc' } } as never)) as unknown as {
        id: number;
        key: string;
        value: { value: unknown };
      }[];
      return rows.map(({ id, key, value }) => ({ id, key, value: value.value }));
    },
    insert: async (key, value) =>
      void (await query().create({ data: { key, ...wrap(value) } as never })),
    write: async (id, value) =>
      void (await query().update({ where: { id } as never, data: wrap(value) as never })),
    remove: async (ids) =>
      void (await query().deleteMany({ where: { id: { $in: ids } } as never })),
  };
};
