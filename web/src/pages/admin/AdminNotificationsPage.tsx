import { useEffect, useMemo, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { adminNotificationsApi } from '@/api/endpoints/adminNotifications';
import { ApiError } from '@/api/errors';
import type { NotificationChannelType, ReminderJob } from '@/api/types';
import {
  Alert,
  Button,
  EmptyState,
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
  });
}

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
  const [selectedNotificationId, setSelectedNotificationId] = useState('notif-001');
  const [jobToCancel, setJobToCancel] = useState<ReminderJob | null>(null);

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

  const jobAttemptsQuery = useQuery({
    queryKey: ['admin', 'notifications', 'attempts', effectiveJobId],
    queryFn: () => adminNotificationsApi.listReminderAttempts(effectiveJobId!),
    enabled: Boolean(effectiveJobId),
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
      return adminNotificationsApi.updateNotificationTemplate(
        effectiveTemplate.notificationTemplateId,
        { name: tplName.trim(), channelType: tplChannel, bodyTemplate: tplBody },
      );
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

  const cancelJobMutation = useMutation({
    mutationFn: (job: ReminderJob) => adminNotificationsApi.cancelReminderJob(job.reminderJobId),
    onSuccess: async (res) => {
      setJobToCancel(null);
      setFeedback({
        tone: 'success',
        text: `Đã hủy reminder job ${res.data.jobCode} (idempotent, không ảnh hưởng lịch hẹn/hồ sơ).`,
      });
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
          title="Cấu hình thông báo và reminder"
          subtitle="Quản lý channel, template, job và delivery attempt (tải lại audit/job data qua REST)."
          actions={
            <div className="patient-actions-row">
              <StatusBadge label="Hệ thống dispatch tự động" tone="neutral" />
              <Button variant="secondary" onClick={() => void invalidateAll()}>
                Làm mới trạng thái
              </Button>
            </div>
          }
        />

        {feedback ? <Alert tone={feedback.tone}>{feedback.text}</Alert> : null}

        <section className="ui-card patient-panel" aria-label="Trạng thái kênh gửi">
          <div className="patient-panel__head">
            <h2 className="patient-panel__title">Trạng thái kênh gửi</h2>
          </div>
          {channelsQuery.isPending ? (
            <Skeleton height="64px" />
          ) : (
            <div className="patient-filters">
              {channels.map((ch) => (
                <div key={ch.notificationChannelId} className="patient-info-box">
                  <div className="patient-panel__head">
                    <strong>{ch.name}</strong>
                    <StatusBadge
                      label={ch.enabled ? 'Đang bật' : 'Đang tắt'}
                      tone={ch.enabled ? 'success' : 'neutral'}
                    />
                  </div>
                  <p className="patient-panel__meta">{ch.providerLabel}</p>
                </div>
              ))}
            </div>
          )}
        </section>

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
                  <h2 className="patient-panel__title">Reminder jobs</h2>
                  <span className="patient-panel__meta">Auto-refresh sau 30s</span>
                </div>
                <div className="patient-table-wrap">
                  <table className="patient-table">
                    <thead>
                      <tr>
                        <th>Job</th>
                        <th>Loại</th>
                        <th>Thời điểm</th>
                        <th>Trạng thái</th>
                        <th>Thao tác</th>
                      </tr>
                    </thead>
                    <tbody>
                      {jobs.map((job) => (
                        <tr key={job.reminderJobId}>
                          <td>
                            <strong>{job.jobCode}</strong>
                            <div className="patient-panel__meta">{job.targetLabel}</div>
                          </td>
                          <td>{job.jobType}</td>
                          <td>{formatDateTimeVi(job.scheduledAt)}</td>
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
                                onClick={() => setSelectedJobId(job.reminderJobId)}
                              >
                                Chi tiết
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
                              {job.status === 'SCHEDULED' || job.status === 'RETRY' ? (
                                <Button
                                  size="sm"
                                  variant="danger"
                                  onClick={() => setJobToCancel(job)}
                                >
                                  Hủy job
                                </Button>
                              ) : null}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <Alert tone="info">
                  Ghi chú: Retry lỗi không rollback giao dịch nghiệp vụ (appointment/encounter đã
                  tạo). Admin có thể tải lại audit/job data qua REST snapshot.
                </Alert>

                {effectiveJobId ? (
                  <div className="patient-info-box">
                    <h3 className="patient-info-box__title">Lịch sử attempt của job</h3>
                    {(jobAttemptsQuery.data?.items ?? []).length === 0 ? (
                      <p className="patient-panel__meta">Chưa có attempt thực thi.</p>
                    ) : (
                      <ul className="doctor-audit-list">
                        {(jobAttemptsQuery.data?.items ?? []).map((att) => (
                          <li key={att.attemptId} className="doctor-audit-item">
                            <div className="doctor-audit-item__head">
                              <strong>Lần #{att.attemptNumber}</strong>
                              <StatusBadge
                                label={att.status}
                                tone={att.status === 'SUCCESS' ? 'success' : 'danger'}
                              />
                            </div>
                            <p className="doctor-audit-item__detail">
                              {formatDateTimeVi(att.attemptedAt)}
                              {att.errorMessage ? ` · ${att.errorMessage}` : ''}
                            </p>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                ) : null}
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
                <h2 className="patient-panel__title">Chi tiết / thử template</h2>
                {effectiveTemplate ? (
                  <StatusBadge label={`ID: ${effectiveTemplate.code}`} tone="info" />
                ) : null}
              </div>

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
                    Preview nội dung (Mustache)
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
                <Button
                  variant="primary"
                  loading={saveTemplateMutation.isPending}
                  onClick={() => saveTemplateMutation.mutate()}
                >
                  Lưu template
                </Button>
              </div>
            </section>
          </aside>
        </div>
      </div>

      <Modal
        open={Boolean(jobToCancel)}
        onClose={() => setJobToCancel(null)}
        title="Xác nhận hủy reminder job"
        footer={
          <div className="patient-actions-row">
            <Button variant="secondary" onClick={() => setJobToCancel(null)}>
              Đóng
            </Button>
            <Button
              variant="danger"
              loading={cancelJobMutation.isPending}
              onClick={() => {
                if (jobToCancel) cancelJobMutation.mutate(jobToCancel);
              }}
            >
              Xác nhận hủy job
            </Button>
          </div>
        }
      >
        <p>
          Hủy job <strong>{jobToCancel?.jobCode}</strong> sẽ dừng các lần gửi nhắc lịch tiếp theo,
          nhưng không ảnh hưởng các thông báo đã gửi thành công hoặc lịch hẹn của bệnh nhân.
        </p>
      </Modal>
    </StaffShell>
  );
}
