import { AppError } from '../utils/AppError.js';

export function notFoundHandler(req, res, next) {
  next(new AppError(404, 'NOT_FOUND', `Route ${req.method} ${req.path} does not exist.`));
}

// eslint-disable-next-line no-unused-vars
export function errorHandler(error, req, res, next) {
  let appError = error;

  if (!(error instanceof AppError)) {
    if (error.type === 'entity.parse.failed') {
      appError = new AppError(400, 'INVALID_JSON', 'The request body is not valid JSON.');
    } else if (error.type === 'entity.too.large') {
      appError = new AppError(413, 'PAYLOAD_TOO_LARGE', 'The request body is too large.');
    } else {
      // Unexpected failure: log the full error, show the client nothing internal.
      req.log?.error({ err: error }, 'Unhandled error');
      appError = new AppError(500, 'INTERNAL_ERROR', 'Something went wrong. Please try again.');
    }
  }

  res.status(appError.statusCode).json({
    error: {
      code: appError.code,
      message: appError.message,
      ...(appError.details ? { details: appError.details } : {}),
      requestId: req.id,
    },
  });
}
