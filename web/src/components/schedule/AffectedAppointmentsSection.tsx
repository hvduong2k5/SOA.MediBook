import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { appointmentsApi } from '@/api/endpoints/appointments';
import { ApiError } from '@/api/errors';
import type { Appointment, ScheduleAffectedAppointment } from '@/api/types';
import { Alert, Button, EmptyState, ErrorState, Modal, Skeleton, StatusBadge } from '@/components';

export interface AffectedAppointmentsSectionProps {
  branchId?: string;
  doctorId?: string;
  canManage: boolean;
  allowCancelAction?: boolean;
  title?: string;
  /** Compact rendering inside a dropdown/popover instead of a full page card. */
  embedded?: boolean;
}

function formatDateTimeVi(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function AffectedAppointmentsSection({
  branchId,
  doctorId,
  canManage,
  allowCancelAction = false,
  title = 'Lịch hẹn bị ảnh hưởng (Cần xử lý)',
  embedded = false,
}: AffectedAppointmentsSectionProps) {
  const queryClient = useQueryClient();
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [detailAppointment, setDetailAppointment] = useState<Appointment | null>(null);
  const [cancelTarget, setCancelTarget] = useState<ScheduleAffectedAppointment | null>(null);
  const [cancelReason, setCancelReason] = useState('Bác sĩ thay đổi lịch khám; liên hệ sắp xếp lại');
  const [feedback, setFeedback] = useState<{ tone: 'success' | 'danger'; text: string } | null>(
    null,
  );

  const affectedQuery = useQuery({
    queryKey: ['affected-appointments', { branchId, doctorId, fromDate, toDate }],
    queryFn: () =>
      appointmentsApi.listAffectedAppointments({
        branchId: branchId || undefined,
        doctorId: doctorId || undefined,
        resolved: false,
        fromDate: fromDate || undefined,
        toDate: toDate || undefined,
        sort: 'detectedAt,desc',
      }),
  });

  const detailMutation = useMutation({
    mutationFn: async (appointmentId: string) => {
      const res = await appointmentsApi.getAppointment(appointmentId);
      return res.data;
    },
    onSuccess: (apt) => setDetailAppointment(apt),
    onError: (err) => {
      setFeedback({
        tone: 'danger',
        text: err instanceof ApiError ? err.message : 'Không tải được chi tiết lịch hẹn.',
      });
    },
  });

  const resolveMutation = useMutation({
    mutationFn: (affectedId: string) => appointmentsApi.resolveAffectedAppointment(affectedId),
    onSuccess: async () => {
      setFeedback({ tone: 'success', text: 'Đã đánh dấu lịch hẹn bị ảnh hưởng là đã xử lý.' });
      await queryClient.invalidateQueries({ queryKey: ['affected-appointments'] });
    },
    onError: (err) => {
      setFeedback({
        tone: 'danger',
        text: err instanceof ApiError ? err.message : 'Không thể đánh dấu đã xử lý.',
      });
    },
  });

  const cancelMutation = useMutation({
    mutationFn: async (item: ScheduleAffectedAppointment) => {
      await appointmentsApi.cancelAppointment(item.appointmentId, {
        reason: cancelReason.trim() || 'Bác sĩ thay đổi lịch khám',
      });
    },
    onSuccess: async () => {
      setCancelTarget(null);
      setFeedback({
        tone: 'success',
        text: 'Đã hủy lịch hẹn và tự động đánh dấu dòng ảnh hưởng là đã xử lý.',
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['affected-appointments'] }),
        queryClient.invalidateQueries({ queryKey: ['appointments'] }),
      ]);
    },
    onError: (err) => {
      setFeedback({
        tone: 'danger',
        text: err instanceof ApiError ? err.message : 'Không thể hủy lịch hẹn.',
      });
    },
  });

  const items = affectedQuery.data?.items ?? [];

  return (
    <section className={embedded ? 'patient-stack' : 'ui-card patient-panel'} aria-label={title}>
      <div className="patient-panel__head">
        <div>
          {embedded ? (
            <h3 className="schedule-section-label">{title.toUpperCase()}</h3>
          ) : (
            <h2 className="patient-panel__title">{title}</h2>
          )}
          <span className="patient-panel__meta">
            Sắp xếp theo phát hiện mới nhất · {items.length} lịch hẹn chưa xử lý
          </span>
        </div>
        <Button size="sm" variant="ghost" onClick={() => void affectedQuery.refetch()}>
          Làm mới
        </Button>
      </div>

      {feedback ? <Alert tone={feedback.tone}>{feedback.text}</Alert> : null}

      <div className="patient-filters">
        <div className="ui-field">
          <label className="ui-field__label" htmlFor="affected-from-date">
            Từ ngày khám
          </label>
          <input
            id="affected-from-date"
            className="ui-input"
            type="date"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
          />
        </div>
        <div className="ui-field">
          <label className="ui-field__label" htmlFor="affected-to-date">
            Đến ngày khám
          </label>
          <input
            id="affected-to-date"
            className="ui-input"
            type="date"
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
          />
        </div>
      </div>

      {affectedQuery.isPending ? (
        <Skeleton height="120px" />
      ) : affectedQuery.isError ? (
        <ErrorState
          title="Không tải được danh sách lịch hẹn bị ảnh hưởng"
          description={
            affectedQuery.error instanceof ApiError
              ? affectedQuery.error.message
              : 'Kiểm tra quyền appointment.read.all hoặc khoảng ngày lọc.'
          }
          onRetry={() => void affectedQuery.refetch()}
        />
      ) : items.length === 0 ? (
        <EmptyState
          title="Không có lịch hẹn bị ảnh hưởng chưa xử lý"
          description="Mọi lịch hẹn bị ảnh hưởng do thay đổi ca trong phạm vi đã được xử lý."
        />
      ) : (
        <div className="patient-table-wrap">
          <table className="patient-table">
            <thead>
              <tr>
                <th>Lịch hẹn</th>
                <th>Loại thay đổi</th>
                <th>Giờ khám dự kiến</th>
                {embedded ? null : <th>Phát hiện lúc</th>}
                <th>Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.affectedId}>
                  <td>
                    <code>{item.appointmentId.slice(0, 8)}…</code>
                  </td>
                  <td>
                    <StatusBadge label={item.changeType} tone="warning" />
                  </td>
                  <td>
                    <div>{formatDateTimeVi(item.scheduledAt)}</div>
                    {embedded ? (
                      <div className="patient-panel__meta">
                        Phát hiện lúc {formatDateTimeVi(item.detectedAt)}
                      </div>
                    ) : null}
                  </td>
                  {embedded ? null : <td>{formatDateTimeVi(item.detectedAt)}</td>}
                  <td>
                    <div className="patient-actions-row">
                      <Button
                        size="sm"
                        variant="ghost"
                        loading={detailMutation.isPending}
                        onClick={() => detailMutation.mutate(item.appointmentId)}
                      >
                        Chi tiết BN
                      </Button>
                      {canManage ? (
                        <>
                          {allowCancelAction ? (
                            <Button
                              size="sm"
                              variant="danger"
                              onClick={() => setCancelTarget(item)}
                            >
                              Hủy lịch
                            </Button>
                          ) : null}
                          <Button
                            size="sm"
                            variant="secondary"
                            loading={resolveMutation.isPending}
                            onClick={() => resolveMutation.mutate(item.affectedId)}
                          >
                            Đánh dấu đã xử lý
                          </Button>
                        </>
                      ) : null}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal
        open={Boolean(detailAppointment)}
        onClose={() => setDetailAppointment(null)}
        title="Thông tin lịch hẹn bị ảnh hưởng"
        footer={
          <Button variant="secondary" onClick={() => setDetailAppointment(null)}>
            Đóng
          </Button>
        }
      >
        {detailAppointment ? (
          <div className="patient-stack">
            <p>
              <strong>Mã lịch hẹn:</strong>{' '}
              {detailAppointment.appointmentCode ?? detailAppointment.id}
            </p>
            <p>
              <strong>Bệnh nhân:</strong>{' '}
              {detailAppointment.patientName ?? detailAppointment.patientId}
            </p>
            <p>
              <strong>Bác sĩ:</strong> {detailAppointment.doctorName ?? detailAppointment.doctorId}
            </p>
            <p>
              <strong>Trạng thái:</strong> {detailAppointment.status}
            </p>
          </div>
        ) : null}
      </Modal>

      <Modal
        open={Boolean(cancelTarget)}
        onClose={() => setCancelTarget(null)}
        title="Xác nhận hủy lịch hẹn bị ảnh hưởng"
        footer={
          <div className="patient-actions-row">
            <Button variant="secondary" onClick={() => setCancelTarget(null)}>
              Đóng
            </Button>
            <Button
              variant="danger"
              loading={cancelMutation.isPending}
              onClick={() => {
                if (cancelTarget) cancelMutation.mutate(cancelTarget);
              }}
            >
              Xác nhận hủy lịch
            </Button>
          </div>
        }
      >
        <div className="patient-stack">
          <div className="ui-field">
            <label className="ui-field__label" htmlFor="affected-cancel-reason">
              Lý do hủy lịch
            </label>
            <input
              id="affected-cancel-reason"
              className="ui-input"
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
            />
          </div>
        </div>
      </Modal>
    </section>
  );
}
