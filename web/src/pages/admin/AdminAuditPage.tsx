import { useMemo, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { adminAuditApi } from '@/api/endpoints/adminAudit';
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

type AuditServiceTab =
  | 'scheduling'
  | 'provider'
  | 'patient'
  | 'identity'
  | 'clinical'
  | 'notification';

interface NormalizedAuditRow {
  id: string;
  occurredAt: string;
  service: string;
  actor: string;
  action: string;
  detail: string;
  result: string;
}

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

const ADMIN_TABS: Array<{ key: AuditServiceTab; label: string }> = [
  { key: 'scheduling', label: 'Scheduling' },
  { key: 'provider', label: 'Provider' },
  { key: 'patient', label: 'Patient' },
  { key: 'identity', label: 'Identity' },
  { key: 'clinical', label: 'Clinical' },
  { key: 'notification', label: 'Notification' },
];

const RECEPTION_TABS: Array<{ key: AuditServiceTab; label: string }> = [
  { key: 'scheduling', label: 'Scheduling' },
  { key: 'provider', label: 'Provider' },
  { key: 'patient', label: 'Patient' },
];

const SERVICE_DISPLAY: Record<string, string> = {
  Identity: 'Identity & Access',
  Provider: 'Provider/Resource',
  Patient: 'Consumer',
  Scheduling: 'Scheduling & Queue',
  Clinical: 'Clinical',
  Notification: 'Nhắc nhở & Thông báo',
};

export function AdminAuditPage() {
  usePageMeta(
    'Nhật ký kiểm toán & vận hành',
    'Tra cứu audit log đa service theo phạm vi quyền được cấp (F111).',
  );

  const { user, logout } = useAuth();
  const location = useLocation();
  const { status: realtimeStatus, lastSyncAt } = useRealtime();

  const isAdmin = Boolean(user?.roles.includes('ADMIN'));
  const availableTabs = isAdmin ? ADMIN_TABS : RECEPTION_TABS;

  const [activeTab, setActiveTab] = useState<AuditServiceTab>('scheduling');
  const [fromInput, setFromInput] = useState('');
  const [toInput, setToInput] = useState('');
  const [actorInput, setActorInput] = useState('');
  const [actionInput, setActionInput] = useState('');
  const [resultInput, setResultInput] = useState('');
  const [detailRow, setDetailRow] = useState<NormalizedAuditRow | null>(null);
  const [selectedRowId, setSelectedRowId] = useState<string | null>(null);
  const [patientIdInput, setPatientIdInput] = useState('00000000-0000-4000-8000-000000000201');
  const [encounterIdInput, setEncounterIdInput] = useState('a0000000-0000-4000-8000-000000000010');
  const [page, setPage] = useState(1);

  const [applied, setApplied] = useState({
    from: '',
    to: '',
    actor: '',
    action: '',
    result: '',
    patientId: '00000000-0000-4000-8000-000000000201',
    encounterId: 'a0000000-0000-4000-8000-000000000010',
  });

  const auditQuery = useQuery({
    queryKey: ['admin', 'audit', activeTab, applied, page, user?.id],
    enabled: Boolean(user),
    queryFn: async (): Promise<{ items: NormalizedAuditRow[]; total: number }> => {
      const filter = {
        from: applied.from || undefined,
        to: applied.to || undefined,
        actor: applied.actor || undefined,
        action: applied.action || undefined,
        page: page - 1,
        pageSize: 10,
      };
      switch (activeTab) {
        case 'identity': {
          const res = await adminAuditApi.listIdentityAuditLogs(filter);
          const rows = res.data.items.map((item) => ({
            id: item.id,
            occurredAt: item.occurredAt,
            service: 'Identity',
            actor: item.actorEmail,
            action: item.action,
            detail: item.detail,
            result: 'SUCCESS',
          }));
          return { items: rows, total: res.data.total };
        }
        case 'provider': {
          const res = await adminAuditApi.listProviderAuditLogs(filter);
          return {
            items: res.items.map((item) => ({
              id: item.id,
              occurredAt: item.occurredAt,
              service: 'Provider',
              actor: item.actorLabel,
              action: item.action,
              detail: item.detail,
              result: item.result,
            })),
            total: res.total,
          };
        }
        case 'patient': {
          const res = await adminAuditApi.listPatientProfileAudit(applied.patientId, filter);
          return {
            items: res.items.map((item) => ({
              id: item.id,
              occurredAt: item.occurredAt,
              service: 'Patient',
              actor: item.actorLabel,
              action: item.action,
              detail: item.detail,
              result: item.result,
            })),
            total: res.total,
          };
        }
        case 'scheduling': {
          const res = await adminAuditApi.listSchedulingAuditLogs(filter);
          return {
            items: res.items.map((item) => ({
              id: item.id,
              occurredAt: item.occurredAt,
              service: 'Scheduling',
              actor: item.actorLabel,
              action: item.action,
              detail: item.detail,
              result: item.result,
            })),
            total: res.total,
          };
        }
        case 'clinical': {
          const list = await adminAuditApi.listClinicalAuditLogs(applied.encounterId);
          const filtered = list.filter((item) => {
            if (applied.actor && !item.actorName.toLowerCase().includes(applied.actor.toLowerCase())) {
              return false;
            }
            if (applied.action && !item.action.toUpperCase().includes(applied.action.toUpperCase())) {
              return false;
            }
            return true;
          });
          return {
            items: filtered.map((item) => ({
              id: item.auditId,
              occurredAt: item.occurredAt,
              service: 'Clinical',
              actor: item.actorName,
              action: item.action,
              detail: item.detail ?? '—',
              result: 'SUCCESS',
            })),
            total: filtered.length,
          };
        }
        case 'notification': {
          const res = await adminAuditApi.listNotificationAuditLogs(filter);
          return {
            items: res.items.map((item) => ({
              id: item.id,
              occurredAt: item.occurredAt,
              service: 'Notification',
              actor: item.actorEmail,
              action: item.action,
              detail: item.detail,
              result: 'SUCCESS',
            })),
            total: res.total,
          };
        }
      }
    },
  });

  const rows = useMemo(() => auditQuery.data?.items ?? [], [auditQuery.data?.items]);
  const total = auditQuery.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / 10));
  const pageScope = isAdmin ? 'GLOBAL' : 'BRANCH';
  const visibleRows = useMemo(
    () => rows.filter((r) => !applied.result || r.result === applied.result),
    [rows, applied.result],
  );
  const selectedRow =
    visibleRows.find((r) => r.id === selectedRowId) ?? visibleRows[0] ?? rows[0] ?? null;

  if (!user) return null;

  const navItems = getNavItemsForRole(user, location.pathname);
  const roleLabel = getStaffRoleLabel(user);

  const handleApply = (event: React.FormEvent) => {
    event.preventDefault();
    setPage(1);
    setApplied({
      from: fromInput,
      to: toInput,
      actor: actorInput.trim(),
      action: actionInput.trim(),
      result: resultInput,
      patientId: patientIdInput.trim() || '00000000-0000-4000-8000-000000000201',
      encounterId: encounterIdInput.trim() || 'a0000000-0000-4000-8000-000000000010',
    });
  };

  return (
    <StaffShell
      roleLabel={roleLabel}
      contextLabel={isAdmin ? 'Audit Scope · GLOBAL' : `Audit Scope · BRANCH (${user.branchId ?? 'CS1'})`}
      pageTitle="Nhật ký kiểm toán & vận hành"
      navItems={navItems}
      user={user}
      onLogout={logout}
      topbarRight={<RealtimeConnectionBadge status={realtimeStatus} lastSyncAt={lastSyncAt} />}
    >
      <div className="patient-page">
        <PageHeader
          breadcrumbs={[{ label: 'Administration' }, { label: 'Audit đa service (F111)' }]}
          title="Nhật ký kiểm toán vận hành"
          subtitle="Truy vết thao tác nghiệp vụ theo service và phạm vi quyền."
          actions={
            <div className="iam-header-actions">
              <span className="catalog-feature-badge">AD06</span>
              <StatusBadge label={isAdmin ? 'Scope: GLOBAL' : 'Scope: BRANCH'} tone="info" />
            </div>
          }
        />

        <Alert tone="info">
          Áp dụng cho <strong>ADMIN</strong> và <strong>RECEPTIONIST (BRANCH)</strong> theo phạm vi
          quyền được gán.
        </Alert>

        <section className="ui-card patient-panel" aria-label="Bộ lọc audit log">
          <form onSubmit={handleApply}>
            <div className="audit-filter-bar">
              <div className="ui-field">
                <label className="ui-field__label" htmlFor="audit-actor-input">
                  Actor
                </label>
                <input
                  id="audit-actor-input"
                  className="ui-input"
                  value={actorInput}
                  onChange={(e) => setActorInput(e.target.value)}
                  placeholder="Email hoặc tên"
                />
              </div>
              <div className="ui-field">
                <label className="ui-field__label" htmlFor="audit-service-select">
                  Service
                </label>
                <select
                  id="audit-service-select"
                  className="ui-input"
                  value={activeTab}
                  onChange={(e) => {
                    setActiveTab(e.target.value as AuditServiceTab);
                    setPage(1);
                  }}
                >
                  {availableTabs.map((tab) => (
                    <option key={tab.key} value={tab.key}>
                      {SERVICE_DISPLAY[tab.label] ?? tab.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="ui-field">
                <label className="ui-field__label" htmlFor="audit-result-select">
                  Phạm vi quyền / Trạng thái
                </label>
                <select
                  id="audit-result-select"
                  className="ui-input"
                  value={resultInput}
                  onChange={(e) => setResultInput(e.target.value)}
                >
                  <option value="">Tất cả phạm vi</option>
                  <option value="SUCCESS">SUCCESS</option>
                  <option value="DENIED">DENIED</option>
                  <option value="FAILED">FAILED</option>
                </select>
              </div>
              <div className="catalog-filter-bar__action">
                <Button type="submit" variant="primary">
                  Áp dụng
                </Button>
              </div>
            </div>

            <div className="patient-filters" style={{ marginTop: 'var(--space-3)' }}>
              <div className="ui-field">
                <label className="ui-field__label" htmlFor="audit-from-date">
                  Từ ngày
                </label>
                <input
                  id="audit-from-date"
                  className="ui-input"
                  type="date"
                  value={fromInput}
                  onChange={(e) => setFromInput(e.target.value)}
                />
              </div>
              <div className="ui-field">
                <label className="ui-field__label" htmlFor="audit-to-date">
                  Đến ngày
                </label>
                <input
                  id="audit-to-date"
                  className="ui-input"
                  type="date"
                  value={toInput}
                  onChange={(e) => setToInput(e.target.value)}
                />
              </div>
              <div className="ui-field">
                <label className="ui-field__label" htmlFor="audit-action-input">
                  Hành động
                </label>
                <input
                  id="audit-action-input"
                  className="ui-input"
                  value={actionInput}
                  onChange={(e) => setActionInput(e.target.value)}
                  placeholder="VD: QUEUE_DISPATCH"
                />
              </div>
              {activeTab === 'patient' ? (
                <div className="ui-field">
                  <label className="ui-field__label" htmlFor="audit-patient-id">
                    Patient ID
                  </label>
                  <input
                    id="audit-patient-id"
                    className="ui-input"
                    value={patientIdInput}
                    onChange={(e) => setPatientIdInput(e.target.value)}
                  />
                </div>
              ) : null}
              {activeTab === 'clinical' ? (
                <div className="ui-field">
                  <label className="ui-field__label" htmlFor="audit-encounter-id">
                    Encounter ID
                  </label>
                  <input
                    id="audit-encounter-id"
                    className="ui-input"
                    value={encounterIdInput}
                    onChange={(e) => setEncounterIdInput(e.target.value)}
                  />
                </div>
              ) : null}
            </div>
          </form>
        </section>

        <section className="ui-card patient-panel" aria-label="Audit gần đây">
          <div className="patient-panel__head">
            <h2 className="patient-panel__title">Audit gần đây</h2>
            <div className="patient-tabs" role="tablist" aria-label="Audit theo service">
              {availableTabs.map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  role="tab"
                  aria-selected={activeTab === tab.key}
                  className={`patient-tab${activeTab === tab.key ? ' patient-tab--active' : ''}`}
                  onClick={() => {
                    setActiveTab(tab.key);
                    setPage(1);
                  }}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {auditQuery.isPending ? (
            <Skeleton height="200px" />
          ) : auditQuery.isError ? (
            <ErrorState
              title="Không tải được dữ liệu audit"
              onRetry={() => void auditQuery.refetch()}
            />
          ) : visibleRows.length === 0 ? (
            <EmptyState
              title="Không có bản ghi audit phù hợp"
              description="Thử điều chỉnh bộ lọc thời gian, actor hoặc hành động."
            />
          ) : (
            <>
              <div className="patient-table-wrap">
                <table className="patient-table audit-table">
                  <thead>
                    <tr>
                      <th>Service</th>
                      <th>Actor</th>
                      <th>Hành động</th>
                      <th>Phạm vi</th>
                      <th>Kết quả</th>
                      <th>Thao tác</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleRows.map((row) => (
                      <tr key={row.id}>
                        <td>
                          <strong>{SERVICE_DISPLAY[row.service] ?? row.service}</strong>
                        </td>
                        <td>
                          <div>{row.actor}</div>
                          <div className="patient-panel__meta">
                            {formatDateTimeVi(row.occurredAt)}
                          </div>
                        </td>
                        <td>
                          <div className="audit-action-text">{row.action}</div>
                          <div className="patient-panel__meta audit-detail-text">{row.detail}</div>
                        </td>
                        <td>
                          <StatusBadge label={pageScope} tone="info" />
                        </td>
                        <td>
                          <StatusBadge
                            label={row.result}
                            tone={
                              row.result === 'SUCCESS'
                                ? 'success'
                                : row.result === 'DENIED'
                                  ? 'warning'
                                  : row.result === 'FAILED'
                                    ? 'danger'
                                    : 'neutral'
                            }
                          />
                        </td>
                        <td>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => {
                              setSelectedRowId(row.id);
                              setDetailRow(row);
                            }}
                          >
                            Xem chi tiết
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="audit-summary-strip">
                <div className="patient-panel__head">
                  <span className="patient-panel__meta">
                    Chỉ hiển thị theo permission • audit reason (ẩn dữ liệu nhạy cảm ngoài phạm vi
                    quyền)
                  </span>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={!selectedRow}
                    onClick={() => selectedRow && setDetailRow(selectedRow)}
                  >
                    Mở Drawer chi tiết
                  </Button>
                </div>
                {selectedRow ? (
                  <div className="audit-summary-meta">
                    <span>
                      <span className="patient-panel__meta">Service / Phạm vi</span>
                      <strong>
                        {SERVICE_DISPLAY[selectedRow.service] ?? selectedRow.service} • {pageScope}
                      </strong>
                    </span>
                    <span>
                      <span className="patient-panel__meta">Actor</span>
                      <strong>{selectedRow.actor}</strong>
                    </span>
                    <span>
                      <span className="patient-panel__meta">Audit Reason</span>
                      <strong className="audit-action-text">{selectedRow.detail}</strong>
                    </span>
                  </div>
                ) : null}
              </div>

              <div className="patient-panel__head">
                <span className="patient-panel__meta">
                  Trang {page} / {totalPages} · Tổng {total} bản ghi
                </span>
                <div className="patient-actions-row">
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                  >
                    Trang trước
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={page >= totalPages}
                    onClick={() => setPage((p) => p + 1)}
                  >
                    Trang sau
                  </Button>
                </div>
              </div>
            </>
          )}
        </section>
      </div>

      <Modal
        open={Boolean(detailRow)}
        onClose={() => setDetailRow(null)}
        className="ui-modal--wide"
        title="Chi tiết bản ghi Audit"
        footer={
          <div
            className="patient-actions-row"
            style={{ justifyContent: 'space-between', width: '100%' }}
          >
            <span className="patient-panel__meta">
              Dữ liệu nhạy cảm ngoài phạm vi quyền đã được che (masked).
            </span>
            <Button variant="secondary" onClick={() => setDetailRow(null)}>
              Đóng
            </Button>
          </div>
        }
      >
        {detailRow ? (
          <div className="patient-stack">
            <p className="patient-panel__meta">
              {detailRow.id} • {formatDateTimeVi(detailRow.occurredAt)}
            </p>
            <div className="audit-summary-meta">
              <span>
                <span className="patient-panel__meta">Service / Phạm vi</span>
                <strong>
                  {SERVICE_DISPLAY[detailRow.service] ?? detailRow.service} • {pageScope}
                </strong>
              </span>
              <span>
                <span className="patient-panel__meta">Actor</span>
                <strong>{detailRow.actor}</strong>
              </span>
              <span>
                <span className="patient-panel__meta">Kết quả</span>
                <strong>{detailRow.result}</strong>
              </span>
            </div>
            <div className="ui-field">
              <span className="ui-field__label">Hành động</span>
              <p>
                <strong>{detailRow.action}</strong>
              </p>
            </div>
            <div className="ui-field">
              <span className="ui-field__label">Audit Reason</span>
              <p className="audit-detail-full">{detailRow.detail}</p>
            </div>
          </div>
        ) : null}
      </Modal>

    </StaffShell>
  );
}
