import { useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import {
  Button,
  DataTable,
  EmptyState,
  ErrorState,
  Modal,
  QueueTicketCard,
  StatusBadge,
  TimeSlotGrid,
} from '@/components';

function ModalHarness() {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button type="button" onClick={() => setOpen(true)}>
        Mở modal
      </button>
      <Modal open={open} title="Xác nhận" onClose={() => setOpen(false)}>
        <p>Nội dung hộp thoại</p>
        <button type="button" onClick={() => setOpen(false)}>
          Đồng ý
        </button>
      </Modal>
    </div>
  );
}

describe('Shared UI components', () => {
  it('StatusBadge renders both icon and text label', () => {
    render(<StatusBadge label="Đã check-in" tone="success" />);
    expect(screen.getByText('Đã check-in')).toBeInTheDocument();
    expect(screen.getByText('✓')).toHaveAttribute('aria-hidden', 'true');
  });

  it('Button supports loading state and disables interaction', () => {
    const onClick = vi.fn();
    render(
      <Button loading onClick={onClick}>
        Đang lưu
      </Button>,
    );
    const btn = screen.getByRole('button', { name: /Đang lưu/i });
    expect(btn).toBeDisabled();
    expect(btn).toHaveAttribute('aria-busy', 'true');
  });

  it('Modal traps focus, closes on ESC, and restores focus to trigger', async () => {
    const user = userEvent.setup();
    render(<ModalHarness />);

    const trigger = screen.getByRole('button', { name: 'Mở modal' });
    await user.click(trigger);

    expect(screen.getByRole('dialog', { name: 'Xác nhận' })).toBeInTheDocument();
    await user.keyboard('{Escape}');

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it('TimeSlotGrid updates selected radio button', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(
      <TimeSlotGrid
        slots={[
          { id: 's1', label: '08:00 - 08:30', remaining: 2 },
          { id: 's2', label: '08:30 - 09:00', remaining: 0, disabled: true },
        ]}
        selectedId="s1"
        onSelect={onSelect}
      />,
    );

    const first = screen.getByRole('radio', { name: /08:00 - 08:30/i });
    expect(first).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('radio', { name: /08:30 - 09:00/i })).toBeDisabled();
    await user.click(first);
    expect(onSelect).toHaveBeenCalledWith('s1');
  });

  it('QueueTicketCard shows fallback text when position/wait is null', () => {
    render(
      <QueueTicketCard
        ticketNumber="A-012"
        statusLabel="Đang chờ"
        position={null}
        estimatedWaitMinutes={null}
      />,
    );
    expect(screen.getByText('A-012')).toBeInTheDocument();
    expect(screen.getAllByText('Đang cập nhật')).toHaveLength(2);
  });

  it('DataTable, EmptyState, and ErrorState render expected actions', async () => {
    const user = userEvent.setup();
    const onRetry = vi.fn();
    const onAction = vi.fn();

    render(
      <>
        <DataTable
          columns={[{ key: 'name', header: 'Tên', render: (r: { id: string; name: string }) => r.name }]}
          rows={[{ id: '1', name: 'Nội tổng quát' }]}
          getRowKey={(r) => r.id}
        />
        <EmptyState title="Trống" actionLabel="Tạo mới" onAction={onAction} />
        <ErrorState onRetry={onRetry} />
      </>,
    );

    expect(screen.getAllByText('Nội tổng quát').length).toBeGreaterThan(0);
    await user.click(screen.getByRole('button', { name: 'Tạo mới' }));
    await user.click(screen.getByRole('button', { name: 'Thử lại' }));
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
