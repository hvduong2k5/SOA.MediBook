import { useMemo, useState } from 'react';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError } from '@/api/errors';
import { clinicalApi } from '@/api/endpoints/clinical';
import {
  Alert,
  Button,
  ConfirmModal,
  EmptyState,
  ErrorState,
  PageHeader,
  PublishChecklist,
  RealtimeConnectionBadge,
  Select,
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
import './DoctorPublishPage.css';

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
  const [publishError, setPublishError] = useState<string | null>(null);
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
    onSuccess: (published) => {
      setPublishConfirmOpen(false);
      setPublishError(null);
      setFeedback({
        tone: 'success',
        text: `Đã công bố hồ sơ thành công — Trạng thái PUBLISHED${
          published.recordVersion ? ` (phiên bản v${published.recordVersion})` : ''
        }.`,
      });
      void queryClient.invalidateQueries({ queryKey: ['clinical', 'encounter-summary', activeEncounterId] });
      void queryClient.invalidateQueries({ queryKey: ['clinical', 'encounter-versions', activeEncounterId] });
      void queryClient.invalidateQueries({ queryKey: ['clinical', 'encounter-audit-logs', activeEncounterId] });
      void queryClient.invalidateQueries({ queryKey: ['clinical', 'encounters'] });
    },
    onError: (err) => {
      // Keep the confirmation popup open and surface the error inside it.
      setPublishError(err instanceof ApiError ? err.message : 'Không thể công bố hồ sơ.');
    },
  });

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  const handleEncounterChange = (encounterId: string) => {
    if (!encounterId) return;
    setPublishError(null);
    navigate(`/doctor/encounters/${encounterId}/publish`);
  };

  const openPublishConfirm = () => {
    setPublishError(null);
    setPublishConfirmOpen(true);
  };

  const closePublishConfirm = () => {
    setPublishConfirmOpen(false);
    setPublishError(null);
  };

  const navItems = user ? getNavItemsForRole(user, location.pathname) : [];
  const summary = summaryQuery.data;
  const encounter = summary?.encounter;
  const checklist = summary?.checklist ?? [];
  const isPublished = encounter?.status === 'PUBLISHED';

  const encounterOptions = assignedEncounters.map((e) => ({
    value: e.id,
    label: `${e.encounterCode ?? e.id.slice(0, 8)} · ${e.patientName ?? 'Bệnh nhân'}`,
  }));
  if (
    activeEncounterId &&
    encounter &&
    !assignedEncounters.some((e) => e.id === activeEncounterId)
  ) {
    encounterOptions.unshift({
      value: encounter.id,
      label: `${encounter.encounterCode ?? encounter.id.slice(0, 8)} · ${encounter.patientName ?? 'Bệnh nhân'}`,
    });
  }

  const summaryText =
    encounter?.summary?.trim() ||
    encounter?.chiefComplaint?.trim() ||
    (summary && summary.notesCount > 0
      ? `Đã ghi nhận ${summary.notesCount} ghi chú chuyên môn.`
      : 'Chưa có tóm tắt lần khám.');
  const primaryDiagnosisText =
    summary?.primaryDiagnosis ?? encounter?.diagnosis ?? 'Chưa có chẩn đoán';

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
          <div className="dp-encounter-select">
            <label htmlFor="doctor-publish-encounter">Encounter được phân công</label>
            <Select
              id="doctor-publish-encounter"
              value={activeEncounterId}
              disabled={encountersQuery.isLoading}
              placeholder={
                assignedEncounters.length === 0 && !encounter
                  ? 'Chưa có encounter được phân công'
                  : undefined
              }
              options={encounterOptions}
              onChange={(e) => handleEncounterChange(e.target.value)}
            />
          </div>
        }
      />

      {feedback && (
        <div className="dp-feedback">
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
        encountersQuery.isError ? (
          <ErrorState
            title="Không thể tải danh sách encounter được phân công"
            description={
              encountersQuery.error instanceof ApiError
                ? encountersQuery.error.message
                : 'Không thể tải danh sách encounter. Vui lòng thử lại.'
            }
            onRetry={() => void encountersQuery.refetch()}
          />
        ) : (
          <EmptyState title="Chưa chọn lần khám" description="Vui lòng mở encounter được phân công." />
        )
      )}

      {summary && encounter && (
        <>
          <div className="dp-grid">
            {/* Cột trái: checklist kiểm tra trước khi công bố */}
            <div className="dp-col">
              <PublishChecklist
                items={checklist}
                title="Checklist hoàn tất"
                subtitle="Tiêu chuẩn kiểm duyệt bắt buộc trước khi khóa snapshot phiên bản"
              />
            </div>

            {/* Cột phải: xem trước hồ sơ + lịch sử phiên bản/audit */}
            <div className="dp-col">
              <section className="dp-panel" aria-label="Xem trước hồ sơ">
                <div className="dp-panel__head">
                  <h2 className="dp-panel__title">Xem trước hồ sơ</h2>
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

                <div className="dp-kv-list">
                  <div className="dp-kv">
                    <span>Mã lượt khám</span>
                    <strong>Encounter {encounter.encounterCode ?? encounter.id.slice(0, 8)}</strong>
                  </div>
                  <div className="dp-kv">
                    <span>Phiên bản dự kiến (Snapshot)</span>
                    <strong>
                      v
                      {isPublished
                        ? Math.max(1, (versionsQuery.data ?? []).length)
                        : summary.nextVersionNumber}
                    </strong>
                  </div>
                  <div className="dp-kv">
                    <span>Quyền hiển thị</span>
                    <strong>Bệnh nhân chỉ xem sau PUBLISHED</strong>
                  </div>
                </div>

                <div className="dp-summary-block">
                  <h3 className="dp-summary-block__title">Tóm tắt nội dung khám &amp; chẩn đoán</h3>
                  <dl className="dp-summary-block__list">
                    <div className="dp-kv">
                      <dt>Chẩn đoán chính</dt>
                      <dd>{primaryDiagnosisText}</dd>
                    </div>
                    <div className="dp-kv">
                      <dt>Tóm tắt lần khám</dt>
                      <dd>{summaryText}</dd>
                    </div>
                    <div className="dp-kv">
                      <dt>Ghi chú chuyên môn</dt>
                      <dd>{summary.notesCount} ghi chú</dd>
                    </div>
                  </dl>
                </div>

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
              </section>

              <section className="dp-panel" aria-label="Lịch sử phiên bản và audit">
                <h2 className="dp-panel__title">Lịch sử phiên bản và audit</h2>

                {versionsQuery.isLoading ? (
                  <Skeleton height="80px" />
                ) : (versionsQuery.data ?? []).length === 0 ? (
                  <EmptyState title="Chưa có phiên bản snapshot nào được công bố" />
                ) : (
                  <div className="dp-table-wrap">
                    <table className="dp-table">
                      <thead>
                        <tr>
                          <th scope="col">Version</th>
                          <th scope="col">publishedAt</th>
                          <th scope="col">Actor</th>
                          <th scope="col">Thao tác</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(versionsQuery.data ?? []).map((v) => (
                          <tr key={v.versionId}>
                            <td>
                              <strong>v{v.versionNumber}</strong>
                            </td>
                            <td>{formatDateTimeVi(v.publishedAt)}</td>
                            <td>{v.publishedByName ?? '—'}</td>
                            <td>
                              <StatusBadge label={v.status} tone="success" />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {canReadAudit && (
                  <section className="dp-subsection" aria-label="Nhật ký kiểm toán">
                    <h3 className="dp-subsection__title">Nhật ký kiểm toán</h3>
                    {auditQuery.isLoading ? (
                      <Skeleton height="80px" />
                    ) : (auditQuery.data ?? []).length === 0 ? (
                      <EmptyState title="Chưa có nhật ký kiểm toán" />
                    ) : (
                      <div className="dp-table-wrap">
                        <table className="dp-table">
                          <thead>
                            <tr>
                              <th scope="col">Thao tác</th>
                              <th scope="col">Thời gian</th>
                              <th scope="col">Actor</th>
                              <th scope="col">Chi tiết</th>
                            </tr>
                          </thead>
                          <tbody>
                            {(auditQuery.data ?? []).map((log) => (
                              <tr key={log.auditId}>
                                <td>
                                  <strong>{log.action}</strong>
                                </td>
                                <td>{formatDateTimeVi(log.occurredAt)}</td>
                                <td>
                                  {log.actorName} ({log.actorRole})
                                </td>
                                <td>{log.detail ?? '—'}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </section>
                )}
              </section>
            </div>
          </div>

          <div className="dp-footer">
            <Button
              type="button"
              variant="secondary"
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
              onClick={openPublishConfirm}
            >
              Hoàn tất và công bố
            </Button>
          </div>
        </>
      )}

      {/* Confirm Publish Modal */}
      <ConfirmModal
        open={publishConfirmOpen}
        onClose={closePublishConfirm}
        title="Xác nhận công bố hồ sơ"
        confirmLabel="Xác nhận công bố"
        confirmLoading={publishMutation.isPending}
        error={publishError}
        onConfirm={() => publishMutation.mutate()}
      >
        <Alert tone="warning">
          Sau khi công bố (PUBLISHED), hồ sơ sẽ tạo snapshot bất biến (v
          {summary?.nextVersionNumber ?? 1}), không thể chỉnh sửa và bệnh nhân có thể xem kết quả.
        </Alert>
      </ConfirmModal>
    </StaffShell>
  );
}
