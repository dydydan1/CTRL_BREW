import { AppError } from '../utils/AppError.js';

// Validates request parts against Zod schemas and stores the parsed values on req.validated.
// Express 5 makes req.query read-only, so handlers read req.validated instead of the raw request.
export function validate(schemas) {
  return (req, res, next) => {
    const validated = {};
    const details = [];

    for (const part of ['params', 'query', 'body']) {
      if (!schemas[part]) continue;
      const result = schemas[part].safeParse(req[part] ?? {});
      if (result.success) {
        validated[part] = result.data;
      } else {
        for (const issue of result.error.issues) {
          details.push({ location: part, path: issue.path.join('.'), message: issue.message });
        }
      }
    }

    if (details.length > 0) {
      return next(new AppError(400, 'VALIDATION_ERROR', 'The request is invalid.', details));
    }

    req.validated = validated;
    next();
  };
}
