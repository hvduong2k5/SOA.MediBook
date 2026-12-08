export interface DataEnvelope<T> {
  data: T;
  requestId?: string;
}

/** UI view model: page is 1-based and kept flat for existing components. */
export interface PaginatedResponse<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
}

/** Contract pagination metadata (`PageMeta` in api-contract.yaml); `page` is 0-based. */
export interface PageMeta {
  page: number;
  size: number;
  totalElements: number;
  totalPages: number;
}

/** Contract list envelope: `{ data, meta }`. */
export interface PaginatedData<T> {
  data: T[];
  meta: PageMeta;
  requestId?: string;
}

export interface ProblemFieldError {
  field: string;
  message: string;
  code?: string;
}

/**
 * RFC 9457 Problem Details / MediBook ErrorEnvelope.
 * Always map UI error messages by `code`, never by comparing display `detail`/`title`.
 */
export interface ProblemDetails {
  type?: string;
  title?: string;
  status: number;
  detail?: string;
  instance?: string;
  code: string;
  traceId?: string;
  requestId?: string;
  errors?: ProblemFieldError[];
}
