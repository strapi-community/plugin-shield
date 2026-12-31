/** Fields no public query has a reason to filter, sort or select on. */
const SECRET_FIELDS = ['password', 'resetPasswordToken', 'registrationToken', 'confirmationToken'];
/** Of the tokens an admin makes. Names a project may well use for something harmless. */
const TOKEN_FIELDS = ['accessKey', 'encryptedKey'];
/** Of the logins the End Users plugin keeps. */
const END_USER_FIELDS = ['accessToken', 'refreshToken', 'idToken', 'backupCodes'];

const simplify = (name: string) => name.replaceAll('_', '').toLowerCase();

type Schemas = Record<string, { attributes?: Record<string, { type?: string }> }>[];

/** The fields that hold the keys of tokens, without those the project has its own field for. */
export const tokenFields = (schemas: Schemas): string[] => {
  const own = schemas
    .flatMap((types) => Object.entries(types))
    // Components have no prefix. Those of Strapi and its plugins all do.
    .filter(([uid]) => uid.startsWith('api::') || !uid.includes('::'))
    .flatMap(([, { attributes = {} }]) => Object.keys(attributes).map(simplify));
  const hasEndUsers = schemas.some((types) =>
    Object.keys(types).some((uid) => uid.startsWith('plugin::end-users.'))
  );
  return [...TOKEN_FIELDS, ...(hasEndUsers ? END_USER_FIELDS : [])].filter(
    (name) => !own.includes(simplify(name))
  );
};

/** The names of every field of type password in the project's own types. */
export const passwordFields = (schemas: Schemas): string[] => {
  const names = schemas
    .flatMap((types) => Object.values(types))
    .flatMap(({ attributes = {} }) => Object.entries(attributes))
    .filter(([, { type }]) => type === 'password')
    .map(([name]) => name);
  return [...new Set(names)];
};

/** Parameters whose text values name fields. Everywhere else a value is just a value. */
const NAMES_FIELDS = new Set(['sort', 'fields', 'populate']);

export const createFieldMatcher = (extraFields: string[]) => {
  const names = new Map([...SECRET_FIELDS, ...extraFields].map((name) => [simplify(name), name]));
  return (text: string): string | null => {
    for (const part of text.split(/[.[\]:,\s]+/)) {
      const name = names.get(simplify(part));
      if (name) return name;
    }
    return null;
  };
};

export interface SecretField {
  field: string;
  /** The parameter that carried it. */
  param: string;
  /** The first field on the way to it, which is the one Strapi names in its own errors. */
  key: string;
}

/** Matching a name takes time that grows with its length. */
const costOf = (text: string) => Math.ceil(text.length / 32);

interface Step {
  value: unknown;
  depth: number;
  namesFields: boolean;
  param: string;
  key: string;
}

const isField = (name: string) => !name.startsWith('$') && !/^\d+$/.test(name);
const firstField = (text: string) =>
  text.split(/[.[\]:,\s]+/).find((part) => part && isField(part)) ?? '';

/**
 * The first secret field a query touches, or null. It goes by the names of fields, whichever
 * parameter carries them, because custom code can read parameters of its own.
 */
export const findSecretField = (
  query: unknown,
  extraFields: string[],
  spend?: (size: number) => void
): SecretField | null => {
  const match = createFieldMatcher(extraFields);
  const queue: Step[] = [{ value: query, depth: 0, namesFields: false, param: '', key: '' }];

  // A list instead of recursion: the depth is up to the caller.
  while (queue.length > 0) {
    const step = queue.pop()!;
    const { value, depth, namesFields } = step;

    spend?.(1);
    if (typeof value === 'string') {
      if (namesFields) spend?.(costOf(value));
      const field = namesFields ? match(value) : null;
      if (field) return { field, param: step.param, key: step.key || firstField(value) };
    } else if (value !== null && typeof value === 'object') {
      for (const [name, child] of Object.entries(value)) {
        spend?.(costOf(name));
        const param = depth === 0 ? name : step.param;
        const key = depth === 0 ? '' : step.key || firstField(name);
        // `?password=x` on a custom route is a parameter of its own, not a field of a query.
        const field = depth > 0 ? match(name) : null;
        if (field) return { field, param, key };
        const holdsValues = name.startsWith('$') || name === 'filters';
        queue.push({
          value: child,
          depth: depth + 1,
          namesFields: !holdsValues && (namesFields || NAMES_FIELDS.has(name)),
          param,
          key,
        });
      }
    }
  }

  return null;
};
