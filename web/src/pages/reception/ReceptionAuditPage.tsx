import { useMemo, useState, type FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ApiError } from '@/api/errors';
import { adminAuditApi } from '@/api/endpoints/adminAudit';
import type { ServiceAuditLogEntry } from '@/api/types';
import {
  Alert,
  Button,
  DetailInfoGrid,
  EmptyState,
  ErrorState,
  ForbiddenState,
  FormField,
  Input,
  Modal,
  PageHeader,
  RealtimeConnectionBadge,
  Select,
  Skeleton,
  StaffShell,
  StatusBadge,
  type BadgeTone,
} from '@/components';
import { useAuth } from '@/features/auth/AuthContext';
import { getNavItemsForRole, getStaffRoleLabel } from '@/features/auth/roles';
import { useRealtime } from '@/features/realtime/RealtimeContext';
import { usePageMeta } from '@/lib/seo';
import '../patient/PatientPages.css';
import './ReceptionAuditPage.css';

type AuditTabKey = 'queue' | 'provider' | 'patient' | 'identity' | 'reminder' | 'clinical';
type ResultFilter = '' | 'SUCCESS' | 'OTHER';

interface AuditTab {
  key: AuditTabKey;
  label: string;
}

const AUDIT_TABS: AuditTab[] = [
  { key: 'queue', label: 'Queue (Scheduling)' },
  { key: 'provider', label: 'Provider / Resource' },
  { key: 'patient', label: 'Patient Profile' },
  { key: 'identity', label: 'Identity & Access' },
  { key: 'reminder', label: 'Reminder & Notification' },
  { key: 'clinical', label: 'Clinical (Metadata)' },
];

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

function formatDetailValue(value: unknown): string {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'object') {
    const text = JSON.stringify(value);
    return text.length > 40 ? `${text.slice(0, 40)}…` : text;
  }
  return String(value);
}

/**
 * Audit detail may arrive as a free-text string or a JSON string.
 * Summarise JSON (before/after diff, or first entries) like AdminAuditPage
 * so raw JSON never overflows the table/popup.
 */
function summarizeAuditDetail(detail: string | undefined, fallback: string): string {
  const text = detail?.trim();
  if (!text) return fallback || '—';
  if (text.startsWith('{') || text.startsWith('[')) {
    try {
      const parsed = JSON.parse(text) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const record = parsed as Record<string, unknown>;
        const before = record.before as Record<string, unknown> | undefined;
        const after = record.after as Record<string, unknown> | undefined;
        if (before && after && typeof before === 'object' && typeof after === 'object') {
          const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])];
          const diffs = keys
            .filter((k) => JSON.stringify(before[k]) !== JSON.stringify(after[k]))
            .map((k) => `${k}: ${formatDetailValue(before[k])} → ${formatDetailValue(after[k])}`);
          return diffs.length > 0 ? diffs.join(' · ') : fallback;
        }
        const entries = Object.entries(record)
          .slice(0, 6)
          .map(([key, value]) => `${key}: ${formatDetailValue(value)}`);
        return entries.length > 0 ? entries.join(' · ') : fallback;
      }
      if (Array.isArray(parsed)) {
        return parsed.slice(0, 3).map((v) => formatDetailValue(v)).join(' · ') || fallback;
      }
    } catch {
      // Not valid JSON — fall through to the plain text below.
    }
  }
  return text;
}

function outcomeChip(result: string): { label: string; tone: BadgeTone } {
  return result.toUpperCase() === 'SUCCESS'
    ? { label: 'Thành công', tone: 'success' }
    : { label: 'Từ chối', tone: 'danger' };
}

function serviceLabel(service: string): string {
  switch (service.toUpperCase()) {
    case 'SCHEDULING':
      return 'Scheduling';
    case 'PROVIDER':
      return 'Provider / Resource';
    case 'PATIENT':
      return 'Patient Profile';
    case 'IDENTITY':
      return 'Identity & Access';
    case 'NOTIFICATION':
    case 'REMINDER':
      return 'Reminder & Notification';
    case 'CLINICAL':
      return 'Clinical (Metadata)';
    default:
      return service;
  }
}

type AuditEntryWithIds = ServiceAuditLogEntry & {
  correlationId?: string;
  requestId?: string;
  traceId?: string;
};

