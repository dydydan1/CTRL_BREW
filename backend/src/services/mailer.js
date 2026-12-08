// Development mailer: writes each email to the log so codes can be copied from the terminal.
// shortcut: no real delivery; replace with the chosen provider's transport before production (env.js blocks 'log' there).
export function createLogMailer(logger) {
  return {
    async send({ to, subject, text }) {
      logger.info({ email: { to, subject } }, `Email (not sent, EMAIL_TRANSPORT=log):\n${text}`);
    },
  };
}
