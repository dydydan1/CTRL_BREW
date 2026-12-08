const clientInfo = (req) => ({ userAgent: req.get('user-agent'), ipAddress: req.ip });

export function createAuthController(authService) {
  return {
    async login(req, res) {
      res.json({ data: await authService.login(req.validated.body, clientInfo(req)) });
    },

    async refresh(req, res) {
      res.json({ data: await authService.refresh(req.validated.body, clientInfo(req)) });
    },

    async logout(req, res) {
      await authService.logout(req.validated.body);
      res.status(204).end();
    },

    async register(req, res) {
      const user = await authService.register(req.validated.body);
      res.status(201).json({ data: { user } });
    },

    async verifyEmail(req, res) {
      const user = await authService.verifyEmail(req.validated.body);
      res.json({ data: { user } });
    },

    async resendVerification(req, res) {
      await authService.resendVerification(req.validated.body);
      res.json({ data: { message: 'If the account exists and is not verified yet, a new code has been sent.' } });
    },

    async forgotPassword(req, res) {
      await authService.forgotPassword(req.validated.body);
      res.json({ data: { message: 'If an account with this email exists, a reset code has been sent.' } });
    },

    async resetPassword(req, res) {
      await authService.resetPassword(req.validated.body, { ipAddress: req.ip, requestId: req.id });
      res.json({ data: { message: 'Your password has been changed. Please log in again.' } });
    },

    async cancelDeletion(req, res) {
      await authService.cancelDeletion(req.validated.body, { ipAddress: req.ip, requestId: req.id });
      res.json({ data: { message: 'Your deletion request is cancelled. You can log in again.' } });
    },
  };
}