export function ReceptionAuditPage() {
  usePageMeta(
    'Audit theo cơ sở',
    'Lễ tân xem nhật ký kiểm toán vận hành trong phạm vi cơ sở được phân công (BRANCH).',
  );

  const { user, logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const { status: realtimeStatus, lastSyncAt } = useRealtime();

  const [activeTab, setActiveTab] = useState<AuditTabKey>('queue');
  const [actorInput, setActorInput] = useState('');
  const [fromInput, setFromInput] = useState('');
  const [toInput, setToInput] = useState('');
  const [resultInput, setResultInput] = useState<ResultFilter>('');
  const [applied, setApplied] = useState<{ actor: string; from: string; to: string; result: ResultFilter }>({
    actor: '',
    from: '',
    to: '',
    result: '',
  });
  const [page, setPage] = useState(1);
  const [detailRow, setDetailRow] = useState<ServiceAuditLogEntry | null>(null);

  const activeTabDef = AUDIT_TABS.find((t) => t.key === activeTab) ?? AUDIT_TABS[0]!;

  // Only the Queue (Scheduling) tab is available to BRANCH receptionists today.
  // The other services are GLOBAL-only on the backend, so those tabs never call
  // their APIs — they render a friendly ForbiddenState instead.
  const queueQuery = useQuery({
    queryKey: ['reception', 'audit', 'scheduling', applied, page, user?.id],
    enabled: Boolean(user) && activeTab === 'queue',
    queryFn: () =>
      adminAuditApi.listSchedulingAuditLogs({
        actor: applied.actor || undefined,
        from: applied.from || undefined,
        to: applied.to || undefined,
        page: page - 1,
        pageSize: 10,
      }),
  });

  const rawRows = useMemo(() => queueQuery.data?.items ?? [], [queueQuery.data?.items]);
  // The scheduling audit API has no result param; filter the fetched page client-side.
  const rows = useMemo(
    () =>
      rawRows.filter((row) => {
        if (applied.result === 'SUCCESS') return row.result.toUpperCase() === 'SUCCESS';
        if (applied.result === 'OTHER') return row.result.toUpperCase() !== 'SUCCESS';
        return true;
      }),
    [rawRows, applied.result],
  );
  const total = queueQuery.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / 10));

  const isForbidden =
    activeTab === 'queue' &&
    queueQuery.error instanceof ApiError &&
    queueQuery.error.status === 403;

  const navItems = user ? getNavItemsForRole(user, location.pathname) : [];

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  const handleApply = (event: FormEvent) => {
    event.preventDefault();
    setPage(1);
    setApplied({
      actor: actorInput.trim(),
      from: fromInput,
      to: toInput,
      result: resultInput,
    });
  };

  const detailEntry = detailRow as AuditEntryWithIds | null;
  const correlationId =
    detailEntry?.correlationId ?? detailEntry?.requestId ?? detailEntry?.traceId ?? undefined;

  return (
    <StaffShell
      roleLabel={user ? getStaffRoleLabel(user) : 'Quầy tiếp đón'}
      contextLabel="Audit theo cơ sở · BRANCH"
      pageTitle="Audit theo cơ sở"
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
        title="Audit theo cơ sở"
        subtitle="Chỉ xem nhật ký thuộc cơ sở được phân công"
        breadcrumbs={[
          { label: 'Tiếp nhận', href: '/reception/queue' },
          { label: 'Audit theo cơ sở' },
        ]}
        actions={<StatusBadge label="Scope: BRANCH" tone="info" />}
      />

      <Alert tone="info">
        <strong>Phạm vi: BRANCH</strong> — Chỉ xem nhật ký thuộc cơ sở được phân công.
      </Alert>

      <section className="patient-panel reception-audit-panel" aria-label="Nhật ký kiểm toán theo cơ sở">
        <div className="patient-panel__head reception-audit-tabs-head">
          <h2 className="patient-panel__title">Nhật ký kiểm toán</h2>
          <div className="patient-tabs" role="tablist" aria-label="Audit theo service">
            {AUDIT_TABS.map((tab) => (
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

        {activeTab !== 'queue' ? (
          <ForbiddenState
            title={`Chưa được cấp quyền xem nhật ký ${activeTabDef.label} theo cơ sở`}
            description="Nhật ký này hiện chỉ được cấp ở phạm vi GLOBAL cho Quản trị viên. Trang Lễ tân (BRANCH) chưa xem được — vui lòng liên hệ Quản trị viên nếu cần tra cứu."
          />
        ) : (
          <>
            <form
              className="reception-audit-filter"
              onSubmit={handleApply}
              aria-label="Bộ lọc nhật ký Queue"
            >
              <FormField label="Actor" id="reception-audit-actor">
                <Input
                  id="reception-audit-actor"
                  placeholder="Từ khóa actor: email hoặc tên"
                  value={actorInput}
                  onChange={(e) => setActorInput(e.target.value)}
                />
              </FormField>
              <FormField label="Từ ngày" id="reception-audit-from">
                <Input
                  id="reception-audit-from"
                  type="date"
                  value={fromInput}
                  onChange={(e) => setFromInput(e.target.value)}
                />
              </FormField>
              <FormField label="Đến ngày" id="reception-audit-to">
                <Input
                  id="reception-audit-to"
                  type="date"
                  value={toInput}
                  onChange={(e) => setToInput(e.target.value)}
                />
              </FormField>
              <FormField label="Kết quả" id="reception-audit-result">
                <Select
                  id="reception-audit-result"
                  value={resultInput}
                  onChange={(e) => setResultInput(e.target.value as ResultFilter)}
                  options={[
                    { value: '', label: 'Tất cả kết quả' },
                    { value: 'SUCCESS', label: 'Thành công' },
                    { value: 'OTHER', label: 'Từ chối' },
                  ]}
                />
              </FormField>
              <div className="reception-audit-filter__actions">
                <Button type="submit">Áp dụng</Button>
              </div>
            </form>

            {queueQuery.isPending ? (
              <Skeleton height="220px" />
            ) : isForbidden ? (
              <ForbiddenState
                title="Chưa được cấp quyền xem nhật ký Queue (Scheduling) theo cơ sở"
                description="Tài khoản hiện tại chưa được cấp quyền xem nhật ký Queue trong phạm vi BRANCH. Vui lòng liên hệ Quản trị viên nếu cần tra cứu."
                action={
                  <Button type="button" variant="outline" onClick={() => void queueQuery.refetch()}>
                    Thử lại
                  </Button>
                }
              />
            ) : queueQuery.isError ? (
              <ErrorState
                title="Không tải được nhật ký Queue"
                description={
                  queueQuery.error instanceof Error ? queueQuery.error.message : undefined
                }
                onRetry={() => void queueQuery.refetch()}
              />
            ) : rows.length === 0 ? (
              <EmptyState
                title="Không có nhật ký Queue phù hợp"
                description="Thử điều chỉnh từ khóa actor, khoảng ngày hoặc kết quả rồi nhấn Áp dụng."
              />
            ) : (
              <>
                <div className="history-table-wrap">
                  <table className="history-table" data-testid="reception-audit-table">
                    <thead>
                      <tr>
                        <th>Tên/đối tượng</th>
                        <th>Loại/Service</th>
                        <th>Thời gian</th>
                        <th>Trạng thái</th>
                        <th>Thao tác</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((row) => {
                        const chip = outcomeChip(row.result);
                        return (
                          <tr key={row.id}>
                            <td>
                              <strong>{row.actorLabel || row.actorUserId || 'system'}</strong>
                              <span className="reception-audit-cell-sub">
                                {summarizeAuditDetail(row.detail, row.action)}
                              </span>
                            </td>
                            <td>
                              <strong>{serviceLabel(row.service)}</strong>
                              <span className="reception-audit-cell-sub">{row.action || '—'}</span>
                            </td>
                            <td>{formatDateTimeVi(row.occurredAt)}</td>
                            <td>
                              <StatusBadge label={chip.label} tone={chip.tone} />
                            </td>
                            <td>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                onClick={() => setDetailRow(row)}
                              >
                                Chi tiết
                              </Button>
                            </td>
                          </tr>
                        );
                      })}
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
          </>
        )}
      </section>

      <Modal
        open={Boolean(detailRow)}
        onClose={() => setDetailRow(null)}
        className="ui-modal--wide"
        title="Chi tiết nhật ký audit"
        footer={
          <div className="reception-audit-popup-actions">
            <span className="patient-panel__meta">
              Chỉ metadata vận hành theo quyền BRANCH, không hiển thị nội dung hồ sơ y tế (PHI)
              ngoài quyền.
            </span>
            <Button variant="secondary" onClick={() => setDetailRow(null)}>
              Đóng
            </Button>
          </div>
        }
      >
        {detailEntry ? (
          <div className="reception-audit-detail">
            <DetailInfoGrid
              ariaLabel="Chi tiết nhật ký audit"
              items={[
                {
                  key: 'actor',
                  label: 'Actor',
                  value: detailEntry.actorLabel || detailEntry.actorUserId || 'system',
                  hint: detailEntry.actorUserId || undefined,
                },
                { key: 'action', label: 'Action', value: detailEntry.action || '—' },
                {
                  key: 'resource',
                  label: 'Loại/Mã đối tượng',
                  value: `${serviceLabel(detailEntry.service)} · ${detailEntry.resourceId || detailEntry.id}`,
                },
                {
                  key: 'branch',
                  label: 'Cơ sở',
                  value:
                    detailEntry.branchId ?? user?.branchId ?? 'Cơ sở được phân công (BRANCH)',
                },
                {
                  key: 'occurredAt',
                  label: 'Thời gian',
                  value: formatDateTimeVi(detailEntry.occurredAt),
                },
                {
                  key: 'result',
                  label: 'Kết quả',
                  value: (() => {
                    const chip = outcomeChip(detailEntry.result);
                    return <StatusBadge label={chip.label} tone={chip.tone} />;
                  })(),
                },
                {
                  key: 'correlation',
                  label: 'Request/Correlation ID',
                  value: correlationId,
                  hint: correlationId ? undefined : 'API chưa cung cấp mã này cho bản ghi.',
                },
                {
                  key: 'detail',
                  label: 'Audit Reason',
                  value: (
                    <span className="reception-audit-reason">
                      {summarizeAuditDetail(detailEntry.detail, detailEntry.action)}
                    </span>
                  ),
                },
              ]}
            />
            <p className="patient-panel__meta">
              Chỉ metadata vận hành theo quyền BRANCH, không hiển thị nội dung hồ sơ y tế (PHI)
              ngoài quyền.
            </p>
          </div>
        ) : null}
      </Modal>
    </StaffShell>
  );
}
