import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { adminPoliciesApi } from '@/api/endpoints/adminPolicies';
import { ApiError } from '@/api/errors';
import {
  Alert,
  Button,
  ErrorState,
  Modal,
  PageHeader,
  RealtimeConnectionBadge,
  Skeleton,
  StaffShell,
  StatusBadge,
} from '@/components';
import { useAuth } from '@/features/auth/AuthContext';
import { getNavItemsForRole, getStaffRoleLabel } from '@/features/auth/roles';
import { useRealtime } from '@/features/realtime/RealtimeContext';
import { usePageMeta } from '@/lib/seo';
import '../patient/PatientPages.css';

export function AdminPoliciesPage() {
  usePageMeta(
    'Chính sách booking & queue',
    'Cấu hình giới hạn đặt lịch, sức chứa slot, thời gian ân hạn và điểm ưu tiên hàng đợi.',
  );

  const { user, logout } = useAuth();
  const location = useLocation();
  const queryClient = useQueryClient();
  const { status: realtimeStatus, lastSyncAt } = useRealtime();

  const [maxAdvanceBookingDays, setMaxAdvanceBookingDays] = useState('30');
  const [defaultSlotDurationMinutes, setDefaultSlotDurationMinutes] = useState('30');
  const [defaultSlotCapacity, setDefaultSlotCapacity] = useState('1');
  const [reservationHoldMinutes, setReservationHoldMinutes] = useState('5');
  const [cancellationWindowMinutes, setCancellationWindowMinutes] = useState('60');

  const [gracePeriodMinutes, setGracePeriodMinutes] = useState('15');
  const [priorityStrategy, setPriorityStrategy] = useState('CHECKIN_THEN_APPOINTMENT');
  const [onTimePriorityScore, setOnTimePriorityScore] = useState('300');
  const [latePriorityScore, setLatePriorityScore] = useState('200');
  const [walkInPriorityScore, setWalkInPriorityScore] = useState('100');

  const [confirmKind, setConfirmKind] = useState<'booking' | 'queue' | null>(null);
  const [feedback, setFeedback] = useState<{ tone: 'success' | 'danger'; text: string } | null>(
    null,
  );

  const bookingPolicyQuery = useQuery({
    queryKey: ['admin', 'policy', 'booking'],
    queryFn: async () => (await adminPoliciesApi.getBookingPolicy()).data,
    enabled: Boolean(user),
  });

  const queuePolicyQuery = useQuery({
    queryKey: ['admin', 'policy', 'queue'],
    queryFn: async () => (await adminPoliciesApi.getQueuePolicy()).data,
    enabled: Boolean(user),
  });

  useEffect(() => {
    const bp = bookingPolicyQuery.data;
    if (!bp) return;
    setMaxAdvanceBookingDays(String(bp.maxAdvanceBookingDays));
    setDefaultSlotDurationMinutes(String(bp.defaultSlotDurationMinutes));
    setDefaultSlotCapacity(String(bp.defaultSlotCapacity));
    setReservationHoldMinutes(String(bp.reservationHoldMinutes ?? 5));
    setCancellationWindowMinutes(String(bp.cancellationWindowMinutes));
  }, [bookingPolicyQuery.data]);

  useEffect(() => {
    const qp = queuePolicyQuery.data;
    if (!qp) return;
    setGracePeriodMinutes(String(qp.gracePeriodMinutes));
    setPriorityStrategy(qp.priorityStrategy ?? 'CHECKIN_THEN_APPOINTMENT');
    setOnTimePriorityScore(String(qp.onTimePriorityScore));
    setLatePriorityScore(String(qp.latePriorityScore));
    setWalkInPriorityScore(String(qp.walkInPriorityScore));
  }, [queuePolicyQuery.data]);

  const bookingMutation = useMutation({
    mutationFn: async () => {
      const bp = bookingPolicyQuery.data;
      const maxDays = Number(maxAdvanceBookingDays);
      const slotDuration = Number(defaultSlotDurationMinutes);
      const slotCapacity = Number(defaultSlotCapacity);
      const holdMins = Number(reservationHoldMinutes);
      const cancelMins = Number(cancellationWindowMinutes);
      if (maxDays < 1 || maxDays > 365 || slotDuration < 5 || slotCapacity < 1) {
        throw new Error('Thông số chính sách đặt lịch không hợp lệ (ngày 1-365, slot >= 5 phút).');
      }
      return adminPoliciesApi.updateBookingPolicy({
        maxAdvanceBookingDays: maxDays,
        maxAdvanceCheckinDays: bp?.maxAdvanceCheckinDays ?? 0,
        minAdvanceBookingDays: bp?.minAdvanceBookingDays ?? 0,
        cancellationWindowMinutes: cancelMins,
        noShowThresholdMinutes: bp?.noShowThresholdMinutes ?? 15,
        allowOnlineCancellation: bp?.allowOnlineCancellation ?? true,
        allowOnlineReschedule: bp?.allowOnlineReschedule ?? true,
        defaultSlotDurationMinutes: slotDuration,
        defaultSlotCapacity: slotCapacity,
        reservationHoldMinutes: holdMins,
      });
    },
    onSuccess: async (res) => {
      setConfirmKind(null);
      setFeedback({
        tone: 'success',
        text: `Đã lưu chính sách đặt lịch (phiên bản v${res.data.version ?? 2}).`,
      });
      await queryClient.invalidateQueries({ queryKey: ['admin', 'policy', 'booking'] });
    },
    onError: (err) => {
      setConfirmKind(null);
      setFeedback({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Không thể cập nhật chính sách đặt lịch.',
      });
    },
  });

  const queueMutation = useMutation({
    mutationFn: async () => {
      const qp = queuePolicyQuery.data;
      const grace = Number(gracePeriodMinutes);
      const onTime = Number(onTimePriorityScore);
      const late = Number(latePriorityScore);
      const walkIn = Number(walkInPriorityScore);
      if (grace < 0 || grace > 120) {
        throw new Error('Thời gian ân hạn phải trong khoảng 0 - 120 phút.');
      }
      if (!(onTime > late && late > walkIn)) {
        throw new Error('Phải thỏa điều kiện: Điểm đúng giờ > Điểm đến trễ > Điểm Walk-in.');
      }
      return adminPoliciesApi.updateQueuePolicy({
        onTimePriorityScore: onTime,
        latePriorityScore: late,
        walkInPriorityScore: walkIn,
        gracePeriodMinutes: grace,
        averageConsultationMinutes: qp?.averageConsultationMinutes ?? 15,
        priorityStrategy,
      });
    },
    onSuccess: async (res) => {
      setConfirmKind(null);
      setFeedback({
        tone: 'success',
        text: `Đã lưu chính sách hàng đợi (phiên bản v${res.data.version ?? 2}).`,
      });
      await queryClient.invalidateQueries({ queryKey: ['admin', 'policy', 'queue'] });
    },
    onError: (err) => {
      setConfirmKind(null);
      setFeedback({
        tone: 'danger',
        text:
          err instanceof ApiError
            ? err.message
            : err instanceof Error
              ? err.message
              : 'Không thể cập nhật chính sách hàng đợi.',
      });
    },
  });

  if (!user) return null;

  const navItems = getNavItemsForRole(user, location.pathname);
  const roleLabel = getStaffRoleLabel(user);

  return (
    <StaffShell
      roleLabel={roleLabel}
      contextLabel="Scheduling Policy · GLOBAL"
      pageTitle="Chính sách booking & queue"
      navItems={navItems}
      user={user}
      onLogout={logout}
      topbarRight={<RealtimeConnectionBadge status={realtimeStatus} lastSyncAt={lastSyncAt} />}
    >
      <div className="patient-page">
        <PageHeader
          breadcrumbs={[{ label: 'Administration' }, { label: 'Chính sách booking & queue' }]}
          title="Chính sách đặt lịch và hàng đợi"
          subtitle="Cấu hình giới hạn tiếp nhận và quy tắc ưu tiên (seed sẵn mặc định; chỉnh sửa áp dụng cho lượt mới)."
        />

        {feedback ? <Alert tone={feedback.tone}>{feedback.text}</Alert> : null}

        <div className="doctor-workspace-grid">
          <section className="ui-card patient-panel" aria-label="Chính sách đặt lịch">
            <div className="patient-panel__head">
              <div>
                <h2 className="patient-panel__title">Chính sách đặt lịch</h2>
                <StatusBadge label="BOOKING POLICY" tone="info" />
              </div>
              {bookingPolicyQuery.data ? (
                <StatusBadge label={`v${bookingPolicyQuery.data.version ?? 1}`} tone="neutral" />
              ) : null}
            </div>

            {bookingPolicyQuery.isPending ? (
              <Skeleton height="220px" />
            ) : bookingPolicyQuery.isError ? (
              <ErrorState
                title="Không tải được chính sách đặt lịch"
                onRetry={() => void bookingPolicyQuery.refetch()}
              />
            ) : (
              <form
                className="patient-stack"
                onSubmit={(e) => {
                  e.preventDefault();
                  setConfirmKind('booking');
                }}
              >
                <div className="ui-field">
                  <label className="ui-field__label" htmlFor="policy-max-advance-days">
                    Số ngày tối đa được đặt trước
                  </label>
                  <input
                    id="policy-max-advance-days"
                    className="ui-input"
                    type="number"
                    min={1}
                    max={365}
                    value={maxAdvanceBookingDays}
                    onChange={(e) => setMaxAdvanceBookingDays(e.target.value)}
                  />
                </div>
                <div className="ui-field">
                  <label className="ui-field__label" htmlFor="policy-slot-duration">
                    Thời lượng mỗi slot (phút)
                  </label>
                  <input
                    id="policy-slot-duration"
                    className="ui-input"
                    type="number"
                    min={5}
                    max={120}
                    value={defaultSlotDurationMinutes}
                    onChange={(e) => setDefaultSlotDurationMinutes(e.target.value)}
                  />
                </div>
                <div className="ui-field">
                  <label className="ui-field__label" htmlFor="policy-slot-capacity">
                    Sức chứa mỗi slot
                  </label>
                  <input
                    id="policy-slot-capacity"
                    className="ui-input"
                    type="number"
                    min={1}
                    max={20}
                    value={defaultSlotCapacity}
                    onChange={(e) => setDefaultSlotCapacity(e.target.value)}
                  />
                </div>
                <div className="ui-field">
                  <label className="ui-field__label" htmlFor="policy-hold-minutes">
                    Thời hạn giữ chỗ (phút)
                  </label>
                  <input
                    id="policy-hold-minutes"
                    className="ui-input"
                    type="number"
                    min={1}
                    max={60}
                    value={reservationHoldMinutes}
                    onChange={(e) => setReservationHoldMinutes(e.target.value)}
                  />
                </div>
                <div className="ui-field">
                  <label className="ui-field__label" htmlFor="policy-cancel-window">
                    Cửa sổ hủy lịch trước giờ hẹn (phút)
                  </label>
                  <input
                    id="policy-cancel-window"
                    className="ui-input"
                    type="number"
                    min={0}
                    max={1440}
                    value={cancellationWindowMinutes}
                    onChange={(e) => setCancellationWindowMinutes(e.target.value)}
                  />
                </div>

                <Alert tone="warning">
                  Thay đổi thời lượng hoặc sức chứa slot có thể ảnh hưởng các slot chưa có lịch hẹn
                  đang mở.
                </Alert>

                <Button type="submit" variant="primary">
                  Lưu chính sách đặt lịch
                </Button>
              </form>
            )}
          </section>

          <section className="ui-card patient-panel" aria-label="Chính sách hàng đợi">
            <div className="patient-panel__head">
              <div>
                <h2 className="patient-panel__title">Chính sách hàng đợi</h2>
                <StatusBadge label="QUEUE POLICY" tone="success" />
              </div>
              {queuePolicyQuery.data ? (
                <StatusBadge label={`v${queuePolicyQuery.data.version ?? 1}`} tone="neutral" />
              ) : null}
            </div>

            {queuePolicyQuery.isPending ? (
              <Skeleton height="220px" />
            ) : queuePolicyQuery.isError ? (
              <ErrorState
                title="Không tải được chính sách hàng đợi"
                onRetry={() => void queuePolicyQuery.refetch()}
              />
            ) : (
              <form
                className="patient-stack"
                onSubmit={(e) => {
                  e.preventDefault();
                  setConfirmKind('queue');
                }}
              >
                <div className="patient-filters">
                  <div className="ui-field">
                    <label className="ui-field__label" htmlFor="policy-grace-minutes">
                      Thời gian ân hạn (phút)
                    </label>
                    <input
                      id="policy-grace-minutes"
                      className="ui-input"
                      type="number"
                      min={0}
                      max={120}
                      value={gracePeriodMinutes}
                      onChange={(e) => setGracePeriodMinutes(e.target.value)}
                    />
                  </div>
                  <div className="ui-field">
                    <label className="ui-field__label" htmlFor="policy-priority-strategy">
                      Chiến lược ưu tiên
                    </label>
                    <select
                      id="policy-priority-strategy"
                      className="ui-input"
                      value={priorityStrategy}
                      onChange={(e) => setPriorityStrategy(e.target.value)}
                    >
                      <option value="CHECKIN_THEN_APPOINTMENT">CHECKIN_THEN_APPOINTMENT</option>
                      <option value="PRIORITY_SCORE_DESC">PRIORITY_SCORE_DESC</option>
                    </select>
                  </div>
                </div>

                <div className="patient-info-box">
                  <h3 className="patient-info-box__title">Điểm ưu tiên đề xuất trong demo</h3>
                  <div className="patient-stack">
                    <div className="ui-field">
                      <label className="ui-field__label" htmlFor="policy-score-ontime">
                        Đúng giờ
                      </label>
                      <input
                        id="policy-score-ontime"
                        className="ui-input"
                        type="number"
                        min={0}
                        max={1000}
                        value={onTimePriorityScore}
                        onChange={(e) => setOnTimePriorityScore(e.target.value)}
                      />
                    </div>
                    <div className="ui-field">
                      <label className="ui-field__label" htmlFor="policy-score-late">
                        Đến trễ trong ân hạn
                      </label>
                      <input
                        id="policy-score-late"
                        className="ui-input"
                        type="number"
                        min={0}
                        max={1000}
                        value={latePriorityScore}
                        onChange={(e) => setLatePriorityScore(e.target.value)}
                      />
                    </div>
                    <div className="ui-field">
                      <label className="ui-field__label" htmlFor="policy-score-walkin">
                        Walk-in
                      </label>
                      <input
                        id="policy-score-walkin"
                        className="ui-input"
                        type="number"
                        min={0}
                        max={1000}
                        value={walkInPriorityScore}
                        onChange={(e) => setWalkInPriorityScore(e.target.value)}
                      />
                    </div>
                  </div>
                </div>

                <Button type="submit" variant="primary">
                  Lưu chính sách hàng đợi
                </Button>

                <p className="patient-panel__meta">
                  Các giá trị trên phải khớp policy backend. Thay đổi chính sách cập nhật sau khi
                  lưu; không có SSE event config chuyên biệt trong contract.
                </p>
              </form>
            )}
          </section>
        </div>
      </div>

      <Modal
        open={Boolean(confirmKind)}
        onClose={() => setConfirmKind(null)}
        title={
          confirmKind === 'booking'
            ? 'Xác nhận cập nhật chính sách đặt lịch'
            : 'Xác nhận cập nhật chính sách hàng đợi'
        }
        footer={
          <div className="patient-actions-row">
            <Button variant="secondary" onClick={() => setConfirmKind(null)}>
              Hủy
            </Button>
            <Button
              variant="primary"
              loading={bookingMutation.isPending || queueMutation.isPending}
              onClick={() => {
                if (confirmKind === 'booking') bookingMutation.mutate();
                if (confirmKind === 'queue') queueMutation.mutate();
              }}
            >
              Xác nhận lưu phiên bản mới
            </Button>
          </div>
        }
      >
        <p>
          {confirmKind === 'booking'
            ? 'Thay đổi chính sách đặt lịch có thể ảnh hưởng đến các slot đang mở và tạo phiên bản cấu hình mới.'
            : 'Chính sách hàng đợi mới chỉ áp dụng cho các lượt check-in sau thời điểm lưu; các ticket hiện tại giữ nguyên thứ tự.'}
        </p>
      </Modal>
    </StaffShell>
  );
}
