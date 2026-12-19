import { catalogApi } from '@/api/endpoints/catalog';
import { useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { statisticsApi } from '@/api/endpoints/statistics';
import { adminCatalogApi } from '@/api/endpoints/adminCatalog';
import {
  Alert,
  Button,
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

function toISODate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function daysAgo(n: number): string {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return toISODate(d);
}

const fmtMinutes = (v: number | null) => (v === null ? '—' : `${Number(v).toFixed(1)} phút`);

function aggregateByDate<T extends { date: string }>(
  items: T[],
  pick: (row: T) => number,
): Array<{ label: string; value: number }> {
  const map = new Map<string, number>();
  for (const item of items) map.set(item.date, (map.get(item.date) ?? 0) + pick(item));
  return [...map.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, value]) => ({ label: `${date.slice(8, 10)}/${date.slice(5, 7)}`, value }));
}

function StatsBars({ items }: { items: Array<{ label: string; value: number }> }) {
  const max = Math.max(1, ...items.map((i) => i.value));
  if (items.length === 0) return null;
  return (
    <div className="stats-bar-chart" role="img" aria-label="Biểu đồ cột dữ liệu thống kê">
      {items.map((item, idx) => (
        <div key={`${item.label}-${idx}`} className="stats-bar-chart__col" title={`${item.label}: ${item.value}`}>
          <div
            className="stats-bar-chart__bar"
            style={{ height: `${Math.max(4, Math.round((item.value / max) * 100))}%` }}
          />
          <span className="stats-bar-chart__label">{item.label}</span>
        </div>
      ))}
    </div>
  );
}

function StatsHBars({
  items,
}: {
  items: Array<{ label: string; value: number; display: string }>;
}) {
  const max = Math.max(1, ...items.map((i) => i.value));
  if (items.length === 0) return null;
  return (
    <div className="stats-hbars" role="img" aria-label="Biểu đồ ngang dữ liệu thống kê">
      {items.map((item, idx) => (
        <div key={`${item.label}-${idx}`} className="stats-hbars__row">
          <span className="stats-hbars__label" title={item.label}>
            {item.label}
          </span>
          <span className="stats-hbars__track">
            <span
              className="stats-hbars__fill"
              style={{ width: `${Math.max(3, Math.round((item.value / max) * 100))}%` }}
            />
          </span>
          <span className="stats-hbars__value">{item.display}</span>
        </div>
      ))}
    </div>
  );
}

interface AppliedRange {
  from: string;
  to: string;
  branchId?: string;
  doctorId?: string;
}

