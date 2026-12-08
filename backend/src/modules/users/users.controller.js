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

    async changeEmail(req, res) {
      await service.requestEmailChange(req.user, req.validated.body);
      res.json({ data: { message: 'A confirmation code has been sent to your new email address.' } });
    },

    async confirmEmailChange(req, res) {
      await service.confirmEmailChange(req.user, req.validated.body, clientInfo(req));
      res.json({ data: { message: 'Your email has been changed. Please log in again with your new email.' } });
    },

    async requestDeletion(req, res) {
      const request = await service.requestDeletion(req.user, req.validated.body, clientInfo(req));
      res.status(201).json({ data: { request } });
    },
  };
}
