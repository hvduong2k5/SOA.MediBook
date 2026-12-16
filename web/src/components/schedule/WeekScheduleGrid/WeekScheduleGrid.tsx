import { StatusBadge, type BadgeTone } from '@/components/ui/StatusBadge/StatusBadge';
import './WeekScheduleGrid.css';

export interface WeekScheduleGridColumn {
  /** Ngày của cột, dạng `YYYY-MM-DD`. */
  date: string;
  /** Nhãn thứ trong tuần hiển thị ở header (ví dụ `T2`). */
  label: string;
  /** Nhãn phụ dưới header (ví dụ ngày/tháng). */
  subLabel?: string;
}

export interface WeekScheduleBlock {
  id: string;
  /** Giờ hiển thị trên block, ví dụ `08:00–12:00`. */
  timeLabel: string;
  statusLabel: string;
  statusTone?: BadgeTone;
  /** Dòng phụ riêng, ví dụ phòng khám. Chỉ render khi có giá trị. */
  roomLabel?: string;
  /** Dòng phụ riêng, ví dụ chuyên khoa. Chỉ render khi có giá trị. */
  specialtyLabel?: string;
  cancelled?: boolean;
}

export interface WeekScheduleLeaveChip {
  id: string;
  statusLabel: string;
  statusTone?: BadgeTone;
}

export interface WeekScheduleGridRow {
  id: string;
  /** Tiêu đề cột đầu của hàng (ví dụ tên bác sĩ). */
  title: string;
  blocksByDate?: Record<string, WeekScheduleBlock[]>;
  leavesByDate?: Record<string, WeekScheduleLeaveChip[]>;
}

export interface WeekScheduleGridProps {
  columns: WeekScheduleGridColumn[];
  rows: WeekScheduleGridRow[];
  firstColumnLabel?: string;
  /** Nhãn nút thêm ca ở ô trống (mặc định `+ Thêm ca`). */
  addLabel?: string;
  ariaLabel?: string;
  canAdd?: (row: WeekScheduleGridRow, date: string) => boolean;
  onAdd?: (rowId: string, date: string) => void;
  onSelectBlock?: (blockId: string) => void;
  rowTestId?: (row: WeekScheduleGridRow) => string;
  cellTestId?: (row: WeekScheduleGridRow, date: string) => string;
  blockTestId?: (block: WeekScheduleBlock) => string;
  addTestId?: (row: WeekScheduleGridRow, date: string) => string;
}

/**
 * Lưới lịch tuần dùng chung: hàng theo đối tượng, cột theo ngày. Mỗi ô ca hiện
 * giờ bắt đầu–kết thúc, chip trạng thái và các dòng phụ riêng (phòng khám,
 * chuyên khoa); ô trống hiện nút `+ Thêm ca` dạng dashed khi caller cho phép.
 * Component thuần hiển thị — không tự gọi API hay suy diễn nghiệp vụ.
 */
export function WeekScheduleGrid({
  columns,
  rows,
  firstColumnLabel = '',
  addLabel = '+ Thêm ca',
  ariaLabel,
  canAdd,
  onAdd,
  onSelectBlock,
  rowTestId,
  cellTestId,
  blockTestId,
  addTestId,
}: WeekScheduleGridProps) {
  return (
    <div className="week-schedule-grid-wrap">
      <table className="week-schedule-grid" aria-label={ariaLabel}>
        <thead>
          <tr>
            <th scope="col">{firstColumnLabel}</th>
            {columns.map((column) => (
              <th key={column.date} scope="col">
                <span className="week-schedule-grid__day">{column.label}</span>
                {column.subLabel && (
                  <span className="week-schedule-grid__date">{column.subLabel}</span>
                )}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id} data-testid={rowTestId?.(row)}>
              <td>
                <strong>{row.title}</strong>
              </td>
              {columns.map((column) => {
                const blocks = row.blocksByDate?.[column.date] ?? [];
                const leaves = row.leavesByDate?.[column.date] ?? [];
                const showAdd =
                  Boolean(onAdd) &&
                  blocks.length === 0 &&
                  leaves.length === 0 &&
                  (canAdd?.(row, column.date) ?? true);
                return (
                  <td key={column.date} data-testid={cellTestId?.(row, column.date)}>
                    <div className="week-schedule-grid__cell">
                      {blocks.map((block) => {
                        const content = (
                          <>
                            <span className="week-schedule-grid__time">{block.timeLabel}</span>
                            <StatusBadge
                              label={block.statusLabel}
                              tone={block.statusTone ?? 'neutral'}
                            />
                            {block.roomLabel && (
                              <span className="week-schedule-grid__line">{block.roomLabel}</span>
                            )}
                            {block.specialtyLabel && (
                              <span className="week-schedule-grid__line">
                                {block.specialtyLabel}
                              </span>
                            )}
                          </>
                        );
                        const className = `week-schedule-grid__block${
                          block.cancelled ? ' week-schedule-grid__block--cancelled' : ''
                        }`;
                        return onSelectBlock ? (
                          <button
                            key={block.id}
                            type="button"
                            data-testid={blockTestId?.(block)}
                            className={className}
                            onClick={() => onSelectBlock(block.id)}
                          >
                            {content}
                          </button>
                        ) : (
                          <div
                            key={block.id}
                            data-testid={blockTestId?.(block)}
                            className={className}
                          >
                            {content}
                          </div>
                        );
                      })}
                      {leaves.map((leave) => (
                        <div key={leave.id} className="week-schedule-grid__leave">
                          <StatusBadge
                            label={leave.statusLabel}
                            tone={leave.statusTone ?? 'neutral'}
                          />
                        </div>
                      ))}
                      {showAdd && (
                        <button
                          type="button"
                          className="week-schedule-grid__add"
                          data-testid={addTestId?.(row, column.date)}
                          onClick={() => onAdd?.(row.id, column.date)}
                        >
                          {addLabel}
                        </button>
                      )}
                    </div>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
