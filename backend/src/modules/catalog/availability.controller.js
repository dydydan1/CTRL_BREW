const clientInfo = (req) => ({ ipAddress: req.ip, requestId: req.id });

export function createAvailabilityController(service) {
  return {
    async list(req, res) {
      res.json({ data: await service.list() });
    },

    async setProduct(req, res) {
      const { id } = req.validated.params;
      res.json({ data: { product: await service.setProduct(req.user, id, req.validated.body.isAvailable, clientInfo(req)) } });
    },

    async setChoice(req, res) {
      const { id } = req.validated.params;
      res.json({ data: { choice: await service.setChoice(req.user, id, req.validated.body.isAvailable, clientInfo(req)) } });
    },
  };
}
