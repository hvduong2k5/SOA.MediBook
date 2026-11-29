import { HttpStatus } from '@nestjs/common';
import { AppConfig } from '../config';
import { ProblemException, ProblemFieldError } from './problem-details';

export function validationProblem(errors: ProblemFieldError[]): ProblemException {
  return new ProblemException(
    HttpStatus.UNPROCESSABLE_ENTITY,
    'VALIDATION_ERROR',
    'Dữ liệu đầu vào vi phạm quy tắc kiểm tra.',
    errors,
  );
}

/** Page/size from the query (contract: page from 0, size bounded by config). Throws 422 when size is too large. */
export function resolvePage(
  q: { page?: number; size?: number },
  pagination: AppConfig['pagination'],
): { page: number; size: number } {
  const size = q.size ?? pagination.defaultSize;
  if (size > pagination.maxSize) {
    throw validationProblem([{ field: 'size', reason: `size must not be greater than ${pagination.maxSize}` }]);
  }
  return { page: q.page ?? 0, size };
}

export function pageMeta(page: number, size: number, totalElements: number) {
  return { page, size, totalElements, totalPages: Math.ceil(totalElements / size) };
}

/** Builds a parameterised WHERE clause; `?` in each condition is replaced by the next $n placeholder. */
export class WhereBuilder {
  readonly params: unknown[] = [];
  private readonly conditions: string[] = [];

  constructor(initial: unknown[] = []) {
    this.params.push(...initial);
  }

  /** Adds a condition only when value is defined. */
  add(sql: string, value: unknown): this {
    if (value === undefined) return this;
    this.params.push(value);
    this.conditions.push(sql.replace('?', `$${this.params.length}`));
    return this;
  }

  /** Adds `(a OR b ...)`; each part's `?` takes its own value. */
  any(parts: { sql: string; value: unknown }[]): this {
    const sqls = parts.map((part) => {
      this.params.push(part.value);
      return part.sql.replace('?', `$${this.params.length}`);
    });
    this.conditions.push(`(${sqls.join(' OR ')})`);
    return this;
  }

  /** Adds a condition with no parameter. */
  raw(sql: string): this {
    this.conditions.push(sql);
    return this;
  }

  get clause(): string {
    return this.conditions.length > 0 ? `WHERE ${this.conditions.join(' AND ')}` : '';
  }

  /** Placeholder for an extra parameter appended after the WHERE parameters (LIMIT, OFFSET...). */
  next(value: unknown): string {
    this.params.push(value);
    return `$${this.params.length}`;
  }
}
