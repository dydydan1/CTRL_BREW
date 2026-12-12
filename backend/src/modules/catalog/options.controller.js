const clientInfo = (req) => ({ ipAddress: req.ip, requestId: req.id });

export function createOptionsController(service) {
  return {
    async listGroups(req, res) {
      res.json({ data: { optionGroups: await service.listGroups() } });
    },

    async createGroup(req, res) {
      const optionGroup = await service.createGroup(req.user, req.validated.body, clientInfo(req));
      res.status(201).json({ data: { optionGroup } });
    },

    async updateGroup(req, res) {
      const optionGroup = await service.updateGroup(req.user, req.validated.params.id, req.validated.body, clientInfo(req));
      res.json({ data: { optionGroup } });
    },

    async createChoice(req, res) {
      const choice = await service.createChoice(req.user, req.validated.params.id, req.validated.body, clientInfo(req));
      res.status(201).json({ data: { choice } });
    },

    async updateChoice(req, res) {
      const choice = await service.updateChoice(req.user, req.validated.params.id, req.validated.body, clientInfo(req));
      res.json({ data: { choice } });
    },
  };
}
