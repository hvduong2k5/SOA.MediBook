import type { ReactNode } from 'react';
import { Button } from '@/components/ui/Button/Button';
import './DataTable.css';

export interface DataTableColumn<T> {
  key: string;
  header: string;
  render: (row: T) => ReactNode;
}

export interface DataTableProps<T> {
  columns: DataTableColumn<T>[];
  rows: T[];
  getRowKey: (row: T) => string;
  page?: number;
  pageSize?: number;
  total?: number;
  onPageChange?: (nextPage: number) => void;
  emptyText?: string;
}

export function DataTable<T>({
  columns,
  rows,
  getRowKey,
  page = 1,
  pageSize = 20,
  total,
  onPageChange,
  emptyText = 'Không có dữ liệu.',
}: DataTableProps<T>) {
  if (rows.length === 0) {
    return <div className="ui-table-empty">{emptyText}</div>;
  }

  const totalPages = total !== undefined ? Math.max(1, Math.ceil(total / pageSize)) : 1;

  return (
    <div>
      <div className="ui-table-wrap">
        <table className="ui-table">
          <thead>
            <tr>
              {columns.map((col) => (
                <th key={col.key} scope="col">
                  {col.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={getRowKey(row)}>
                {columns.map((col) => (
                  <td key={col.key}>{col.render(row)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Mobile card fallback (< 768px) */}
      <div className="ui-table-cards">
        {rows.map((row) => (
          <div key={getRowKey(row)} className="ui-table-card">
            {columns.map((col) => (
              <div key={col.key} className="ui-table-card__row">
                <span className="ui-table-card__label">{col.header}</span>
                <span>{col.render(row)}</span>
              </div>
            ))}
          </div>
        ))}
      </div>

      {onPageChange && total !== undefined && totalPages > 1 && (
        <div className="ui-table-pagination">
          <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => onPageChange(page - 1)}>
            Trước
          </Button>
          <span className="ui-table-pagination__info">
            Trang {page} / {totalPages}
          </span>
          <Button variant="outline" size="sm" disabled={page >= totalPages} onClick={() => onPageChange(page + 1)}>
            Sau
          </Button>
        </div>
      )}
    </div>
  );
}
