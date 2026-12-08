import { useMemo, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { adminAuditApi } from '@/api/endpoints/adminAudit';
import {
  Alert,
  Button,
  EmptyState,
  ErrorState,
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
  const [patientIdInput, setPatientIdInput] = useState('00000000-0000-4000-8000-000000000201');
  const [encounterIdInput, setEncounterIdInput] = useState('a0000000-0000-4000-8000-000000000010');
  const [page, setPage] = useState(1);

  const [applied, setApplied] = useState({
    from: '',
    to: '',
    actor: '',
    action: '',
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
          subtitle="Truy vết thao tác nghiệp vụ theo service và phạm vi quyền (Admin: GLOBAL · Lễ tân: BRANCH)."
          actions={
            <StatusBadge
              label={isAdmin ? 'Scope: GLOBAL' : 'Scope: BRANCH'}
              tone="info"
            />
          }
        />

        <Alert tone="info" title="Thống kê KPI & biểu đồ (F098–F105, F112): Deferred">
          Các chỉ số thống kê và biểu đồ tổng hợp nằm ngoài phạm vi demo (OUT) nên không hiển thị
          hay mock số liệu giả. Màn hình này chỉ phục vụ kiểm toán nghiệp vụ (F111 — SHOULD) và
          không hiển thị PHI ngoài quyền.
        </Alert>

        <section className="ui-card patient-panel" aria-label="Bộ lọc audit log">
          <form className="patient-filters" onSubmit={handleApply}>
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
            <div className="patient-filters__action">
              <Button type="submit" variant="primary">
                Áp dụng
              </Button>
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
          ) : rows.length === 0 ? (
            <EmptyState
              title="Không có bản ghi audit phù hợp"
              description="Thử điều chỉnh bộ lọc thời gian, actor hoặc hành động."
            />
          ) : (
            <>
              <div className="patient-table-wrap">
                <table className="patient-table">
                  <thead>
                    <tr>
                      <th>Thời gian</th>
                      <th>Service</th>
                      <th>Actor</th>
                      <th>Hành động</th>
                      <th>Kết quả</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row) => (
                      <tr key={row.id}>
                        <td>{formatDateTimeVi(row.occurredAt)}</td>
                        <td>
                          <StatusBadge label={row.service} tone="info" />
                        </td>
                        <td>{row.actor}</td>
                        <td>
                          <strong>{row.action}</strong>
                          <div className="patient-panel__meta">{row.detail}</div>
                        </td>
                        <td>
                          <StatusBadge
                            label={row.result}
                            tone={row.result === 'SUCCESS' ? 'success' : 'danger'}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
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
    </StaffShell>
  );
}
