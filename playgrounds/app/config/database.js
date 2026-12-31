const path = require('path');

module.exports = ({ env }) => {
  const client = env('DATABASE_CLIENT', 'sqlite');
  if (client !== 'sqlite') {
    return {
      connection: {
        client,
        connection: {
          host: env('DATABASE_HOST', '127.0.0.1'),
          port: env.int('DATABASE_PORT', client === 'postgres' ? 5432 : 3306),
          database: env('DATABASE_NAME', 'shield'),
          user: env('DATABASE_USERNAME', 'shield'),
          password: env('DATABASE_PASSWORD', 'shield'),
          // Test servers on this machine have no TLS.
          ...(client === 'mysql' ? { allowPublicKeyRetrieval: true } : {}),
        },
      },
    };
  }
  return {
    connection: {
      client,
      connection: {
        filename: env('DATABASE_FILENAME', path.join(__dirname, '..', '.tmp', 'data.db')),
      },
      useNullAsDefault: true,
    },
  };
};
