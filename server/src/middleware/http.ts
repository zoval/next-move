import type { NextFunction, Request, RequestHandler, Response } from 'express';

export const noopMiddleware: RequestHandler = (_req, _res, next) => {
  next();
};

// Express 4 ignores rejected promises in async handlers, so forward rejections to next(err).
export function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<void>
): RequestHandler {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

export interface HttpStatusError extends Error {
  statusCode: number;
}

export function hasHttpStatusCode(err: unknown): err is HttpStatusError {
  return (
    err instanceof Error &&
    typeof (err as Partial<HttpStatusError>).statusCode === 'number' &&
    Number.isInteger((err as Partial<HttpStatusError>).statusCode)
  );
}
