import type { PageMeta, PaginatedData, PaginatedResponse } from '@/types/common';

export interface PageParams {
  /** UI page, 1-based. */
  page?: number;
  /** Contract query name is `size`. */
  pageSize?: number;
}

/**
 * Apply UI pagination params to a contract query:
 * UI pages are 1-based, the contract is 0-based and uses `size`.
 */
export function applyPageParams(search: URLSearchParams, params?: PageParams): void {
  if (params?.page !== undefined) {
    search.set('page', String(Math.max(0, params.page - 1)));
  }
  if (params?.pageSize !== undefined) {
    search.set('size', String(params.pageSize));
  }
}

/** Normalize the contract `{ data, meta }` envelope into the UI `PaginatedResponse`. */
export function normalizePage<T>(res: PaginatedData<T>): PaginatedResponse<T> {
  const meta: PageMeta = res.meta ?? {
    page: 0,
    size: res.data.length,
    totalElements: res.data.length,
    totalPages: res.data.length > 0 ? 1 : 0,
  };
  return {
    items: res.data,
    page: meta.page + 1,
    pageSize: meta.size,
    total: meta.totalElements,
  };
}