export function AdminStatisticsPage() {
  usePageMeta(
    'Thống kê vận hành',
    'Số liệu bệnh nhân, lịch hẹn, hàng đợi và lượt khám hoàn tất theo khoảng ngày đã chọn.',
  );

  const { user, logout } = useAuth();
  const location = useLocation();
  const { status: realtimeStatus, lastSyncAt } = useRealtime();

  const today = toISODate(new Date());
  const [draftFrom, setDraftFrom] = useState(() => daysAgo(29));
  const [draftTo, setDraftTo] = useState(today);
  const [draftBranchId, setDraftBranchId] = useState('');
  const [draftDoctorId, setDraftDoctorId] = useState('');
  const [applied, setApplied] = useState<AppliedRange>({ from: daysAgo(29), to: today });

  const rangeValid = applied.from <= applied.to;
  const perms = new Set(user?.permissions ?? []);
  const canPatients = perms.has('patient.statistics.read');
  const canAppointments = perms.has('appointment.read.all');
  const canQueues = perms.has('queue.statistics.read');
  const canClinical = perms.has('encounter.statistics.read');
  const canAnyStats = canPatients || canAppointments || canQueues || canClinical;

  const patientsQuery = useQuery({
    queryKey: ['admin', 'statistics', 'patients', applied.from, applied.to],
    queryFn: async () => (await statisticsApi.getPatientCountStatistics({ from: applied.from, to: applied.to })).data,
    enabled: Boolean(user) && rangeValid && canPatients,
  });

  const appointmentsDailyQuery = useQuery({
    queryKey: ['admin', 'statistics', 'appointments-daily', applied],
    queryFn: () =>
      statisticsApi.getAppointmentDailyStatistics({
        fromDate: applied.from,
        toDate: applied.to,
        branchId: applied.branchId,
        page: 0,
        size: 50,
      }),
    enabled: Boolean(user) && rangeValid && canAppointments,
  });

  const queueDailyQuery = useQuery({
    queryKey: ['admin', 'statistics', 'queues-daily', applied],
    queryFn: () =>
      statisticsApi.getQueueDailyStatistics({
        fromDate: applied.from,
        toDate: applied.to,
        branchId: applied.branchId,
        page: 0,
        size: 50,
      }),
    enabled: Boolean(user) && rangeValid && canQueues,
  });

  const noShowsQuery = useQuery({
    queryKey: ['admin', 'statistics', 'no-shows', applied],
    queryFn: () =>
      statisticsApi.getNoShowStatistics({
        fromDate: applied.from,
        toDate: applied.to,
        branchId: applied.branchId,
        doctorId: applied.doctorId,
        page: 0,
        size: 50,
      }),
    enabled: Boolean(user) && rangeValid && canQueues,
  });

  const waitTimesQuery = useQuery({
    queryKey: ['admin', 'statistics', 'wait-times', applied],
    queryFn: async () =>
      (
        await statisticsApi.getQueueWaitTimeStatistics({
          fromDate: applied.from,
          toDate: applied.to,
          branchId: applied.branchId,
        })
      ).data,
    enabled: Boolean(user) && rangeValid && canQueues,
  });

  const completedByDoctorQuery = useQuery({
    queryKey: ['admin', 'statistics', 'completed-by-doctor', applied.from, applied.to],
    queryFn: async () =>
      (await statisticsApi.getCompletedEncountersByDoctor({ from: applied.from, to: applied.to })).data,
    enabled: Boolean(user) && rangeValid && canClinical,
  });

  const branchesQuery = useQuery({
    queryKey: ['admin', 'statistics', 'branches'],
    queryFn: () => adminCatalogApi.listBranches(),
    enabled: Boolean(user),
  });
  const branches = branchesQuery.data?.items ?? [];

  const doctors = useQuery({
    queryKey: ['catalog', 'doctors', 'directory'],
    queryFn: () => catalogApi.listDoctors({ page: 1, pageSize: 100 }),
    enabled: Boolean(user),
  });
  const specialties = useQuery({
    queryKey: ['catalog', 'specialties', 'directory'],
    queryFn: () => catalogApi.listSpecialties({ page: 1, pageSize: 100 }),
    enabled: Boolean(user),
  });
  const doctorName = (id?: string | null) => doctors.data?.items.find((d) => d.id === id)?.fullName;
  const specialtyName = (id?: string | null) => specialties.data?.items.find((s) => s.id === id)?.name;

  const patientsTotal = (patientsQuery.data ?? []).reduce((sum, r) => sum + r.patientCount, 0);
  const appointmentsTotal = (appointmentsDailyQuery.data?.items ?? []).reduce(
    (sum, r) => sum + r.totalAppointments,
    0,
  );
  const queuesTotal = (queueDailyQuery.data?.items ?? []).reduce((sum, r) => sum + r.totalTickets, 0);
  const noShowsTotal = (noShowsQuery.data?.items ?? []).reduce((sum, r) => sum + r.noShowCount, 0);

  const summaryCards = [
    {
      num: 1,
      title: 'Bệnh nhân',
      op: 'getPatientCountStatistics',
      anchor: '#stats-patients',
      can: canPatients,
      pending: patientsQuery.isPending,
      error: patientsQuery.isError,
      hasData: (patientsQuery.data?.length ?? 0) > 0,
      total: patientsTotal,
      unit: 'bệnh nhân',
    },
    {
      num: 2,
      title: 'Lịch hẹn',
      op: 'getAppointmentDailyStatistics',
      anchor: '#stats-appointments',
      can: canAppointments,
      pending: appointmentsDailyQuery.isPending,
      error: appointmentsDailyQuery.isError,
      hasData: (appointmentsDailyQuery.data?.items.length ?? 0) > 0,
      total: appointmentsTotal,
      unit: 'lượt hẹn',
    },
    {
      num: 3,
      title: 'Hàng đợi',
      op: 'getQueueDailyStatistics',
      anchor: '#stats-queues',
      can: canQueues,
      pending: queueDailyQuery.isPending,
      error: queueDailyQuery.isError,
      hasData: (queueDailyQuery.data?.items.length ?? 0) > 0,
      total: queuesTotal,
      unit: 'lượt',
    },
    {
      num: 4,
      title: 'No-show',
      op: 'getNoShowStatistics',
      anchor: '#stats-noshows',
      can: canQueues,
      pending: noShowsQuery.isPending,
      error: noShowsQuery.isError,
      hasData: (noShowsQuery.data?.items.length ?? 0) > 0,
      total: noShowsTotal,
      unit: 'lượt không đến',
    },
  ];

  if (!user) return null;

  const navItems = getNavItemsForRole(user, location.pathname);
  const roleLabel = getStaffRoleLabel(user);

  const applyRange = () => {
    setApplied({
      from: draftFrom,
      to: draftTo,
      branchId: draftBranchId.trim() || undefined,
      doctorId: draftDoctorId.trim() || undefined,
    });
  };

  return (
    <StaffShell
      roleLabel={roleLabel}
      contextLabel="Thống kê vận hành · GLOBAL"
      pageTitle="Thống kê vận hành"
      navItems={navItems}
      user={user}
      onLogout={logout}
      topbarRight={<RealtimeConnectionBadge status={realtimeStatus} lastSyncAt={lastSyncAt} />}
    >
      <div className="patient-page statistics-page">
        <PageHeader
          breadcrumbs={[{ label: 'Administration' }, { label: 'Thống kê vận hành' }]}
          title="Thống kê vận hành"
          subtitle="Lịch hẹn, hàng đợi, thời gian chờ, no-show và lượt khám."
          actions={<span className="catalog-feature-badge">AD07</span>}
        />

        {!canAnyStats ? (
          <Alert tone="warning">
            Tài khoản hiện tại không có quyền xem thống kê (cần ít nhất một quyền thống kê tương ứng).
          </Alert>
        ) : null}

        <section className="ui-card patient-panel" aria-label="Bộ lọc khoảng ngày">
          <form
            className="stats-filter-bar"
            onSubmit={(e) => {
              e.preventDefault();
              applyRange();
            }}
          >
            <div className="ui-field">
              <label className="ui-field__label" htmlFor="stats-from-date">
                Từ ngày
              </label>
              <input
                id="stats-from-date"
                className="ui-input"
                type="date"
                value={draftFrom}
                onChange={(e) => setDraftFrom(e.target.value)}
              />
            </div>
            <div className="ui-field">
              <label className="ui-field__label" htmlFor="stats-to-date">
                Đến ngày
              </label>
              <input
                id="stats-to-date"
                className="ui-input"
                type="date"
                value={draftTo}
                onChange={(e) => setDraftTo(e.target.value)}
              />
            </div>
            <div className="ui-field">
              <label className="ui-field__label" htmlFor="stats-branch-id">
                Cơ sở
              </label>
              <select
                id="stats-branch-id"
                className="ui-input"
                value={draftBranchId}
                onChange={(e) => setDraftBranchId(e.target.value)}
              >
                <option value="">Tất cả cơ sở được gán</option>
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} ({b.code})
                  </option>
                ))}
              </select>
            </div>
            <div className="catalog-filter-bar__action">
              <Button
                type="submit"
                variant="primary"
                disabled={!draftFrom || !draftTo || draftFrom > draftTo}
              >
                ⧩ Áp dụng
              </Button>
            </div>
          </form>
          <div className="patient-stack" style={{ marginTop: 'var(--space-3)' }}>
            <div className="ui-field">
              <label className="ui-field__label" htmlFor="stats-doctor-id">
                Bác sĩ cho thống kê không đến (tuỳ chọn)
              </label>
              <input
                id="stats-doctor-id"
                className="ui-input"
                placeholder="doctorId"
                value={draftDoctorId}
                onChange={(e) => setDraftDoctorId(e.target.value)}
              />
            </div>
            {draftFrom > draftTo ? (
              <Alert tone="danger">Ngày bắt đầu phải trước hoặc bằng ngày kết thúc.</Alert>
            ) : null}
          </div>
        </section>

        <section className="stats-summary-grid" aria-label="Tổng quan thống kê">
          {summaryCards.map((card) => (
            <article key={card.num} className="ui-card patient-panel stats-summary-card">
              <div className="patient-panel__head">
                <span className="stats-summary-card__num" aria-hidden="true">
                  {card.num}
                </span>
                {!card.can ? (
                  <StatusBadge label="Chưa có quyền" tone="warning" />
                ) : card.pending ? (
                  <StatusBadge label="Đang tải" tone="neutral" />
                ) : card.error ? (
                  <StatusBadge label="Lỗi tải" tone="danger" />
                ) : card.hasData ? (
                  <StatusBadge label="Đã có dữ liệu" tone="success" />
                ) : (
                  <StatusBadge label="Chưa có dữ liệu" tone="neutral" />
                )}
              </div>
              <h3 className="stats-summary-card__title">{card.title}</h3>
              <p className="patient-panel__meta">
                <code>{card.op}</code>
              </p>
              <div className="stats-summary-card__foot">
                <span className="patient-panel__meta">
                  {!card.can
                    ? 'Không đủ quyền'
                    : card.pending
                      ? 'Đang tải dữ liệu...'
                      : card.error
                        ? 'Lỗi tải dữ liệu'
                        : card.hasData
                          ? `Tổng: ${card.total} ${card.unit}`
                          : 'Chưa có dữ liệu'}
                </span>
                <a className="stats-summary-card__link" href={card.anchor}>
                  Xem chi tiết →
                </a>
              </div>
            </article>
          ))}
        </section>

        {canPatients ? (
          <section id="stats-patients" className="ui-card patient-panel" aria-label="Bệnh nhân theo trạng thái">
            <div className="patient-panel__head">
              <h2 className="patient-panel__title">Bệnh nhân theo trạng thái</h2>
            </div>
            {patientsQuery.isPending ? (
              <Skeleton height="120px" />
            ) : patientsQuery.isError ? (
              <ErrorState
                title="Không tải được thống kê bệnh nhân"
                onRetry={() => void patientsQuery.refetch()}
              />
            ) : patientsQuery.data && patientsQuery.data.length > 0 ? (
              <div className="patient-table-wrap"><table className="patient-table">
                <thead>
                  <tr>
                    <th>Trạng thái hồ sơ</th>
                    <th>Số bệnh nhân</th>
                  </tr>
                </thead>
                <tbody>
                  {patientsQuery.data.map((row) => (
                    <tr key={row.profileStatus}>
                      <td>{row.profileStatus}</td>
                      <td>{row.patientCount}</td>
                    </tr>
                  ))}
                </tbody>
              </table></div>
            ) : (
              <p className="patient-list-item__meta">Chưa có dữ liệu trong khoảng đã chọn.</p>
            )}
          </section>
        ) : null}

        <div className="stats-charts-grid">
        {canAppointments ? (
          <section id="stats-appointments" className="ui-card patient-panel" aria-label="Lịch hẹn theo ngày">
            <div className="patient-panel__head">
              <h2 className="patient-panel__title">Lịch hẹn theo ngày</h2>
            </div>
            {appointmentsDailyQuery.isPending ? (
              <Skeleton height="160px" />
            ) : appointmentsDailyQuery.isError ? (
              <ErrorState
                title="Không tải được thống kê lịch hẹn"
                onRetry={() => void appointmentsDailyQuery.refetch()}
              />
            ) : appointmentsDailyQuery.data && appointmentsDailyQuery.data.items.length > 0 ? (
              <>
                <StatsBars
                  items={aggregateByDate(appointmentsDailyQuery.data.items, (r) => r.totalAppointments)}
                />
              <div className="patient-table-wrap"><table className="patient-table">
                <thead>
                  <tr>
                    <th>Ngày hẹn</th>
                    <th>Chi nhánh</th>
                    <th>Tổng lịch hẹn</th>
                    <th>Theo trạng thái</th>
                  </tr>
                </thead>
                <tbody>
                  {appointmentsDailyQuery.data.items.map((row) => (
                    <tr key={`${row.date}-${row.branchId ?? 'all'}`}>
                      <td>{row.date}</td>
                      <td>{branches.find((b) => b.id === row.branchId)?.name ?? row.branchId ?? '—'}</td>
                      <td>{row.totalAppointments}</td>
                      <td>
                        {Object.entries(row.byStatus)
                          .map(([status, count]) => `${status}: ${count}`)
                          .join(' · ')}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table></div>
              </>
            ) : (
              <p className="patient-list-item__meta">Chưa có dữ liệu trong khoảng đã chọn.</p>
            )}
          </section>
        ) : null}

        {canQueues ? (
          <>
            <section id="stats-queues" className="ui-card patient-panel" aria-label="Hàng đợi theo ngày">
              <div className="patient-panel__head">
                <h2 className="patient-panel__title">Hàng đợi theo ngày</h2>
              </div>
              {queueDailyQuery.isPending ? (
                <Skeleton height="160px" />
              ) : queueDailyQuery.isError ? (
                <ErrorState
                  title="Không tải được thống kê hàng đợi"
                  onRetry={() => void queueDailyQuery.refetch()}
                />
              ) : queueDailyQuery.data && queueDailyQuery.data.items.length > 0 ? (
                <>
                  <StatsBars
                    items={aggregateByDate(queueDailyQuery.data.items, (r) => r.totalTickets)}
                  />
                <div className="patient-table-wrap"><table className="patient-table">
                  <thead>
                    <tr>
                      <th>Ngày</th>
                      <th>Chi nhánh</th>
                      <th>Tổng lượt</th>
                      <th>Hoàn tất</th>
                      <th>Không đến</th>
                      <th>Thời gian chờ trung bình</th>
                    </tr>
                  </thead>
                  <tbody>
                    {queueDailyQuery.data.items.map((row) => (
                      <tr key={`${row.date}-${row.branchId ?? 'all'}`}>
                        <td>{row.date}</td>
                        <td>{branches.find((b) => b.id === row.branchId)?.name ?? row.branchId ?? '—'}</td>
                        <td>{row.totalTickets}</td>
                        <td>{row.completedTickets}</td>
                        <td>{row.noShowTickets}</td>
                        <td>{fmtMinutes(row.averageWaitMinutes)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table></div>
                </>
              ) : (
                <p className="patient-list-item__meta">Chưa có dữ liệu trong khoảng đã chọn.</p>
              )}
            </section>

            <section className="ui-card patient-panel" aria-label="Thời gian chờ hàng đợi">
              <div className="patient-panel__head">
                <h2 className="patient-panel__title">Thời gian chờ hàng đợi</h2>
              </div>
              {waitTimesQuery.isPending ? (
                <Skeleton height="120px" />
              ) : waitTimesQuery.isError ? (
                <ErrorState
                  title="Không tải được thống kê thời gian chờ"
                  onRetry={() => void waitTimesQuery.refetch()}
                />
              ) : waitTimesQuery.data ? (
                <div className="patient-stack">
                  <StatsHBars
                    items={[
                      { label: 'Chờ trung bình', value: waitTimesQuery.data.averageWaitMinutes ?? 0, display: fmtMinutes(waitTimesQuery.data.averageWaitMinutes) },
                      { label: 'Chờ p50', value: waitTimesQuery.data.p50WaitMinutes ?? 0, display: fmtMinutes(waitTimesQuery.data.p50WaitMinutes) },
                      { label: 'Chờ p90', value: waitTimesQuery.data.p90WaitMinutes ?? 0, display: fmtMinutes(waitTimesQuery.data.p90WaitMinutes) },
                      { label: 'Khám trung bình', value: waitTimesQuery.data.averageServiceMinutes ?? 0, display: fmtMinutes(waitTimesQuery.data.averageServiceMinutes) },
                    ]}
                  />
                  <p className="patient-list-item__meta">
                    Số lượt đã gọi: <strong>{waitTimesQuery.data.ticketsSampled}</strong>
                  </p>
                  <p className="patient-list-item__meta">
                    Chờ trung bình: <strong>{fmtMinutes(waitTimesQuery.data.averageWaitMinutes)}</strong>
                  </p>
                  <p className="patient-list-item__meta">
                    Chờ p50: <strong>{fmtMinutes(waitTimesQuery.data.p50WaitMinutes)}</strong> · p90:{' '}
                    <strong>{fmtMinutes(waitTimesQuery.data.p90WaitMinutes)}</strong>
                  </p>
                  <p className="patient-list-item__meta">
                    Khám trung bình: <strong>{fmtMinutes(waitTimesQuery.data.averageServiceMinutes)}</strong>
                  </p>
                </div>
              ) : null}
            </section>

            <section id="stats-noshows" className="ui-card patient-panel" aria-label="Bệnh nhân không đến">
              <div className="patient-panel__head">
                <h2 className="patient-panel__title">Bệnh nhân không đến</h2>
              </div>
              {noShowsQuery.isPending ? (
                <Skeleton height="160px" />
              ) : noShowsQuery.isError ? (
                <ErrorState
                  title="Không tải được thống kê không đến"
                  onRetry={() => void noShowsQuery.refetch()}
                />
              ) : noShowsQuery.data && noShowsQuery.data.items.length > 0 ? (
                <div className="patient-table-wrap"><table className="patient-table">
                  <thead>
                    <tr>
                      <th>Ngày hẹn</th>
                      <th>Chi nhánh</th>
                      <th>Bác sĩ</th>
                      <th>Lịch hẹn</th>
                      <th>Không đến</th>
                      <th>Tỷ lệ</th>
                    </tr>
                  </thead>
                  <tbody>
                    {noShowsQuery.data.items.map((row) => (
                      <tr key={`${row.date}-${row.branchId ?? 'all'}-${row.doctorId ?? 'all'}`}>
                        <td>{row.date}</td>
                        <td>{branches.find((b) => b.id === row.branchId)?.name ?? row.branchId ?? '—'}</td>
                        <td>{doctorName(row.doctorId) ?? row.doctorId ?? '—'}</td>
                        <td>{row.appointmentCount}</td>
                        <td>{row.noShowCount}</td>
                        <td>{`${(row.noShowRate * 100).toFixed(1)}%`}</td>
                      </tr>
                    ))}
                  </tbody>
                </table></div>
              ) : (
                <p className="patient-list-item__meta">Chưa có dữ liệu trong khoảng đã chọn.</p>
              )}
            </section>
          </>
        ) : null}
        </div>

        {canClinical ? (
          <section className="ui-card patient-panel" aria-label="Lượt khám hoàn tất theo bác sĩ">
            <div className="patient-panel__head">
              <h2 className="patient-panel__title">Lượt khám hoàn tất theo bác sĩ</h2>
            </div>
            {completedByDoctorQuery.isPending ? (
              <Skeleton height="160px" />
            ) : completedByDoctorQuery.isError ? (
              <ErrorState
                title="Không tải được thống kê lượt khám"
                onRetry={() => void completedByDoctorQuery.refetch()}
              />
            ) : completedByDoctorQuery.data && completedByDoctorQuery.data.items.length > 0 ? (
              <>
                <StatsHBars
                  items={completedByDoctorQuery.data.items.map((row) => ({
                    label: doctorName(row.doctorId) ?? `${row.doctorId.slice(0, 8)}…`,
                    value: row.completedCount,
                    display: `${row.completedCount} lượt`,
                  }))}
                />
              <div className="patient-table-wrap"><table className="patient-table">
                <thead>
                  <tr>
                    <th>Bác sĩ</th>
                    <th>Chuyên khoa</th>
                    <th>Lượt khám hoàn tất</th>
                  </tr>
                </thead>
                <tbody>
                  {completedByDoctorQuery.data.items.map((row) => (
                    <tr key={`${row.doctorId}-${row.specialtyId ?? 'all'}`}>
                      <td>{doctorName(row.doctorId) ?? row.doctorId}</td>
                      <td>{specialtyName(row.specialtyId) ?? row.specialtyId ?? '—'}</td>
                      <td>{row.completedCount}</td>
                    </tr>
                  ))}
                </tbody>
              </table></div>
              </>
            ) : (
              <p className="patient-list-item__meta">Chưa có dữ liệu trong khoảng đã chọn.</p>
            )}
          </section>
        ) : null}
      </div>
    </StaffShell>
  );
}
