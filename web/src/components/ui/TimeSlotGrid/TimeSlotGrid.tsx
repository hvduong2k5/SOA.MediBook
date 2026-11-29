import './TimeSlotGrid.css';

export interface TimeSlotItem {
  id: string;
  label: string;
  remaining?: number;
  disabled?: boolean;
}

export interface TimeSlotGridProps {
  slots: TimeSlotItem[];
  selectedId?: string;
  onSelect: (slotId: string) => void;
  ariaLabel?: string;
}

export function TimeSlotGrid({
  slots,
  selectedId,
  onSelect,
  ariaLabel = 'Chọn khung giờ khám',
}: TimeSlotGridProps) {
  return (
    <div role="radiogroup" aria-label={ariaLabel} className="ui-slot-grid">
      {slots.map((slot) => {
        const selected = slot.id === selectedId;
        return (
          <button
            key={slot.id}
            type="button"
            role="radio"
            aria-checked={selected}
            disabled={slot.disabled}
            onClick={() => onSelect(slot.id)}
            className={`ui-slot-grid__item ${selected ? 'ui-slot-grid__item--selected' : ''}`.trim()}
          >
            <div>{slot.label}</div>
            {slot.remaining !== undefined && (
              <div className="ui-slot-grid__remaining">Còn {slot.remaining} chỗ</div>
            )}
          </button>
        );
      })}
    </div>
  );
}
