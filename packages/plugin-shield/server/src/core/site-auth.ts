import type { Areas } from './request';

/**
 * Where the site's own users log in, sign up and ask for mail: with Users & Permissions, and with
 * the End Users plugin, which uses the addresses of Better Auth. A project has one of the two.
 * The addresses of the other do not exist there, so there is no need to know which one it is.
 */
export const createSiteAuth = ({ rest: prefix }: Pick<Areas, 'rest'>) => {
  const rest = prefix === '/' ? '' : prefix;
  const auth = `${rest}/auth`;
  const under = (...names: string[]) => names.map((name) => `${auth}/${name}`);

  return {
    /** With the part of the body that says who it is. */
    logins: new Map([
      [`${auth}/local`, 'identifier'],
      [`${auth}/sign-in/email`, 'email'],
      [`${auth}/sign-in/username`, 'username'],
      [`${auth}/sign-in/email-otp`, 'email'],
    ]),
    signUps: new Set(under('local/register', 'sign-up/email')),
    resetRequests: under(
      'forgot-password',
      'request-password-reset',
      'forget-password/email-otp',
      'email-otp/request-password-reset'
    ),
    /** Other mail anyone can have sent to someone: login links and codes, confirmations. */
    mailRequests: under(
      'email-otp/send-verification-otp',
      'sign-in/magic-link',
      'send-verification-email',
      'send-email-confirmation'
    ),
    /**
     * The mail above that holds a code to type in. A few wrong tries use a code up, so whoever
     * limits new ones helps a stranger to keep the owner out.
     */
    codeRequests: new Set(
      under(
        'email-otp/send-verification-otp',
        'email-otp/request-password-reset',
        'forget-password/email-otp'
      )
    ),
    resets: under('reset-password', 'email-otp/reset-password'),

    /** What someone who has an account needs to log in and out. */
    sessions: under(
      'local',
      'refresh',
      'logout',
      'sign-in/email',
      'sign-in/username',
      'sign-out',
      'two-factor/verify-totp',
      'two-factor/verify-otp',
      'two-factor/verify-backup-code',
      'two-factor/send-otp',
      'passkey/verify-authentication'
    ),
    /**
     * Most reads here create an account or sign someone in: the links in mails, and what login
     * providers send people back to. These are the ones that only read.
     */
    actingReads: [auth, `${rest}/connect`],
    plainReads: new Set(under('get-session', 'passkey/generate-authenticate-options')),
  };
};
