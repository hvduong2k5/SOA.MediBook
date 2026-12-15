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

interface PolicyNumberFieldProps {
  id: string;
  label: string;
  unit: string;
  hint?: string;
  value: string;
  min?: number;
  max?: number;
  onChange: (value: string) => void;
}

function PolicyNumberField({ id, label, unit, hint, value, min, max, onChange }: PolicyNumberFieldProps) {
  return (
    <div className="ui-field">
      <label className="ui-field__label" htmlFor={id}>
        {label}
      </label>
      <div className="policy-unit-input">
        <input
          id={id}
          className="ui-input"
          type="number"
          min={min}
          max={max}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
        <span className="policy-unit-input__unit" aria-hidden="true">
          {unit}
        </span>
      </div>
      {hint ? <p className="patient-panel__meta">{hint}</p> : null}
    </div>
  );
}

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

  const [confirmKind, setConfirmKind] = useState<'booking' | 'queue' | 'both' | null>(null);
  const [savingBoth, setSavingBoth] = useState(false);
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

  const saveBothPolicies = async () => {
    setSavingBoth(true);
    try {
      await bookingMutation.mutateAsync();
      await queueMutation.mutateAsync();
      setFeedback({
        tone: 'success',
        text: 'Đã lưu chính sách đặt lịch và hàng đợi (phiên bản mới).',
      });
    } catch {
      // onError của từng mutation đã đặt feedback tương ứng.
    } finally {
      setSavingBoth(false);
      setConfirmKind(null);
    }
  };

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
          subtitle="Cấu hình slot capacity, grace period và thứ tự ưu tiên hàng đợi."
          actions={<span className="catalog-feature-badge">AD04</span>}
        />

        <Alert tone="warning">
          Thay đổi chính sách sẽ áp dụng cho các lượt đặt lịch và hàng đợi mới; các lượt đã tạo
          trước đó giữ nguyên cấu hình tại thời điểm khởi tạo. Chính sách có thể được seed từ hệ
          thống.
        </Alert>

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
                  setConfirmKind('both');
                }}
              >
                <PolicyNumberField
                  id="policy-max-advance-days"
                  label="Số ngày tối đa được đặt trước"
                  unit="ngày"
                  hint="Cho phép người bệnh đặt lịch trước tối đa khoảng này."
                  min={1}
                  max={365}
                  value={maxAdvanceBookingDays}
                  onChange={setMaxAdvanceBookingDays}
                />
                <PolicyNumberField
                  id="policy-slot-duration"
                  label="Thời lượng mỗi slot"
                  unit="phút"
                  hint="Thời lượng mỗi khung giờ khám (ví dụ: 15 hoặc 30 phút)."
                  min={5}
                  max={120}
                  value={defaultSlotDurationMinutes}
                  onChange={setDefaultSlotDurationMinutes}
                />
                <PolicyNumberField
                  id="policy-slot-capacity"
                  label="Sức chứa mỗi slot"
                  unit="lượt"
                  hint="Số lượt được đăng ký cùng một slot."
                  min={1}
                  max={20}
                  value={defaultSlotCapacity}
                  onChange={setDefaultSlotCapacity}
                />
                <PolicyNumberField
                  id="policy-hold-minutes"
                  label="Thời hạn giữ chỗ"
                  unit="phút"
                  hint="Thời hạn hệ thống giữ slot sau khi tạo reservation."
                  min={1}
                  max={60}
                  value={reservationHoldMinutes}
                  onChange={setReservationHoldMinutes}
                />
                <PolicyNumberField
                  id="policy-cancel-window"
                  label="Cửa sổ hủy lịch trước giờ hẹn"
                  unit="phút"
                  hint="Phải hủy lịch trước giờ hẹn ít nhất khoảng này."
                  min={0}
                  max={1440}
                  value={cancellationWindowMinutes}
                  onChange={setCancellationWindowMinutes}
                />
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
                  setConfirmKind('both');
                }}
              >
                <PolicyNumberField
                  id="policy-grace-minutes"
                  label="Grace period"
                  unit="phút"
                  hint="Thời gian ân hạn cho phép check-in sau giờ hẹn mà vẫn giữ trạng thái đúng giờ."
                  min={0}
                  max={120}
                  value={gracePeriodMinutes}
                  onChange={setGracePeriodMinutes}
                />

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
                    <option value="PRIORITY_SCORE_DESC">
                      PRIORITY_SCORE (Ưu tiên theo điểm số)
                    </option>
                    <option value="CHECKIN_THEN_APPOINTMENT">
                      CHECKIN_THEN_APPOINTMENT (Ưu tiên check-in trước)
                    </option>
                  </select>
                  <p className="patient-panel__meta">
                    Thuật toán sắp xếp thứ tự gọi số trong hàng đợi.
                  </p>
                </div>

                <PolicyNumberField
                  id="policy-score-ontime"
                  label="Điểm ưu tiên đúng giờ"
                  unit="điểm"
                  min={0}
                  max={1000}
                  value={onTimePriorityScore}
                  onChange={setOnTimePriorityScore}
                />
                <PolicyNumberField
                  id="policy-score-late"
                  label="Điểm ưu tiên đến trễ"
                  unit="điểm"
                  min={0}
                  max={1000}
                  value={latePriorityScore}
                  onChange={setLatePriorityScore}
                />
                <PolicyNumberField
                  id="policy-score-walkin"
                  label="Điểm ưu tiên Walk-in"
                  unit="điểm"
                  min={0}
                  max={1000}
                  value={walkInPriorityScore}
                  onChange={setWalkInPriorityScore}
                />

                <Alert tone="info" title="Minh họa điểm ưu tiên demo">
                  Khi sử dụng chiến lược <code>PRIORITY_SCORE</code>, người bệnh check-in đúng giờ
                  nhận <strong>{onTimePriorityScore} điểm</strong>, đến trễ nhận{' '}
                  <strong>{latePriorityScore} điểm</strong> — đảm bảo lượt đúng giờ được xếp trước
                  trong hàng đợi.
                </Alert>
              </form>
            )}
          </section>
        </div>

        <div className="policy-save-row">
          <Button
            type="button"
            variant="primary"
            loading={savingBoth || bookingMutation.isPending || queueMutation.isPending}
            disabled={bookingPolicyQuery.isPending || queuePolicyQuery.isPending}
            onClick={() => setConfirmKind('both')}
          >
            Lưu chính sách
          </Button>
        </div>
      </div>

      <Modal
        open={Boolean(confirmKind)}
        onClose={() => setConfirmKind(null)}
        title={
          confirmKind === 'booking'
            ? 'Xác nhận cập nhật chính sách đặt lịch'
            : confirmKind === 'queue'
              ? 'Xác nhận cập nhật chính sách hàng đợi'
              : 'Xác nhận cập nhật chính sách'
        }
        footer={
          <div className="patient-actions-row">
            <Button variant="secondary" onClick={() => setConfirmKind(null)}>
              Hủy
            </Button>
            <Button
              variant="primary"
              loading={savingBoth || bookingMutation.isPending || queueMutation.isPending}
              onClick={() => {
                if (confirmKind === 'booking') bookingMutation.mutate();
                else if (confirmKind === 'queue') queueMutation.mutate();
                else void saveBothPolicies();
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
            : confirmKind === 'queue'
              ? 'Chính sách hàng đợi mới chỉ áp dụng cho các lượt check-in sau thời điểm lưu; các ticket hiện tại giữ nguyên thứ tự.'
              : 'Thay đổi chính sách sẽ áp dụng cho các lượt đặt lịch và hàng đợi mới; các lượt đã tạo trước đó giữ nguyên cấu hình tại thời điểm khởi tạo.'}
        </p>
      </Modal>
    </StaffShell>
  );
}
