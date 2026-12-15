import { useEffect, useMemo, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { adminNotificationsApi } from '@/api/endpoints/adminNotifications';
import { ApiError } from '@/api/errors';
import type { NotificationChannelType } from '@/api/types';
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
import { usePageMeta } from '@/lib/seo';
import '../patient/PatientPages.css';

type AdminNotifTab = 'channels' | 'templates' | 'jobs' | 'delivery' | 'audit';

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
    second: '2-digit',
  });
}

const CHANNEL_ICONS: Record<NotificationChannelType, string> = {
  EMAIL: '✉',
  SMS: '✆',
  IN_APP: '◉',
};

export function AdminNotificationsPage() {
  usePageMeta(
    'Thông báo & reminder',
    'Quản lý kênh gửi, mẫu thông báo, reminder jobs, delivery logs và nhật ký kiểm toán.',
  );

  const { user, logout } = useAuth();
  const location = useLocation();
  const queryClient = useQueryClient();
  const { status: realtimeStatus, lastSyncAt } = useRealtime();

  const [activeTab, setActiveTab] = useState<AdminNotifTab>('jobs');
  const [selectedTemplateId, setSelectedTemplateId] = useState<string | null>(null);
  const [tplName, setTplName] = useState('');
  const [tplChannel, setTplChannel] = useState<NotificationChannelType>('EMAIL');
  const [tplBody, setTplBody] = useState('');

  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [attemptsOpen, setAttemptsOpen] = useState(false);
  const [selectedNotificationId, setSelectedNotificationId] = useState('notif-001');

  const [auditChannel, setAuditChannel] = useState('');
  const [auditTemplate, setAuditTemplate] = useState('');
  const [auditFrom, setAuditFrom] = useState('');
  const [auditTo, setAuditTo] = useState('');

  const [feedback, setFeedback] = useState<{ tone: 'success' | 'danger'; text: string } | null>(
    null,
  );

  const channelsQuery = useQuery({
    queryKey: ['admin', 'notifications', 'channels'],
    queryFn: () => adminNotificationsApi.listNotificationChannels(),
    enabled: Boolean(user),
  });

  const templatesQuery = useQuery({
    queryKey: ['admin', 'notifications', 'templates'],
    queryFn: () => adminNotificationsApi.listNotificationTemplates(),
    enabled: Boolean(user),
  });

  const jobsQuery = useQuery({
    queryKey: ['admin', 'notifications', 'jobs'],
    queryFn: () => adminNotificationsApi.listReminderJobs(),
    enabled: Boolean(user),
    refetchInterval: 30_000,
  });

  const channels = useMemo(() => channelsQuery.data?.items ?? [], [channelsQuery.data?.items]);
  const templates = useMemo(() => templatesQuery.data?.items ?? [], [templatesQuery.data?.items]);
  const jobs = useMemo(() => jobsQuery.data?.items ?? [], [jobsQuery.data?.items]);

  const effectiveTemplate = useMemo(
    () => templates.find((t) => t.notificationTemplateId === selectedTemplateId) ?? templates[0] ?? null,
    [templates, selectedTemplateId],
  );

  useEffect(() => {
    if (!effectiveTemplate) return;
    setTplName(effectiveTemplate.name);
    setTplChannel(effectiveTemplate.channelType);
    setTplBody(effectiveTemplate.bodyTemplate);
  }, [effectiveTemplate]);

  const effectiveJobId = selectedJobId ?? jobs[0]?.reminderJobId ?? null;
  const selectedJob = jobs.find((j) => j.reminderJobId === effectiveJobId) ?? null;

  const jobAttemptsQuery = useQuery({
    queryKey: ['admin', 'notifications', 'attempts', effectiveJobId],
    queryFn: () => adminNotificationsApi.listReminderAttempts(effectiveJobId!),
    enabled: Boolean(attemptsOpen && effectiveJobId),
  });

  const deliveryLogsQuery = useQuery({
    queryKey: ['admin', 'notifications', 'delivery', selectedNotificationId],
    queryFn: () => adminNotificationsApi.listNotificationDeliveryLogs(selectedNotificationId),
    enabled: Boolean(selectedNotificationId),
  });

  const auditLogsQuery = useQuery({
    queryKey: ['admin', 'notifications', 'audit', { auditChannel, auditTemplate, auditFrom, auditTo }],
    queryFn: () =>
      adminNotificationsApi.listNotificationAuditLogs({
        channelType: auditChannel || undefined,
        templateCode: auditTemplate || undefined,
        from: auditFrom || undefined,
        to: auditTo || undefined,
      }),
    enabled: Boolean(user),
  });

  const invalidateAll = async () => {
    await queryClient.invalidateQueries({ queryKey: ['admin', 'notifications'] });
  };

  const toggleChannelMutation = useMutation({
    mutationFn: (vars: { id: string; enabled: boolean }) =>
      adminNotificationsApi.setNotificationChannelEnabled(vars.id, vars.enabled),
    onSuccess: async (res) => {
      setFeedback({
        tone: 'success',
        text: `Đã ${res.data.enabled ? 'bật' : 'tắt'} kênh ${res.data.name}.`,
      });
      await invalidateAll();
    },
    onError: (err) => {
      setFeedback({
        tone: 'danger',
        text: err instanceof ApiError ? err.message : 'Không thể cập nhật kênh gửi.',
      });
    },
  });

  const saveTemplateMutation = useMutation({
    mutationFn: async () => {
      if (!effectiveTemplate) throw new Error('Chưa chọn template.');
      const channelId =
        effectiveTemplate.notificationChannelId ??
        channels.find((c) => c.channelType === tplChannel)?.notificationChannelId;
      if (!channelId) throw new Error('Không xác định được kênh của template đã chọn.');
      // Nội dung template bất biến theo version: lưu sửa đổi = tạo version mới (contract POST).
      return adminNotificationsApi.createNotificationTemplate({
        notificationChannelId: channelId,
        templateCode: effectiveTemplate.code,
        locale: effectiveTemplate.locale ?? 'vi-VN',
        subjectTemplate: null,
        bodyTemplate: tplBody,
      });
    },
    onSuccess: async () => {
      setFeedback({ tone: 'success', text: 'Đã lưu mẫu thông báo và ghi nhận audit log.' });
      await invalidateAll();
    },
  });

  const toggleTemplateStatusMutation = useMutation({
    mutationFn: (vars: { id: string; status: 'ACTIVE' | 'INACTIVE' }) =>
      adminNotificationsApi.changeNotificationTemplateStatus(vars.id, vars.status),
    onSuccess: async () => {
      setFeedback({ tone: 'success', text: 'Đã cập nhật trạng thái template.' });
      await invalidateAll();
    },
  });

  if (!user) return null;

  const navItems = getNavItemsForRole(user, location.pathname);
  const roleLabel = getStaffRoleLabel(user);

  return (
    <StaffShell
      roleLabel={roleLabel}
      contextLabel="Notification Admin · GLOBAL"
      pageTitle="Thông báo & reminder"
      navItems={navItems}
      user={user}
      onLogout={logout}
      topbarRight={<RealtimeConnectionBadge status={realtimeStatus} lastSyncAt={lastSyncAt} />}
    >
      <div className="patient-page">
        <PageHeader
          breadcrumbs={[
            { label: 'Reminder' },
            { label: 'Notification' },
            { label: 'Thông báo & reminder' },
          ]}
          title="Thông báo và reminder"
          subtitle="Reminder jobs, delivery attempts và audit."
          actions={<span className="catalog-feature-badge">AD05</span>}
        />

        {feedback ? <Alert tone={feedback.tone}>{feedback.text}</Alert> : null}

        <section className="ui-card patient-panel" aria-label="Trạng thái kênh gửi">
          <div className="patient-panel__head">
            <div>
              <h2 className="patient-panel__title">Kênh gửi tự động của hệ thống</h2>
              <p className="patient-panel__meta">Bật/tắt kênh gửi thông báo tới bệnh nhân.</p>
            </div>
          </div>
          {channelsQuery.isPending ? (
            <Skeleton height="64px" />
          ) : channelsQuery.isError ? (
            <ErrorState
              title="Không tải được trạng thái kênh gửi"
              onRetry={() => void channelsQuery.refetch()}
            />
          ) : (
            <div className="notif-channel-grid">
              {channels.map((ch) => (
                <div key={ch.notificationChannelId} className="notif-channel-card">
                  <span className="notif-channel-card__icon" aria-hidden="true">
                    {CHANNEL_ICONS[ch.channelType]}
                  </span>
                  <div className="notif-channel-card__body">
                    <strong>{ch.name}</strong>
                    <StatusBadge
                      label={ch.enabled ? 'Đang bật' : 'Đang tắt'}
                      tone={ch.enabled ? 'success' : 'neutral'}
                    />
                    <div className="patient-panel__meta">{ch.providerLabel}</div>
                  </div>
                  <label className="notif-switch">
                    <input
                      type="checkbox"
                      role="switch"
                      aria-label={`Bật/tắt kênh ${ch.name}`}
                      checked={ch.enabled}
                      disabled={toggleChannelMutation.isPending}
                      onChange={(e) =>
                        toggleChannelMutation.mutate({
                          id: ch.notificationChannelId,
                          enabled: e.target.checked,
                        })
                      }
                    />
                    <span className="notif-switch__track" aria-hidden="true" />
                  </label>
                </div>
              ))}
            </div>
          )}
        </section>

        <div className="notif-tabs-row">
        <div className="patient-tabs" role="tablist" aria-label="Quản trị thông báo">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'channels'}
            className={`patient-tab${activeTab === 'channels' ? ' patient-tab--active' : ''}`}
            onClick={() => setActiveTab('channels')}
          >
            Kênh gửi
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'templates'}
            className={`patient-tab${activeTab === 'templates' ? ' patient-tab--active' : ''}`}
            onClick={() => setActiveTab('templates')}
          >
            Template
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'jobs'}
            className={`patient-tab${activeTab === 'jobs' ? ' patient-tab--active' : ''}`}
            onClick={() => setActiveTab('jobs')}
          >
            Reminder jobs ({jobs.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'delivery'}
            className={`patient-tab${activeTab === 'delivery' ? ' patient-tab--active' : ''}`}
            onClick={() => setActiveTab('delivery')}
          >
            Delivery logs
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'audit'}
            className={`patient-tab${activeTab === 'audit' ? ' patient-tab--active' : ''}`}
            onClick={() => setActiveTab('audit')}
          >
            Audit
          </button>
        </div>
          <Button size="sm" variant="secondary" onClick={() => void invalidateAll()}>
            ↻ Tải lại dữ liệu
          </Button>
        </div>

        <div className="doctor-workspace-grid">
          <div className="patient-stack">
            {activeTab === 'channels' ? (
              <section className="ui-card patient-panel" aria-label="Bảng kênh gửi">
                <h2 className="patient-panel__title">Cấu hình kênh gửi</h2>
                <div className="patient-table-wrap">
                  <table className="patient-table">
                    <thead>
                      <tr>
                        <th>Kênh</th>
                        <th>Nhà cung cấp</th>
                        <th>Trạng thái</th>
                        <th>Thao tác</th>
                      </tr>
                    </thead>
                    <tbody>
                      {channels.map((ch) => (
                        <tr key={ch.notificationChannelId}>
                          <td>
                            <strong>{ch.name}</strong> ({ch.channelType})
                          </td>
                          <td>{ch.providerLabel}</td>
                          <td>
                            <StatusBadge
                              label={ch.enabled ? 'ENABLED' : 'DISABLED'}
                              tone={ch.enabled ? 'success' : 'neutral'}
                            />
                          </td>
                          <td>
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() =>
                                toggleChannelMutation.mutate({
                                  id: ch.notificationChannelId,
                                  enabled: !ch.enabled,
                                })
                              }
                            >
                              {ch.enabled ? 'Tắt kênh' : 'Bật kênh'}
                            </Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            ) : null}

            {activeTab === 'templates' ? (
              <section className="ui-card patient-panel" aria-label="Danh sách template">
                <h2 className="patient-panel__title">Mẫu thông báo</h2>
                <div className="patient-table-wrap">
                  <table className="patient-table">
                    <thead>
                      <tr>
                        <th>Mã / Tên</th>
                        <th>Kênh</th>
                        <th>Trạng thái</th>
                        <th>Thao tác</th>
                      </tr>
                    </thead>
                    <tbody>
                      {templates.map((tpl) => (
                        <tr key={tpl.notificationTemplateId}>
                          <td>
                            <strong>{tpl.name}</strong>
                            <div className="patient-panel__meta">{tpl.code}</div>
                          </td>
                          <td>{tpl.channelType}</td>
                          <td>
                            <StatusBadge
                              label={tpl.status}
                              tone={tpl.status === 'ACTIVE' ? 'success' : 'neutral'}
                            />
                          </td>
                          <td>
                            <div className="patient-actions-row">
                              <Button
                                size="sm"
                                variant="secondary"
                                onClick={() => setSelectedTemplateId(tpl.notificationTemplateId)}
                              >
                                Chỉnh sửa
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() =>
                                  toggleTemplateStatusMutation.mutate({
                                    id: tpl.notificationTemplateId,
                                    status: tpl.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE',
                                  })
                                }
                              >
                                {tpl.status === 'ACTIVE' ? 'Tạm ngưng' : 'Kích hoạt'}
                              </Button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            ) : null}

            {activeTab === 'jobs' ? (
              <section className="ui-card patient-panel" aria-label="Danh sách reminder jobs">
                <div className="patient-panel__head">
                  <div>
                    <h2 className="patient-panel__title">Reminder jobs</h2>
                    <p className="patient-panel__meta">
                      Nhấp Xem attempts để theo dõi lịch sử thử lại.
                    </p>
                  </div>
                  <span className="patient-panel__meta">Auto-refresh sau 30s</span>
                </div>
                {jobs.length === 0 ? (
                  <EmptyState
                    title="Chưa có reminder job nào"
                    description="Các job nhắc lịch sẽ xuất hiện tại đây khi hệ thống tạo lịch gửi thông báo."
                  />
                ) : (
                <div className="patient-table-wrap">
                  <table className="patient-table">
                    <thead>
                      <tr>
                        <th>Thời điểm</th>
                        <th>Trạng thái</th>
                        <th>Hành động</th>
                      </tr>
                    </thead>
                    <tbody>
                      {jobs.map((job) => (
                        <tr key={job.reminderJobId}>
                          <td>
                            <strong>{job.jobCode}</strong>
                            <div>{formatDateTimeVi(job.scheduledAt)}</div>
                            <div className="patient-panel__meta">{job.targetLabel}</div>
                          </td>
                          <td>
                            <StatusBadge
                              label={job.status}
                              tone={
                                job.status === 'SENT'
                                  ? 'success'
                                  : job.status === 'RETRY'
                                    ? 'warning'
                                    : job.status === 'SCHEDULED'
                                      ? 'info'
                                      : 'neutral'
                              }
                            />
                          </td>
                          <td>
                            <div className="patient-actions-row">
                              <Button
                                size="sm"
                                variant="secondary"
                                onClick={() => {
                                  setSelectedJobId(job.reminderJobId);
                                  setAttemptsOpen(true);
                                }}
                              >
                                Xem attempts
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => {
                                  setSelectedNotificationId(job.notificationId);
                                  setActiveTab('delivery');
                                }}
                              >
                                Log gửi
                              </Button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                )}

                <Alert tone="info">
                  Ghi chú: Retry lỗi không rollback giao dịch nghiệp vụ (appointment/encounter đã
                  tạo). Admin có thể tải lại audit/job data qua REST snapshot.
                </Alert>
              </section>
            ) : null}

            {activeTab === 'delivery' ? (
              <section className="ui-card patient-panel" aria-label="Nhật ký gửi thông báo">
                <h2 className="patient-panel__title">Delivery logs ({selectedNotificationId})</h2>
                {(deliveryLogsQuery.data?.items ?? []).length === 0 ? (
                  <EmptyState
                    title="Chưa có delivery log"
                    description="Chọn một reminder job để xem chi tiết delivery log tương ứng."
                  />
                ) : (
                  <div className="patient-table-wrap">
                    <table className="patient-table">
                      <thead>
                        <tr>
                          <th>Kênh</th>
                          <th>Số lần thử</th>
                          <th>Trạng thái</th>
                          <th>Lỗi (nếu có)</th>
                          <th>Lần cuối</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(deliveryLogsQuery.data?.items ?? []).map((dl) => (
                          <tr key={dl.deliveryLogId}>
                            <td>{dl.channelType}</td>
                            <td>{dl.attemptCount}</td>
                            <td>
                              <StatusBadge
                                label={dl.status}
                                tone={dl.status === 'DELIVERED' ? 'success' : 'warning'}
                              />
                            </td>
                            <td>{dl.errorMessage ?? '—'}</td>
                            <td>{formatDateTimeVi(dl.lastAttemptAt)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            ) : null}

            {activeTab === 'audit' ? (
              <section className="ui-card patient-panel" aria-label="Nhật ký kiểm toán thông báo">
                <h2 className="patient-panel__title">Notification Audit Log</h2>
                <div className="patient-filters">
                  <div className="ui-field">
                    <label className="ui-field__label" htmlFor="notif-audit-channel">
                      Kênh
                    </label>
                    <select
                      id="notif-audit-channel"
                      className="ui-input"
                      value={auditChannel}
                      onChange={(e) => setAuditChannel(e.target.value)}
                    >
                      <option value="">Tất cả</option>
                      <option value="EMAIL">EMAIL</option>
                      <option value="SMS">SMS</option>
                      <option value="IN_APP">IN_APP</option>
                    </select>
                  </div>
                  <div className="ui-field">
                    <label className="ui-field__label" htmlFor="notif-audit-template">
                      Mã template
                    </label>
                    <input
                      id="notif-audit-template"
                      className="ui-input"
                      value={auditTemplate}
                      onChange={(e) => setAuditTemplate(e.target.value)}
                      placeholder="VD: TPL-REMIND"
                    />
                  </div>
                  <div className="ui-field">
                    <label className="ui-field__label" htmlFor="notif-audit-from">
                      Từ ngày
                    </label>
                    <input
                      id="notif-audit-from"
                      className="ui-input"
                      type="date"
                      value={auditFrom}
                      onChange={(e) => setAuditFrom(e.target.value)}
                    />
                  </div>
                  <div className="ui-field">
                    <label className="ui-field__label" htmlFor="notif-audit-to">
                      Đến ngày
                    </label>
                    <input
                      id="notif-audit-to"
                      className="ui-input"
                      type="date"
                      value={auditTo}
                      onChange={(e) => setAuditTo(e.target.value)}
                    />
                  </div>
                </div>

                <ul className="doctor-audit-list">
                  {(auditLogsQuery.data?.items ?? []).map((log) => (
                    <li key={log.id} className="doctor-audit-item">
                      <div className="doctor-audit-item__head">
                        <StatusBadge label={log.action} tone="info" />
                        <span>{formatDateTimeVi(log.occurredAt)}</span>
                      </div>
                      <p className="doctor-audit-item__detail">
                        <strong>{log.actorEmail}</strong>: {log.detail}
                      </p>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
          </div>

          <aside className="patient-stack" aria-label="Chi tiết và thử template">
            <section className="ui-card patient-panel">
              <div className="patient-panel__head">
                <div>
                  <h2 className="patient-panel__title">Chi tiết &amp; Editor Template</h2>
                  <p className="patient-panel__meta">
                    Chỉnh sửa nội dung mẫu thông báo gửi tới bệnh nhân.
                  </p>
                </div>
                {effectiveTemplate ? (
                  <StatusBadge label={`ID: ${effectiveTemplate.code}`} tone="info" />
                ) : null}
              </div>

              {!effectiveTemplate ? (
                <EmptyState
                  title="Chưa có template nào"
                  description="Hệ thống chưa cấu hình mẫu thông báo nào để chỉnh sửa."
                />
              ) : (
              <div className="patient-stack">
                <div className="ui-field">
                  <label className="ui-field__label" htmlFor="tpl-name-input">
                    Tên template
                  </label>
                  <input
                    id="tpl-name-input"
                    className="ui-input"
                    value={tplName}
                    onChange={(e) => setTplName(e.target.value)}
                  />
                </div>
                <div className="ui-field">
                  <label className="ui-field__label" htmlFor="tpl-channel-select">
                    Channel
                  </label>
                  <select
                    id="tpl-channel-select"
                    className="ui-input"
                    value={tplChannel}
                    onChange={(e) => setTplChannel(e.target.value as NotificationChannelType)}
                  >
                    <option value="EMAIL">Email</option>
                    <option value="SMS">SMS</option>
                    <option value="IN_APP">In-app</option>
                  </select>
                </div>
                <div className="ui-field">
                  <label className="ui-field__label" htmlFor="tpl-body-textarea">
                    Preview nội dung
                  </label>
                  <textarea
                    id="tpl-body-textarea"
                    className="ui-input"
                    rows={4}
                    value={tplBody}
                    onChange={(e) => setTplBody(e.target.value)}
                  />
                </div>
                <p className="patient-panel__meta">
                  Biến khả dụng: <code>{'{{patientName}}'}</code> <code>{'{{appointmentTime}}'}</code>{' '}
                  <code>{'{{doctorName}}'}</code> <code>{'{{branchName}}'}</code>
                </p>
                <div className="notif-template-save">
                  <Button
                    variant="primary"
                    loading={saveTemplateMutation.isPending}
                    onClick={() => saveTemplateMutation.mutate()}
                  >
                    Lưu template
                  </Button>
                </div>
              </div>
              )}
            </section>
          </aside>
        </div>
      </div>

      <Modal
        open={attemptsOpen}
        onClose={() => setAttemptsOpen(false)}
        className="ui-modal--wide"
        title="Lịch sử attempts"
        footer={
          <div className="patient-actions-row">
            <Button variant="secondary" onClick={() => setAttemptsOpen(false)}>
              Đóng
            </Button>
          </div>
        }
      >
        <div className="patient-stack">
          <p className="patient-panel__meta">
            Chi tiết các lần gửi thông báo
            {selectedJob ? ` • ${selectedJob.jobCode} — ${selectedJob.targetLabel}` : ''}.
          </p>
          {jobAttemptsQuery.isPending ? (
            <Skeleton height="160px" />
          ) : jobAttemptsQuery.isError ? (
            <ErrorState
              title="Không tải được lịch sử attempts"
              onRetry={() => void jobAttemptsQuery.refetch()}
            />
          ) : (jobAttemptsQuery.data?.items ?? []).length === 0 ? (
            <EmptyState
              title="Chưa có attempt thực thi"
              description="Job này chưa có lần gửi nào được ghi nhận."
            />
          ) : (
            (jobAttemptsQuery.data?.items ?? []).map((att) => (
              <article key={att.attemptId} className="notif-attempt-card">
                <div className="doctor-audit-item__head">
                  <strong>
                    Attempt #{att.attemptNumber}
                    {att.attemptNumber > 1 ? ' (Fallback)' : ''}
                  </strong>
                  <StatusBadge
                    label={att.status}
                    tone={
                      att.status === 'SUCCESS'
                        ? 'success'
                        : att.status === 'RETRYING'
                          ? 'warning'
                          : 'danger'
                    }
                  />
                </div>
                <p className="doctor-audit-item__detail">
                  Kênh: {selectedJob?.channelType ?? '—'} • Thời gian:{' '}
                  {formatDateTimeVi(att.attemptedAt)}
                </p>
                <p className="doctor-audit-item__detail">
                  {att.errorMessage ??
                    (att.status === 'SUCCESS'
                      ? 'Đã gửi thành công.'
                      : att.status === 'FAILED'
                        ? 'Gửi thất bại.'
                        : 'Đang chờ thử lại.')}
                </p>
              </article>
            ))
          )}
        </div>
      </Modal>

    </StaffShell>
  );
}
