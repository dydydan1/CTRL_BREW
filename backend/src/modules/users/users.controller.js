const clientInfo = (req) => ({ ipAddress: req.ip, requestId: req.id });

export function createUsersController(service) {
  return {
    async getMe(req, res) {
      res.json({ data: { user: await service.getMe(req.user.id) } });
    },

    async updateMe(req, res) {
      res.json({ data: { user: await service.updateMe(req.user, req.validated.body, clientInfo(req)) } });
    },

    async changePassword(req, res) {
      await service.changePassword(req.user, req.validated.body, clientInfo(req));
      res.json({ data: { message: 'Your password has been changed. Please log in again.' } });
    },

    async deactivate(req, res) {
      await service.deactivate(req.user, req.validated.body, clientInfo(req));
      res.json({ data: { message: 'Your account is deactivated. Log in again at any time to reactivate it.' } });
    },
  };
}
