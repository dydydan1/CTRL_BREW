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
  };
}
