import './Pagination.css';

export interface PaginationProps {
  page: number;
  pageSize: number;
  total: number;
  onPageChange: (page: number) => void;
  itemLabel?: string;
  ariaLabel?: string;
}

export function Pagination({
  page,
  pageSize,
  total,
  onPageChange,
  itemLabel = 'mục',
  ariaLabel = 'Phân trang',
}: PaginationProps) {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const shown = Math.min(pageSize, Math.max(0, total - (page - 1) * pageSize));
  const pages = Array.from({ length: totalPages }, (_, i) => i + 1);

  if (total === 0) return null;

  return (
    <nav className="ui-pagination" aria-label={ariaLabel}>
      <span className="ui-pagination__summary">
        Trang {page} trên {totalPages} (Tổng cộng {shown} / {total} {itemLabel})
      </span>

      <div className="ui-pagination__pages">
        <button
          type="button"
          className="ui-pagination__btn"
          aria-label="Trang trước"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
        >
          ‹
        </button>

        {pages.map((num) => (
          <button
            key={num}
            type="button"
            className={`ui-pagination__btn ${num === page ? 'ui-pagination__btn--active' : ''}`.trim()}
            aria-label={`Trang ${num}`}
            aria-current={num === page ? 'page' : undefined}
            onClick={() => onPageChange(num)}
          >
            {num}
          </button>
        ))}

        <button
          type="button"
          className="ui-pagination__btn"
          aria-label="Trang sau"
          disabled={page >= totalPages}
          onClick={() => onPageChange(page + 1)}
        >
          ›
        </button>
      </div>
    </nav>
  );
}
