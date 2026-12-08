import { useMemo, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { adminIamApi } from '@/api/endpoints/adminIam';
import { ApiError } from '@/api/errors';
import type { IamUserRecord, IamUserSession, IamUserStatus } from '@/api/types';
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

function formatDateTimeVi(iso?: string | null): string {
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

function userStatusBadgeProps(status: IamUserStatus): {
  label: string;
  tone: 'success' | 'warning' | 'danger' | 'neutral';
} {
  switch (status) {
    case 'ACTIVE':
      return { label: 'ACTIVE', tone: 'success' };
    case 'PENDING':
      return { label: 'PENDING', tone: 'warning' };
    case 'LOCKED':
    case 'DISABLED':
      return { label: status, tone: 'danger' };
    default:
      return { label: status, tone: 'neutral' };
  }
}

export function AdminUsersPage() {
  usePageMeta(
    'Quản trị người dùng & quyền',
    'Quản lý tài khoản IAM, xem chi tiết phân quyền theo scope, thu hồi phiên đăng nhập và theo dõi nhật ký kiểm toán.',
  );

  const { user, logout } = useAuth();
  const location = useLocation();
  const queryClient = useQueryClient();
  const { status: realtimeStatus, lastSyncAt } = useRealtime();

  const [keywordInput, setKeywordInput] = useState('');
  const [roleInput, setRoleInput] = useState('');
  const [statusInput, setStatusInput] = useState('');

  const [appliedFilters, setAppliedFilters] = useState<{
    keyword?: string;
    roleCode?: string;
    status?: string;
  }>({});

  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [sessionToRevoke, setSessionToRevoke] = useState<IamUserSession | null>(null);

  const [auditUserFilter, setAuditUserFilter] = useState('');
  const [auditActionFilter, setAuditActionFilter] = useState('');
  const [auditFromFilter, setAuditFromFilter] = useState('');
  const [auditToFilter, setAuditToFilter] = useState('');

  const [feedback, setFeedback] = useState<{ tone: 'success' | 'danger'; text: string } | null>(
    null,
  );

  const usersQuery = useQuery({
    queryKey: ['admin', 'iam', 'users', appliedFilters],
    queryFn: async () => {
      const res = await adminIamApi.listUsers({
        keyword: appliedFilters.keyword,
        roleCode: appliedFilters.roleCode,
        status: appliedFilters.status,
        page: 0,
        size: 50,
      });
      return res.data;
    },
    enabled: Boolean(user),
  });

  const users = useMemo(() => usersQuery.data?.items ?? [], [usersQuery.data?.items]);
  const effectiveSelectedUserId = useMemo(() => {
    if (selectedUserId && users.some((u) => u.userId === selectedUserId)) return selectedUserId;
    return users.find((u) => u.roles.includes('DOCTOR'))?.userId ?? users[0]?.userId ?? null;
  }, [selectedUserId, users]);

  const userDetailQuery = useQuery({
    queryKey: ['admin', 'iam', 'user', effectiveSelectedUserId],
    queryFn: async () => (await adminIamApi.getUser(effectiveSelectedUserId!)).data,
    enabled: Boolean(effectiveSelectedUserId),
  });

  const selectedUser: IamUserRecord | null =
    userDetailQuery.data ??
    users.find((u) => u.userId === effectiveSelectedUserId) ??
    null;

  const sessionsQuery = useQuery({
    queryKey: ['admin', 'iam', 'sessions', effectiveSelectedUserId],
    queryFn: async () =>
      (await adminIamApi.listUserSessions(effectiveSelectedUserId!)).data.items,
    enabled: Boolean(effectiveSelectedUserId),
    refetchInterval: 30_000,
  });

  const auditLogsQuery = useQuery({
    queryKey: [
      'admin',
      'iam',
      'audit-logs',
      { auditUserFilter, auditActionFilter, auditFromFilter, auditToFilter },
    ],
    queryFn: async () =>
      (
        await adminIamApi.listIdentityAuditLogs({
          userId: auditUserFilter || undefined,
          action: auditActionFilter || undefined,
          from: auditFromFilter || undefined,
          to: auditToFilter || undefined,
        })
      ).data.items,
    enabled: Boolean(user),
    refetchInterval: 30_000,
  });

  const statusMutation = useMutation({
    mutationFn: async (vars: { userId: string; status: IamUserStatus; reason: string }) =>
      adminIamApi.setUserStatus(vars.userId, { status: vars.status, reason: vars.reason }),
    onSuccess: async (res) => {
      setFeedback({
        tone: 'success',
        text: `Đã cập nhật trạng thái tài khoản ${res.data.email} sang ${res.data.status}.`,
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['admin', 'iam', 'users'] }),
        queryClient.invalidateQueries({ queryKey: ['admin', 'iam', 'user', res.data.userId] }),
        queryClient.invalidateQueries({ queryKey: ['admin', 'iam', 'audit-logs'] }),
      ]);
    },
    onError: (err) => {
      const msg =
        err instanceof ApiError
          ? err.message || 'Không thể cập nhật trạng thái tài khoản.'
          : 'Không thể cập nhật trạng thái tài khoản.';
      setFeedback({ tone: 'danger', text: msg });
    },
  });

  const revokeMutation = useMutation({
    mutationFn: async (session: IamUserSession) => {
      await adminIamApi.revokeSession(session.sessionId);
      return session;
    },
    onSuccess: async (session) => {
      setSessionToRevoke(null);
      setFeedback({
        tone: 'success',
        text: `Đã thu hồi phiên ${session.sessionId} và ghi nhận vào nhật ký kiểm toán IAM.`,
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['admin', 'iam', 'sessions', session.userId] }),
        queryClient.invalidateQueries({ queryKey: ['admin', 'iam', 'audit-logs'] }),
      ]);
    },
    onError: (err) => {
      const msg =
        err instanceof ApiError
          ? err.message || 'Không thể thu hồi phiên đăng nhập.'
          : 'Không thể thu hồi phiên đăng nhập.';
      setFeedback({ tone: 'danger', text: msg });
    },
  });

  if (!user) return null;

  const navItems = getNavItemsForRole(user, location.pathname);
  const roleLabel = getStaffRoleLabel(user);

  const handleFilterSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    setAppliedFilters({
      keyword: keywordInput.trim() || undefined,
      roleCode: roleInput || undefined,
      status: statusInput || undefined,
    });
  };

  return (
    <StaffShell
      roleLabel={roleLabel}
      contextLabel="Quản trị hệ thống · GLOBAL"
      pageTitle="Quản trị người dùng & quyền"
      navItems={navItems}
      user={user}
      onLogout={logout}
      topbarRight={<RealtimeConnectionBadge status={realtimeStatus} lastSyncAt={lastSyncAt} />}
    >
      <div className="patient-page">
        <PageHeader
          breadcrumbs={[{ label: 'IAM Administration' }, { label: 'Quản trị người dùng & quyền' }]}
          title="Quản trị người dùng và phân quyền"
          subtitle="Quản lý trạng thái tài khoản, xem data scope & phiên đăng nhập và kiểm toán IAM. Tài khoản IAM tách biệt hoàn toàn với hồ sơ bệnh nhân/bác sĩ."
          actions={
            <StatusBadge
              label="Tạo user & Role/Permission CRUD: Deferred (F007/F008)"
              tone="warning"
            />
          }
        />

        <Alert tone="info" title="Phạm vi triển khai demo (F022 — SHOULD)">
          Màn hình hỗ trợ tra cứu tài khoản IAM, bật/tắt trạng thái tài khoản, xem & thu hồi phiên
          đăng nhập và kiểm toán IAM. Chức năng tạo người dùng mới và chỉnh sửa Role/Permission
          (F007/F008) được đánh dấu <strong>Deferred</strong> theo phạm vi demo.
        </Alert>

        {feedback ? <Alert tone={feedback.tone}>{feedback.text}</Alert> : null}

        <div className="doctor-workspace-grid">
          <div className="patient-stack">
            <section className="ui-card patient-panel" aria-label="Bộ lọc người dùng IAM">
              <form className="patient-filters" onSubmit={handleFilterSubmit}>
                <div className="ui-field">
                  <label className="ui-field__label" htmlFor="iam-search-keyword">
                    Tìm email / tên / user ID
                  </label>
                  <input
                    id="iam-search-keyword"
                    className="ui-input"
                    type="search"
                    value={keywordInput}
                    onChange={(e) => setKeywordInput(e.target.value)}
                    placeholder="VD: doctor01@clinic.vn hoặc USR-00428"
                  />
                </div>
                <div className="ui-field">
                  <label className="ui-field__label" htmlFor="iam-filter-role">
                    Vai trò
                  </label>
                  <select
                    id="iam-filter-role"
                    className="ui-input"
                    value={roleInput}
                    onChange={(e) => setRoleInput(e.target.value)}
                  >
                    <option value="">Tất cả</option>
                    <option value="PATIENT">PATIENT</option>
                    <option value="DOCTOR">DOCTOR</option>
                    <option value="RECEPTIONIST">RECEPTIONIST</option>
                    <option value="ADMIN">ADMIN</option>
                  </select>
                </div>
                <div className="ui-field">
                  <label className="ui-field__label" htmlFor="iam-filter-status">
                    Trạng thái
                  </label>
                  <select
                    id="iam-filter-status"
                    className="ui-input"
                    value={statusInput}
                    onChange={(e) => setStatusInput(e.target.value)}
                  >
                    <option value="">Tất cả</option>
                    <option value="ACTIVE">ACTIVE</option>
                    <option value="DISABLED">DISABLED</option>
                    <option value="LOCKED">LOCKED</option>
                    <option value="PENDING">PENDING</option>
                  </select>
                </div>
                <div className="patient-filters__action">
                  <Button type="submit" variant="secondary">
                    Lọc
                  </Button>
                </div>
              </form>
            </section>

            <section className="ui-card patient-panel" aria-label="Danh sách tài khoản IAM">
              <div className="patient-panel__head">
                <h2 className="patient-panel__title">Tài khoản IAM</h2>
                <span className="patient-panel__meta">
                  Hiển thị {users.length} / {usersQuery.data?.total ?? users.length} tài khoản ·
                  Polling đồng bộ IAM (30s)
                </span>
              </div>

              {usersQuery.isPending ? (
                <Skeleton height="220px" />
              ) : usersQuery.isError ? (
                <ErrorState
                  title="Không tải được danh sách tài khoản IAM"
                  description="Vui lòng kiểm tra quyền account.manage trong scope GLOBAL."
                  onRetry={() => void usersQuery.refetch()}
                />
              ) : users.length === 0 ? (
                <EmptyState
                  title="Không có tài khoản phù hợp"
                  description="Thử thay đổi từ khóa hoặc bộ lọc vai trò/trạng thái."
                />
              ) : (
                <div className="patient-table-wrap">
                  <table className="patient-table">
                    <thead>
                      <tr>
                        <th>Tài khoản</th>
                        <th>Vai trò</th>
                        <th>Trạng thái</th>
                        <th>Scope</th>
                        <th>Thao tác</th>
                      </tr>
                    </thead>
                    <tbody>
                      {users.map((item) => {
                        const isSelected = item.userId === effectiveSelectedUserId;
                        const badge = userStatusBadgeProps(item.status);
                        const nextStatus: IamUserStatus =
                          item.status === 'ACTIVE' ? 'DISABLED' : 'ACTIVE';
                        return (
                          <tr
                            key={item.userId}
                            className={isSelected ? 'patient-table__row--selected' : undefined}
                          >
                            <td>
                              <div className="patient-stack--tight">
                                <strong>{item.email}</strong>
                                <span className="patient-panel__meta">
                                  {item.fullName} · {item.userId}
                                </span>
                              </div>
                            </td>
                            <td>
                              <StatusBadge label={item.roles.join(', ')} tone="info" />
                            </td>
                            <td>
                              <StatusBadge label={badge.label} tone={badge.tone} />
                            </td>
                            <td>
                              <span>{item.dataScope}</span>
                            </td>
                            <td>
                              <div className="patient-actions-row">
                                <Button
                                  size="sm"
                                  variant={isSelected ? 'primary' : 'secondary'}
                                  onClick={() => setSelectedUserId(item.userId)}
                                >
                                  {isSelected ? 'Đang chọn' : 'Chi tiết'}
                                </Button>
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  disabled={statusMutation.isPending}
                                  onClick={() =>
                                    statusMutation.mutate({
                                      userId: item.userId,
                                      status: nextStatus,
                                      reason:
                                        nextStatus === 'DISABLED'
                                          ? 'Admin vô hiệu hóa tài khoản'
                                          : 'Admin kích hoạt lại tài khoản',
                                    })
                                  }
                                >
                                  {item.status === 'ACTIVE' ? 'Vô hiệu hóa' : 'Kích hoạt'}
                                </Button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <section className="ui-card patient-panel" aria-label="Nhật ký kiểm toán IAM">
              <div className="patient-panel__head">
                <h2 className="patient-panel__title">Nhật ký kiểm toán IAM</h2>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => void auditLogsQuery.refetch()}
                >
                  Làm mới
                </Button>
              </div>

              <div className="patient-filters">
                <div className="ui-field">
                  <label className="ui-field__label" htmlFor="iam-audit-user">
                    Lọc theo user (ID / email)
                  </label>
                  <input
                    id="iam-audit-user"
                    className="ui-input"
                    value={auditUserFilter}
                    onChange={(e) => setAuditUserFilter(e.target.value)}
                    placeholder="VD: doctor01@clinic.vn"
                  />
                </div>
                <div className="ui-field">
                  <label className="ui-field__label" htmlFor="iam-audit-action">
                    Hành động
                  </label>
                  <select
                    id="iam-audit-action"
                    className="ui-input"
                    value={auditActionFilter}
                    onChange={(e) => setAuditActionFilter(e.target.value)}
                  >
                    <option value="">Tất cả</option>
                    <option value="REVOKE_SESSION">REVOKE_SESSION</option>
                    <option value="SET_USER_STATUS">SET_USER_STATUS</option>
                    <option value="LOGIN_SUCCESS">LOGIN_SUCCESS</option>
                  </select>
                </div>
                <div className="ui-field">
                  <label className="ui-field__label" htmlFor="iam-audit-from">
                    Từ ngày
                  </label>
                  <input
                    id="iam-audit-from"
                    className="ui-input"
                    type="date"
                    value={auditFromFilter}
                    onChange={(e) => setAuditFromFilter(e.target.value)}
                  />
                </div>
                <div className="ui-field">
                  <label className="ui-field__label" htmlFor="iam-audit-to">
                    Đến ngày
                  </label>
                  <input
                    id="iam-audit-to"
                    className="ui-input"
                    type="date"
                    value={auditToFilter}
                    onChange={(e) => setAuditToFilter(e.target.value)}
                  />
                </div>
              </div>

              {auditLogsQuery.isPending ? (
                <Skeleton height="120px" />
              ) : auditLogsQuery.isError ? (
                <ErrorState
                  title="Không tải được nhật ký kiểm toán IAM"
                  onRetry={() => void auditLogsQuery.refetch()}
                />
              ) : (auditLogsQuery.data?.length ?? 0) === 0 ? (
                <EmptyState
                  title="Chưa có bản ghi kiểm toán phù hợp"
                  description="Thay đổi bộ lọc user, hành động hoặc khoảng ngày."
                />
              ) : (
                <ul className="doctor-audit-list">
                  {auditLogsQuery.data!.map((log) => (
                    <li key={log.id} className="doctor-audit-item">
                      <div className="doctor-audit-item__head">
                        <StatusBadge label={log.action} tone="info" />
                        <span>{formatDateTimeVi(log.occurredAt)}</span>
                      </div>
                      <p className="doctor-audit-item__detail">
                        <strong>{log.actorEmail}</strong> → {log.targetEmail ?? log.targetUserId ?? '—'}:{' '}
                        {log.detail}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>

          <aside className="patient-stack" aria-label="Chi tiết tài khoản và phiên đăng nhập">
            <section className="ui-card patient-panel">
              <div className="patient-panel__head">
                <h2 className="patient-panel__title">Cấu hình tài khoản</h2>
                {selectedUser ? (
                  <StatusBadge label={selectedUser.roles.join(', ')} tone="info" />
                ) : null}
              </div>

              {!selectedUser ? (
                <EmptyState
                  title="Chưa chọn tài khoản"
                  description="Chọn một tài khoản ở bảng bên trái để xem chi tiết và phiên hoạt động."
                />
              ) : (
                <div className="patient-stack">
                  <div>
                    <p className="doctor-publish-preview__code">{selectedUser.email}</p>
                    <p className="patient-panel__meta">
                      {selectedUser.fullName} · {selectedUser.userId}
                    </p>
                    <p className="patient-panel__meta">
                      Đăng nhập gần nhất: {formatDateTimeVi(selectedUser.lastLoginAt)}
                    </p>
                  </div>

                  <Alert tone="info">
                    Tài khoản IAM tách biệt với hồ sơ bệnh nhân / bác sĩ lâm sàng. Thay đổi tại đây
                    chỉ ảnh hưởng quyền truy cập và phiên đăng nhập.
                  </Alert>

                  <div className="patient-info-box">
                    <h3 className="patient-info-box__title">Quy ước Data Scope</h3>
                    <ul className="patient-info-box__list">
                      <li>PATIENT: SELF</li>
                      <li>DOCTOR: ASSIGNED</li>
                      <li>RECEPTIONIST: BRANCH</li>
                      <li>ADMIN: GLOBAL*</li>
                    </ul>
                  </div>

                  <div>
                    <div className="patient-panel__head">
                      <h3 className="patient-info-box__title">Permission Preview (Chỉ đọc)</h3>
                      <StatusBadge label="Deferred (F007/F008)" tone="warning" />
                    </div>
                    <ul className="patient-info-box__list">
                      {selectedUser.permissions.map((perm) => (
                        <li key={perm}>
                          <code>{perm}</code>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div>
                    <div className="patient-panel__head">
                      <h3 className="patient-info-box__title">Phiên hoạt động</h3>
                      <span className="patient-panel__meta">
                        {sessionsQuery.data?.length ?? 0} phiên
                      </span>
                    </div>

                    {sessionsQuery.isPending ? (
                      <Skeleton height="96px" />
                    ) : sessionsQuery.isError ? (
                      <ErrorState
                        title="Không tải được danh sách phiên"
                        onRetry={() => void sessionsQuery.refetch()}
                      />
                    ) : (sessionsQuery.data?.length ?? 0) === 0 ? (
                      <EmptyState
                        title="Không có phiên đang hoạt động"
                        description="Tất cả phiên của tài khoản này đã đăng xuất hoặc bị thu hồi."
                      />
                    ) : (
                      <ul className="doctor-audit-list">
                        {sessionsQuery.data!.map((session) => (
                          <li key={session.sessionId} className="doctor-audit-item">
                            <div className="doctor-audit-item__head">
                              <strong>{session.clientLabel}</strong>
                              <StatusBadge label={session.sessionId} tone="neutral" />
                            </div>
                            <p className="doctor-audit-item__detail">
                              IP: {session.ipMasked} · Hoạt động: {formatDateTimeVi(session.lastActiveAt)}
                            </p>
                            <div className="patient-actions-row">
                              <Button
                                size="sm"
                                variant="danger"
                                onClick={() => setSessionToRevoke(session)}
                              >
                                Thu hồi phiên đăng nhập
                              </Button>
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              )}
            </section>
          </aside>
        </div>
      </div>

      <Modal
        open={Boolean(sessionToRevoke)}
        onClose={() => setSessionToRevoke(null)}
        title="Xác nhận thu hồi phiên đăng nhập"
        footer={
          <div className="patient-actions-row">
            <Button variant="secondary" onClick={() => setSessionToRevoke(null)}>
              Hủy
            </Button>
            <Button
              variant="danger"
              loading={revokeMutation.isPending}
              onClick={() => {
                if (sessionToRevoke) revokeMutation.mutate(sessionToRevoke);
              }}
            >
              Xác nhận thu hồi
            </Button>
          </div>
        }
      >
        <p>
          Phiên <strong>{sessionToRevoke?.sessionId}</strong> ({sessionToRevoke?.clientLabel}) sẽ bị
          chấm dứt ngay lập tức và người dùng phải đăng nhập lại. Hành động này sẽ được ghi vào nhật
          ký kiểm toán IAM.
        </p>
      </Modal>
    </StaffShell>
  );
}
