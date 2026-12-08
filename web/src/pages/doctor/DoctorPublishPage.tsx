import { useMemo, useState } from 'react';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError } from '@/api/errors';
import { clinicalApi } from '@/api/endpoints/clinical';
import {
  Alert,
  Button,
  EmptyState,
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
import { generateUuid } from '@/lib/correlation';
import { usePageMeta } from '@/lib/seo';
import '../patient/PatientPages.css';

function formatDateTimeVi(iso?: string): string {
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

export function DoctorPublishPage() {
  usePageMeta(
    'Hoàn tất & công bố hồ sơ',
    'Kiểm tra checklist dữ liệu tối thiểu, hoàn tất lần khám và công bố phiên bản hồ sơ cho bệnh nhân.',
  );

  const { user, logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const { encounterId: paramEncounterId } = useParams<{ encounterId?: string }>();
  const [searchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const { status: realtimeStatus, lastSyncAt } = useRealtime();

  const [publishConfirmOpen, setPublishConfirmOpen] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: 'success' | 'danger'; text: string } | null>(
    null,
  );

  const encountersQuery = useQuery({
    queryKey: ['clinical', 'encounters', 'assigned', user?.doctorId],
    queryFn: () =>
      clinicalApi.listEncounters({ doctorId: user?.doctorId ?? undefined, pageSize: 20 }),
    enabled: Boolean(user),
  });

  const assignedEncounters = useMemo(
    () => encountersQuery.data?.items ?? [],
    [encountersQuery.data?.items],
  );

  const activeEncounterId =
    paramEncounterId ??
    searchParams.get('encounterId') ??
    assignedEncounters.find((e) => e.status === 'IN_PROGRESS' || e.status === 'COMPLETED')?.id ??
    assignedEncounters[0]?.id ??
    '';

  const summaryQuery = useQuery({
    queryKey: ['clinical', 'encounter-summary', activeEncounterId],
    queryFn: () => clinicalApi.getEncounterSummary(activeEncounterId),
    enabled: Boolean(activeEncounterId),
  });

  const versionsQuery = useQuery({
    queryKey: ['clinical', 'encounter-versions', activeEncounterId],
    queryFn: () => clinicalApi.listMedicalRecordVersions(activeEncounterId),
    enabled: Boolean(activeEncounterId && summaryQuery.isSuccess),
  });

  const canReadAudit = user?.permissions.includes('clinical.audit.read') ?? false;
  const auditQuery = useQuery({
    queryKey: ['clinical', 'encounter-audit-logs', activeEncounterId],
    queryFn: () => clinicalApi.listClinicalAuditLogs(activeEncounterId),
    enabled: Boolean(activeEncounterId && summaryQuery.isSuccess && canReadAudit),
  });

  const completeMutation = useMutation({
    mutationFn: () => clinicalApi.completeEncounter(activeEncounterId, generateUuid()),
    onSuccess: () => {
      setFeedback({
        tone: 'success',
        text: 'Đã hoàn tất lần khám. Sẵn sàng công bố hồ sơ cho bệnh nhân.',
      });
      void queryClient.invalidateQueries({ queryKey: ['clinical', 'encounter-summary', activeEncounterId] });
      void queryClient.invalidateQueries({ queryKey: ['clinical', 'encounter-audit-logs', activeEncounterId] });
    },
    onError: (err) => {
      setFeedback({
        tone: 'danger',
        text: err instanceof ApiError ? err.message : 'Không thể hoàn tất lần khám.',
      });
    },
  });

  const publishMutation = useMutation({
    mutationFn: () => clinicalApi.publishEncounter(activeEncounterId, generateUuid()),
    onSuccess: (version) => {
      setPublishConfirmOpen(false);
      setFeedback({
        tone: 'success',
        text: `Đã công bố hồ sơ thành công — Trạng thái PUBLISHED (phiên bản v${version.versionNumber}).`,
      });
      void queryClient.invalidateQueries({ queryKey: ['clinical', 'encounter-summary', activeEncounterId] });
      void queryClient.invalidateQueries({ queryKey: ['clinical', 'encounter-versions', activeEncounterId] });
      void queryClient.invalidateQueries({ queryKey: ['clinical', 'encounter-audit-logs', activeEncounterId] });
      void queryClient.invalidateQueries({ queryKey: ['clinical', 'encounters'] });
    },
    onError: (err) => {
      setPublishConfirmOpen(false);
      setFeedback({
        tone: 'danger',
        text: err instanceof ApiError ? err.message : 'Không thể công bố hồ sơ.',
      });
    },
  });

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  const navItems = user ? getNavItemsForRole(user, location.pathname) : [];
  const summary = summaryQuery.data;
  const encounter = summary?.encounter;
  const checklist = summary?.checklist ?? [];
  const passedCount = checklist.filter((c) => c.passed).length;
  const totalCount = checklist.length;
  const percent = totalCount > 0 ? Math.round((passedCount / totalCount) * 100) : 0;
  const isPublished = encounter?.status === 'PUBLISHED';

  return (
    <StaffShell
      roleLabel={user ? getStaffRoleLabel(user) : 'Bác sĩ'}
      pageTitle="Hoàn tất & công bố hồ sơ"
      navItems={navItems}
      user={user}
      onLogout={handleLogout}
      topbarRight={
        <div className="patient-header-actions">
          <RealtimeConnectionBadge status={realtimeStatus} lastSyncAt={lastSyncAt} />
        </div>
      }
    >
      <PageHeader
        title="Hoàn tất và công bố hồ sơ"
        subtitle="Kiểm tra dữ liệu, tạo version snapshot và công bố cho bệnh nhân"
        breadcrumbs={[
          { label: 'Clinical', href: '/doctor/queue' },
          { label: 'Hoàn tất & công bố hồ sơ' },
        ]}
        actions={
          encounter && (
            <div className="doctor-diag-encounter-pill">
              Mã đợt khám: <strong>{encounter.encounterCode ?? encounter.id.slice(0, 8)}</strong>
              {' | '}Bệnh nhân: <strong>{encounter.patientName ?? 'Bệnh nhân'}</strong>
            </div>
          )
        }
      />

      {feedback && (
        <div className="auth-card__alert">
          <Alert tone={feedback.tone}>{feedback.text}</Alert>
        </div>
      )}

      {summaryQuery.isLoading && <Skeleton height="240px" />}

      {summaryQuery.isError && (
        <ErrorState
          title="Không thể tải thông tin hoàn tất & công bố"
          description={
            summaryQuery.error instanceof ApiError
              ? summaryQuery.error.message
              : 'Chỉ bác sĩ được phân công mới truy cập được encounter này.'
          }
          onRetry={() => void summaryQuery.refetch()}
        />
      )}

      {!activeEncounterId && !encountersQuery.isLoading && (
        <EmptyState title="Chưa chọn lần khám" description="Vui lòng mở encounter được phân công." />
      )}

      {summary && encounter && (
        <div className="appointments-split">
          {/* Cột trái: Checklist + Lịch sử phiên bản + Audit log */}
          <div className="doctor-diag-right-col">
            <section className="patient-panel" aria-label="Checklist hoàn tất">
              <div className="reception-section-head">
                <div>
                  <h2 className="patient-panel__title">Checklist hoàn tất</h2>
                  <p className="public-card__meta">
                    Tiêu chuẩn kiểm duyệt bắt buộc trước khi khóa snapshot phiên bản
                  </p>
                </div>
                <StatusBadge
                  label={`${passedCount}/${totalCount} ĐẠT (${percent}%)`}
                  tone={percent === 100 ? 'success' : 'warning'}
                />
              </div>

              <div className="doctor-publish-progress" aria-hidden="true">
                <div
                  className="doctor-publish-progress__bar"
                  style={{ width: `${percent}%` }}
                />
              </div>

              <div className="doctor-leaves-list" aria-label="Danh sách tiêu chí checklist">
                {checklist.map((item) => (
                  <div key={item.key} className="reception-availability-card">
                    <div className="reception-availability-card__top">
                      <strong>{item.label}</strong>
                      <StatusBadge
                        label={item.passed ? 'ĐẠT' : 'CHƯA ĐẠT'}
                        tone={item.passed ? 'success' : 'danger'}
                      />
                    </div>
                    <p className="public-card__meta">{item.description}</p>
                  </div>
                ))}
              </div>
            </section>

            <section className="patient-panel" aria-label="Lịch sử phiên bản">
              <h2 className="patient-panel__title">Lịch sử phiên bản</h2>
              {(versionsQuery.data ?? []).length === 0 ? (
                <EmptyState title="Chưa có phiên bản snapshot nào được công bố" />
              ) : (
                <div className="doctor-leaves-list">
                  {(versionsQuery.data ?? []).map((v) => (
                    <div key={v.versionId} className="reception-availability-card">
                      <div className="reception-availability-card__top">
                        <strong>Phiên bản v{v.versionNumber}</strong>
                        <StatusBadge label={v.status} tone="success" />
                      </div>
                      <p className="public-card__meta">
                        Công bố bởi {v.publishedByName ?? 'Bác sĩ'} lúc{' '}
                        {formatDateTimeVi(v.publishedAt)}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {canReadAudit && (
              <section className="patient-panel" aria-label="Nhật ký kiểm toán">
                <h2 className="patient-panel__title">Nhật ký kiểm toán</h2>
                {(auditQuery.data ?? []).length === 0 ? (
                  <EmptyState title="Chưa có nhật ký kiểm toán" />
                ) : (
                  <div className="doctor-leaves-list">
                    {(auditQuery.data ?? []).map((log) => (
                      <div key={log.auditId} className="reception-availability-card">
                        <div className="reception-availability-card__top">
                          <strong>{log.action}</strong>
                          <span className="public-card__meta">{formatDateTimeVi(log.occurredAt)}</span>
                        </div>
                        <p className="public-card__meta">
                          {log.actorName} ({log.actorRole})
                          {log.detail ? ` · ${log.detail}` : ''}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}
          </div>

          {/* Cột phải: Xem trước hồ sơ & Nút hoàn tất / công bố */}
          <aside className="patient-panel" aria-label="Xem trước hồ sơ">
            <div className="reception-section-head">
              <h2 className="patient-panel__title">Xem trước hồ sơ</h2>
              <StatusBadge
                label={
                  isPublished
                    ? 'PUBLISHED'
                    : summary.canPublish
                      ? 'READY'
                      : 'INCOMPLETE'
                }
                tone={isPublished ? 'success' : summary.canPublish ? 'info' : 'warning'}
              />
            </div>

            <div className="appointments-detail-meta">
              <div className="reception-kv">
                <span>Mã ca khám</span>
                <strong>Encounter {encounter.encounterCode ?? encounter.id.slice(0, 8)}</strong>
              </div>
              <div className="reception-kv">
                <span>Phiên bản dự kiến</span>
                <strong>
                  v
                  {isPublished
                    ? Math.max(1, (versionsQuery.data ?? []).length)
                    : summary.nextVersionNumber}
                </strong>
              </div>
              <div className="reception-kv">
                <span>Chẩn đoán chính</span>
                <strong>{summary.primaryDiagnosis ?? 'Chưa có chẩn đoán'}</strong>
              </div>
              <div className="reception-kv">
                <span>Quyền hiển thị</span>
                <strong>Bệnh nhân xem sau PUBLISHED</strong>
              </div>
            </div>

            <div className="doctor-encounter-tab-stack">
              <Alert tone="info">
                Bệnh nhân chỉ có quyền truy cập hồ sơ khi trạng thái chuyển sang{' '}
                <strong>PUBLISHED</strong>. Sự kiện realtime chỉ chứa <code>encounterId</code> và{' '}
                <code>version</code>, không gửi dữ liệu PHI nhạy cảm.
              </Alert>

              {isPublished && (
                <Alert tone="success">
                  Hồ sơ đã được công bố (<strong>PUBLISHED</strong>) và đã khóa chỉnh sửa.
                </Alert>
              )}

              <div className="reception-verify-actions">
                <Button
                  type="button"
                  variant="outline"
                  disabled={
                    !summary.canComplete ||
                    encounter.status === 'COMPLETED' ||
                    isPublished ||
                    completeMutation.isPending
                  }
                  onClick={() => completeMutation.mutate()}
                >
                  Hoàn tất lần khám
                </Button>
                <Button
                  type="button"
                  disabled={!summary.canPublish || isPublished || publishMutation.isPending}
                  onClick={() => setPublishConfirmOpen(true)}
                >
                  Công bố hồ sơ
                </Button>
              </div>
            </div>
          </aside>
        </div>
      )}

      {/* Confirm Publish Modal */}
      <Modal
        open={publishConfirmOpen}
        onClose={() => setPublishConfirmOpen(false)}
        title="Xác nhận công bố hồ sơ"
      >
        <div className="reception-modal-form">
          <Alert tone="warning">
            Sau khi công bố (PUBLISHED), hồ sơ sẽ tạo snapshot bất biến (v
            {summary?.nextVersionNumber ?? 1}), không thể chỉnh sửa và bệnh nhân có thể xem kết quả.
          </Alert>
          <div className="reception-verify-actions">
            <Button
              type="button"
              variant="outline"
              onClick={() => setPublishConfirmOpen(false)}
            >
              Hủy
            </Button>
            <Button
              type="button"
              disabled={publishMutation.isPending}
              onClick={() => publishMutation.mutate()}
            >
              Xác nhận công bố
            </Button>
          </div>
        </div>
      </Modal>
    </StaffShell>
  );
}
