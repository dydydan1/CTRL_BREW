const clientInfo = (req) => ({ ipAddress: req.ip, requestId: req.id });

export function createProductsController(service) {
  const one = (res, product, status = 200) => res.status(status).json({ data: { product } });

  return {
    async listMenu(req, res) {
      res.json({ data: { products: await service.listMenu(req.validated.query) } });
    },

    async getMenuProduct(req, res) {
      one(res, await service.getMenuProduct(req.validated.params.id));
    },

    async getDetail(req, res) {
      one(res, await service.getDetail(req.validated.params.id));
    },

    async setOptionGroups(req, res) {
      one(res, await service.setOptionGroups(req.user, req.validated.params.id, req.validated.body, clientInfo(req)));
    },

    async listAll(req, res) {
      res.json({ data: { products: await service.listAll(req.validated.query) } });
    },

    async create(req, res) {
      one(res, await service.create(req.user, req.validated.body, clientInfo(req)), 201);
    },

    async update(req, res) {
      one(res, await service.update(req.user, req.validated.params.id, req.validated.body, clientInfo(req)));
    },

    async archive(req, res) {
      one(res, await service.archive(req.user, req.validated.params.id, clientInfo(req)));
    },

    async restore(req, res) {
      one(res, await service.restore(req.user, req.validated.params.id, clientInfo(req)));
    },
  };
}
