module.exports = ({ env }) => ({
  auth: { secret: env('ADMIN_JWT_SECRET', 'playground-admin-secret') },
  apiToken: { salt: env('API_TOKEN_SALT', 'playground-salt') },
  transfer: { token: { salt: env('TRANSFER_TOKEN_SALT', 'playground-transfer-salt') } },
  secrets: { encryptionKey: env('ENCRYPTION_KEY', 'playground-encryption-key-32-chars') },
  // The plugin is under test, not Strapi's own limiter.
  rateLimit: { enabled: env.bool('ADMIN_RATE_LIMIT', false) },
  ...global.__playground?.admin,
});
