// Every error the API returns has the same shape:
// { error: { code, message, hint?, details?: [{ field, problem }] } }

export class ApiError extends Error {
  constructor(status, code, message, { hint, details } = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.hint = hint;
    this.details = details;
  }
}

export function errorBody(err) {
  const body = { code: err.code, message: err.message };
  if (err.hint) body.hint = err.hint;
  if (err.details && err.details.length) body.details = err.details;
  return { error: body };
}

export const notFound = (resource, id) =>
  new ApiError(404, `${resource}_not_found`, `No ${resource} exists with id "${id}".`, {
    hint: `List existing ${resource}s with GET /api/v1/${resource}s and use one of the returned ids.`,
  });

// Collects field-level problems, then throws one error listing all of them.
export class Problems {
  constructor() {
    this.shape = [];
    this.semantic = [];
  }
  bad(field, problem) {
    this.shape.push({ field, problem });
  }
  semanticBad(field, problem) {
    this.semantic.push({ field, problem });
  }
  throwIfAny(what) {
    if (this.shape.length) {
      const n = this.shape.length;
      throw new ApiError(400, 'validation_failed', `The ${what} is not valid: ${n} problem${n > 1 ? 's' : ''} found. ${this.shape[0].field}: ${this.shape[0].problem}`, {
        hint: 'See "details" for every problem and docs/API.md for the expected format.',
        details: this.shape.slice(0, 25),
      });
    }
    if (this.semantic.length) {
      const n = this.semantic.length;
      throw new ApiError(422, 'unprocessable', `The ${what} is well-formed but musically inconsistent: ${this.semantic[0].field}: ${this.semantic[0].problem}`, {
        hint: 'Fix the listed problems; every bar of every staff must be completely filled with notes and rests.',
        details: this.semantic.slice(0, 25),
      });
    }
  }
}
