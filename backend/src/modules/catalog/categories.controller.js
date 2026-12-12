const clientInfo = (req) => ({ ipAddress: req.ip, requestId: req.id });

export function createCategoriesController(service) {
  return {
    async listMenu(req, res) {
      res.json({ data: { categories: await service.listMenu() } });
    },

    async listAll(req, res) {
      res.json({ data: { categories: await service.listAll() } });
    },

    async create(req, res) {
      const category = await service.create(req.user, req.validated.body, clientInfo(req));
      res.status(201).json({ data: { category } });
    },

    async update(req, res) {
      const category = await service.update(req.user, req.validated.params.id, req.validated.body, clientInfo(req));
      res.json({ data: { category } });
    },
  };
}
