import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { adminIamApi } from '@/api/endpoints/adminIam';
import { adminCatalogApi } from '@/api/endpoints/adminCatalog';
import { patientsApi } from '@/api/endpoints/patients';
import { ApiError } from '@/api/errors';
import type { BadgeTone } from '@/components/ui/StatusBadge/StatusBadge';
import type { IamDataScope, IamUserRecord, IamUserSession, IamUserStatus } from '@/api/types';
import {
  Alert,
  Button,
  ConfirmModal,
  EmptyState,
  ErrorState,
  Modal,
  PageHeader,
  RealtimeConnectionBadge,
  Skeleton,
  StaffShell,
  StatusBadge,
  TabbedDetailModal,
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
      return { label: 'Hoạt động', tone: 'success' };
    case 'PENDING':
      return { label: 'Chờ xác nhận', tone: 'warning' };
    case 'LOCKED':
      return { label: 'Đã khóa', tone: 'danger' };
    case 'DISABLED':
      return { label: 'Đã vô hiệu hóa', tone: 'danger' };
    default:
      return { label: status, tone: 'neutral' };
  }
}

function roleBadgeTone(roles: string[]): BadgeTone {
  if (roles.includes('ADMIN')) return 'info';
  if (roles.includes('DOCTOR')) return 'violet';
  if (roles.includes('RECEPTIONIST')) return 'teal';
  return 'neutral';
}

const ROLE_SCOPE_MAP: Record<string, IamDataScope> = {
  ADMIN: 'GLOBAL',
  DOCTOR: 'ASSIGNED',
  RECEPTIONIST: 'BRANCH',
  PATIENT: 'SELF',
};

const SYSTEM_ROLE_CODES = ['ADMIN', 'DOCTOR', 'RECEPTIONIST', 'PATIENT'] as const;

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
  const [detailOpen, setDetailOpen] = useState(false);
  const [detailTab, setDetailTab] = useState<'role-scope' | 'permissions' | 'sessions' | 'audit'>('role-scope');
  const [detailStatus, setDetailStatus] = useState<IamUserStatus>('ACTIVE');
  const [detailReason, setDetailReason] = useState('');
  const [detailRoleCode, setDetailRoleCode] = useState<string>('PATIENT');
  const [detailScopeId, setDetailScopeId] = useState('');
  const [detailNewPassword, setDetailNewPassword] = useState('');

  const [createOpen, setCreateOpen] = useState(false);
  const [createUsername, setCreateUsername] = useState('');
  const [createEmail, setCreateEmail] = useState('');
  const [createPhone, setCreatePhone] = useState('');
  const [createPassword, setCreatePassword] = useState('');
  const [createRoleCode, setCreateRoleCode] = useState<string>('PATIENT');
  const [createStatus, setCreateStatus] = useState<IamUserStatus>('ACTIVE');
  const [createScopeId, setCreateScopeId] = useState('');
  const [createPatientLastName, setCreatePatientLastName] = useState('');
  const [createPatientFirstName, setCreatePatientFirstName] = useState('');
  const [createError, setCreateError] = useState<string | null>(null);
  const [revokeError, setRevokeError] = useState<string | null>(null);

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

  const rolesQuery = useQuery({
    queryKey: ['admin', 'iam', 'roles'],
    queryFn: async () => (await adminIamApi.listRoles({ page: 0, size: 100 })).data.items,
    enabled: Boolean(user),
  });

  const branchesQuery = useQuery({
    queryKey: ['admin', 'iam', 'branches'],
    queryFn: async () => (await adminCatalogApi.listBranches()).items,
    enabled:
      (detailOpen && detailRoleCode === 'RECEPTIONIST') ||
      (createOpen && createRoleCode === 'RECEPTIONIST'),
  });

  const doctorsQuery = useQuery({
    queryKey: ['admin', 'iam', 'doctors'],
    queryFn: async () => (await adminCatalogApi.listDoctors()).items,
    enabled:
      (detailOpen && detailRoleCode === 'DOCTOR') ||
      (createOpen && createRoleCode === 'DOCTOR'),
  });

  // Current Identity scope (ASSIGNED doctorId / BRANCH branchId) from the user
  // record's dataScopes; authoritative over the Provider doctor.userId link.
  const identityScopeIdForRole = (roleCode: string): string => {
    const scopeType = ROLE_SCOPE_MAP[roleCode];
    if (!scopeType || !selectedUser) return '';
    return (
      selectedUser.dataScopes?.find((s) => s.scopeType === scopeType && s.scopeId)?.scopeId ?? ''
    );
  };

  // Hồ sơ bác sĩ đã liên kết với tài khoản khác (Provider doctor.userId) không cấp ASSIGNED cho người khác được.
  const detailDoctorOptions = (doctorsQuery.data ?? []).filter(
    (d) =>
      !d.userId ||
      d.userId === selectedUser?.userId ||
      d.id === identityScopeIdForRole('DOCTOR'),
  );
  const createDoctorOptions = (doctorsQuery.data ?? []).filter((d) => !d.userId);

  // Seed the scope select once from the current assignment: Identity dataScopes
  // first (SSOT), falling back to the Provider link (doctor.userId === user).
  const linkedDoctor = (doctorsQuery.data ?? []).find(
    (d) => d.userId && d.userId === selectedUser?.userId,
  );
  const seedScopeId = identityScopeIdForRole(detailRoleCode) || linkedDoctor?.id || '';
  const seededScopeUserRef = useRef<string | null>(null);
  useEffect(() => {
    if (!detailOpen) {
      seededScopeUserRef.current = null;
      return;
    }
    if (!selectedUser || seededScopeUserRef.current === selectedUser.userId) return;
    if (seedScopeId) {
      seededScopeUserRef.current = selectedUser.userId;
      setDetailScopeId(seedScopeId);
    }
  }, [detailOpen, selectedUser, seedScopeId]);

  const detailScopeType: IamDataScope = ROLE_SCOPE_MAP[detailRoleCode] ?? 'SELF';
  const roleChanged = Boolean(selectedUser && detailRoleCode !== (selectedUser.roles[0] ?? ''));
  const statusChanged = Boolean(selectedUser && detailStatus !== selectedUser.status);
  // Changing only the assigned doctor/branch (scope) must also enable Save;
  // previously the button stayed disabled unless role/status changed.
  const needsScopeId = detailScopeType === 'BRANCH' || detailScopeType === 'ASSIGNED';
  const currentScopeId = needsScopeId
    ? identityScopeIdForRole(detailRoleCode) ||
      (detailRoleCode === 'DOCTOR' ? linkedDoctor?.id ?? '' : '')
    : '';
  const scopeChanged = needsScopeId && detailScopeId !== currentScopeId;
  const scopeIdMissing = (roleChanged || scopeChanged) && needsScopeId && !detailScopeId;
  const roleOptions = useMemo(() => {
    const fromApi = (rolesQuery.data ?? []).filter((r) =>
      (SYSTEM_ROLE_CODES as readonly string[]).includes(r.roleCode),
    );
    if (fromApi.length > 0) return fromApi.map((r) => ({ roleId: r.roleId, roleCode: r.roleCode }));
    return SYSTEM_ROLE_CODES.map((roleCode) => ({ roleId: '', roleCode }));
  }, [rolesQuery.data]);

  const createScopeType: IamDataScope = ROLE_SCOPE_MAP[createRoleCode] ?? 'SELF';
  const createInvalid =
    !createUsername.trim() ||
    (!createEmail.trim() && !createPhone.trim()) ||
    createPassword.length < 10 ||
    ((createRoleCode === 'RECEPTIONIST' || createRoleCode === 'DOCTOR') && !createScopeId) ||
    (createRoleCode === 'PATIENT' &&
      (!createPatientLastName.trim() || !createPatientFirstName.trim()));

  const previewPermissions = useMemo(() => {
    if (!selectedUser) return [] as string[];
    if (selectedUser.permissions.length > 0) return selectedUser.permissions;
    const byRole = new Map((rolesQuery.data ?? []).map((r) => [r.roleCode, r.permissions]));
    return [...new Set(selectedUser.roles.flatMap((r) => byRole.get(r) ?? []))];
  }, [selectedUser, rolesQuery.data]);

  const userAuditLogs = useMemo(
    () =>
      (auditLogsQuery.data ?? []).filter(
        (log) => log.targetUserId === selectedUser?.userId || log.actorUserId === selectedUser?.userId,
      ),
    [auditLogsQuery.data, selectedUser],
  );

  const statusMutation = useMutation({
    mutationFn: async (vars: { userId: string; status: IamUserStatus; reason: string }) =>
      adminIamApi.setUserStatus(vars.userId, { status: vars.status, reason: vars.reason }),
    onSuccess: async (res) => {
      setFeedback({
        tone: 'success',
        text: `Đã cập nhật trạng thái tài khoản ${res.data.email} sang ${userStatusBadgeProps(res.data.status).label}.`,
      });
      setDetailOpen(false);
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

  const roleScopeMutation = useMutation({
    mutationFn: async (vars: { userId: string; roleCode: string; scopeType: IamDataScope; scopeId?: string; scopeOnly?: boolean }) => {
      const role = roleOptions.find((r) => r.roleCode === vars.roleCode);
      if (!role?.roleId) {
        throw new Error('Không tải được roleId cho vai trò đã chọn. Vui lòng tải lại trang và thử lại.');
      }
      await adminIamApi.replaceUserRoles(vars.userId, [role.roleId]);
      await adminIamApi.replaceUserDataScopes(vars.userId, [
        {
          roleId: role.roleId,
          scopeType: vars.scopeType,
          ...(vars.scopeId ? { scopeId: vars.scopeId } : {}),
        },
      ]);
      return vars;
    },
    onSuccess: async (vars) => {
      if (!statusChanged) {
        setFeedback({
          tone: 'success',
          text: vars.scopeOnly
            ? `Đã cập nhật phạm vi dữ liệu (${vars.scopeType}) cho tài khoản. Toàn bộ phiên đăng nhập của tài khoản đã bị thu hồi.`
            : `Đã cập nhật vai trò sang ${vars.roleCode} (${vars.scopeType}). Toàn bộ phiên đăng nhập của tài khoản đã bị thu hồi.`,
        });
        setDetailOpen(false);
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['admin', 'iam', 'users'] }),
        queryClient.invalidateQueries({ queryKey: ['admin', 'iam', 'user', vars.userId] }),
        queryClient.invalidateQueries({ queryKey: ['admin', 'iam', 'audit-logs'] }),
      ]);
      if (statusChanged) {
        statusMutation.mutate({
          userId: vars.userId,
          status: detailStatus,
          reason: detailReason.trim(),
        });
      }
    },
    onError: (err) => {
      const msg =
        err instanceof ApiError
          ? err.message || 'Không thể cập nhật vai trò tài khoản.'
          : err instanceof Error && err.message
            ? err.message
            : 'Không thể cập nhật vai trò tài khoản.';
      setFeedback({ tone: 'danger', text: msg });
    },
  });

  const passwordMutation = useMutation({
    mutationFn: async (vars: { userId: string; password: string }) =>
      adminIamApi.updateUser(vars.userId, { password: vars.password }),
    onSuccess: async (_res, vars) => {
      setDetailNewPassword('');
      setFeedback({
        tone: 'success',
        text: 'Đã đặt lại mật khẩu. Toàn bộ phiên đăng nhập của tài khoản đã bị thu hồi.',
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['admin', 'iam', 'users'] }),
        queryClient.invalidateQueries({ queryKey: ['admin', 'iam', 'user', vars.userId] }),
        queryClient.invalidateQueries({ queryKey: ['admin', 'iam', 'audit-logs'] }),
      ]);
    },
    onError: (err) => {
      const msg =
        err instanceof ApiError
          ? err.message || 'Không thể đặt lại mật khẩu.'
          : 'Không thể đặt lại mật khẩu.';
      setFeedback({ tone: 'danger', text: msg });
    },
  });

  const createMutation = useMutation({
    mutationFn: async () => {
      const roleCode = createRoleCode;
      const role = roleOptions.find((r) => r.roleCode === roleCode);
      const created = await adminIamApi.createUser({
        username: createUsername.trim(),
        email: createEmail.trim() || undefined,
        phone: createPhone.trim() || undefined,
        status: createStatus,
        password: createPassword || undefined,
        roleIds: role?.roleId ? [role.roleId] : undefined,
      });
      const failures: string[] = [];
      if (role?.roleId) {
        try {
          await adminIamApi.replaceUserDataScopes(created.data.userId, [
            {
              roleId: role.roleId,
              scopeType: ROLE_SCOPE_MAP[roleCode] ?? 'SELF',
              ...(createScopeId ? { scopeId: createScopeId } : {}),
            },
          ]);
        } catch {
          failures.push('cấp Data Scope');
        }
      }
      if (roleCode === 'PATIENT') {
        // Identity chỉ mở quyền SELF cho PATIENT khi hồ sơ Consumer đã liên kết (userId).
        try {
          await patientsApi.createPatient({
            fullName: `${createPatientLastName.trim()} ${createPatientFirstName.trim()}`.trim(),
            userId: created.data.userId,
            dateOfBirth: '',
            phone: createPhone.trim(),
          });
        } catch {
          failures.push('tạo hồ sơ bệnh nhân liên kết');
        }
      }
      return { user: created.data, failures, roleCode };
    },
    onSuccess: async ({ user, failures, roleCode }) => {
      if (failures.length > 0) {
        // Tài khoản đã tạo nhưng còn bước cấu hình lỗi: giữ popup mở và báo lỗi ngay trong popup.
        setCreateError(
          `Đã tạo tài khoản ${user.email} nhưng thất bại khi ${failures.join(' và ')}. Có thể bấm X để thoát và mở Chi tiết để bổ sung.`,
        );
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ['admin', 'iam', 'users'] }),
          queryClient.invalidateQueries({ queryKey: ['admin', 'iam', 'audit-logs'] }),
        ]);
        return;
      }
      setCreateOpen(false);
      setCreateError(null);
      setCreateUsername('');
      setCreateEmail('');
      setCreatePhone('');
      setCreatePassword('');
      setCreateScopeId('');
      setCreatePatientLastName('');
      setCreatePatientFirstName('');
      setFeedback({
        tone: 'success',
        text: `Đã tạo tài khoản ${user.email} với vai trò ${roleCode}.`,
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['admin', 'iam', 'users'] }),
        queryClient.invalidateQueries({ queryKey: ['admin', 'iam', 'audit-logs'] }),
      ]);
    },
    onError: (err) => {
      const msg =
        err instanceof ApiError
          ? err.message || 'Không thể tạo tài khoản.'
          : 'Không thể tạo tài khoản.';
      // Lỗi khi thêm mới phải hiện trong popup và popup không tự đóng.
      setCreateError(msg);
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
      setRevokeError(msg);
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

  const openDetailUser = (item: IamUserRecord) => {
    setSelectedUserId(item.userId);
    setDetailStatus(item.status);
    setDetailReason('');
    setDetailRoleCode(item.roles[0] ?? 'PATIENT');
    setDetailScopeId('');
    setDetailNewPassword('');
    setDetailTab('role-scope');
    setDetailOpen(true);
  };

  const saveDetail = () => {
    if (!selectedUser) return;
    if (!roleChanged && !statusChanged && !scopeChanged) {
      setFeedback({ tone: 'success', text: `Tài khoản ${selectedUser.email} chưa có thay đổi.` });
      return;
    }
    if (roleChanged || scopeChanged) {
      roleScopeMutation.mutate({
        userId: selectedUser.userId,
        roleCode: detailRoleCode,
        scopeType: detailScopeType,
        scopeId: detailScopeId || undefined,
        scopeOnly: !roleChanged,
      });
      return;
    }
    statusMutation.mutate({
      userId: selectedUser.userId,
      status: detailStatus,
      reason: detailReason.trim(),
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
            <div className="iam-header-actions">
              <span className="catalog-feature-badge">AD02</span>
              <Button
                type="button"
                variant="primary"
                size="sm"
                onClick={() => {
                  setCreateError(null);
                  setCreateOpen(true);
                }}
              >
                Tạo tài khoản
              </Button>
            </div>
          }
        />

        {feedback && !detailOpen ? <Alert tone={feedback.tone}>{feedback.text}</Alert> : null}

        <div className="patient-stack">
          <div className="patient-stack">
            <section className="ui-card patient-panel" aria-label="Bộ lọc người dùng IAM">
              <form className="iam-filter-bar" onSubmit={handleFilterSubmit}>
                <div className="ui-field">
                  <label className="ui-field__label" htmlFor="iam-search-keyword">
                    Tìm kiếm
                  </label>
                  <input
                    id="iam-search-keyword"
                    className="ui-input"
                    type="search"
                    value={keywordInput}
                    onChange={(e) => setKeywordInput(e.target.value)}
                    placeholder="Email, tên đăng nhập hoặc user ID..."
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
                    <option value="">Tất cả vai trò</option>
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
                    <option value="">Tất cả trạng thái</option>
                    <option value="ACTIVE">Hoạt động</option>
                    <option value="PENDING">Chờ xác nhận</option>
                    <option value="LOCKED">Đã khóa</option>
                    <option value="DISABLED">Đã vô hiệu hóa</option>
                  </select>
                </div>
                <div className="catalog-filter-bar__action">
                  <Button type="submit" variant="primary">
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
                        <th>Tên / Email</th>
                        <th>Vai trò</th>
                        <th>Data Scope</th>
                        <th>Trạng thái</th>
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
                                <strong>{item.fullName}</strong>
                                <div className="patient-panel__meta">{item.email}</div>
                              </div>
                            </td>
                            <td>
                              <StatusBadge label={item.roles.join(', ')} tone={roleBadgeTone(item.roles)} />
                            </td>
                            <td>
                              <span>{item.dataScope}</span>
                            </td>
                            <td>
                              <StatusBadge label={badge.label} tone={badge.tone} />
                            </td>
                            <td>
                              <div className="patient-actions-row">
                                <Button
                                  size="sm"
                                  variant="secondary" className="admin-detail-button"
                                  onClick={() => openDetailUser(item)}
                                >
                                  Chi tiết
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

          <TabbedDetailModal
            open={detailOpen}
            onClose={() => setDetailOpen(false)}
            title={`Chi tiết tài khoản${selectedUser ? ` · ${selectedUser.username}` : ''}`}
            tabs={[
              { id: 'role-scope', label: 'Vai trò & Data Scope' },
              { id: 'permissions', label: 'Permission Preview' },
              { id: 'sessions', label: 'Phiên hoạt động' },
              { id: 'audit', label: 'IAM Audit Log' },
            ]}
            activeTabId={detailTab}
            onTabChange={(id) => setDetailTab(id as typeof detailTab)}
            tabListLabel="Chi tiết tài khoản IAM"
            feedback={feedback}
          >
            {detailTab === 'role-scope' ? (
              <>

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

                  <div className="ui-field">
                    <label className="ui-field__label" htmlFor="iam-detail-code">
                      Mã tài khoản
                    </label>
                    <input id="iam-detail-code" className="ui-input" readOnly value={selectedUser.username} />
                  </div>
                  <div className="ui-field">
                    <label className="ui-field__label" htmlFor="iam-detail-role">
                      Vai trò (Role)
                    </label>
                    <select
                      id="iam-detail-role"
                      className="ui-input"
                      value={detailRoleCode}
                      onChange={(e) => {
                        setDetailRoleCode(e.target.value);
                        setDetailScopeId('');
                      }}
                    >
                      {roleOptions.map((r) => (
                        <option key={r.roleCode} value={r.roleCode}>
                          {r.roleCode}
                        </option>
                      ))}
                    </select>
                    <p className="patient-panel__meta">
                      Đổi vai trò sẽ thu hồi toàn bộ phiên đăng nhập của tài khoản.
                    </p>
                  </div>
                  <div className="ui-field">
                    <label className="ui-field__label" htmlFor="iam-detail-scope">
                      Data Scope
                    </label>
                    <select id="iam-detail-scope" className="ui-input" disabled value={detailScopeType}>
                      <option value="GLOBAL">GLOBAL</option>
                      <option value="BRANCH">BRANCH</option>
                      <option value="ASSIGNED">ASSIGNED</option>
                      <option value="SELF">SELF</option>
                    </select>
                    <p className="patient-panel__meta">
                      Data Scope suy ra theo vai trò: PATIENT→SELF, DOCTOR→ASSIGNED,
                      RECEPTIONIST→BRANCH, ADMIN→GLOBAL.
                    </p>
                  </div>
                  {detailRoleCode === 'RECEPTIONIST' ? (
                    <div className="ui-field">
                      <label className="ui-field__label" htmlFor="iam-detail-branch">
                        Cơ sở áp dụng (Branch) *
                      </label>
                      <select
                        id="iam-detail-branch"
                        className="ui-input"
                        value={detailScopeId}
                        onChange={(e) => setDetailScopeId(e.target.value)}
                      >
                        <option value="">Chọn cơ sở...</option>
                        {(branchesQuery.data ?? []).map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.name} ({b.code})
                          </option>
                        ))}
                      </select>
                      {branchesQuery.isPending ? (
                        <p className="patient-panel__meta">Đang tải danh sách cơ sở...</p>
                      ) : branchesQuery.isError ? (
                        <p className="patient-panel__meta">Không tải được danh sách cơ sở.</p>
                      ) : null}
                    </div>
                  ) : null}
                  {detailRoleCode === 'DOCTOR' ? (
                    <div className="ui-field">
                      <label className="ui-field__label" htmlFor="iam-detail-doctor">
                        Hồ sơ bác sĩ được phân công *
                      </label>
                      <select
                        id="iam-detail-doctor"
                        className="ui-input"
                        value={detailScopeId}
                        onChange={(e) => setDetailScopeId(e.target.value)}
                      >
                        <option value="">Chọn hồ sơ bác sĩ...</option>
                        {detailDoctorOptions.map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.fullName}
                          </option>
                        ))}
                      </select>
                      {doctorsQuery.isPending ? (
                        <p className="patient-panel__meta">Đang tải danh sách bác sĩ...</p>
                      ) : doctorsQuery.isError ? (
                        <p className="patient-panel__meta">Không tải được danh sách bác sĩ.</p>
                      ) : detailScopeId &&
                        detailDoctorOptions.some((d) => d.id === detailScopeId) ? (
                        <p className="patient-panel__meta">
                          Đang phân công:{' '}
                          {
                            detailDoctorOptions.find((d) => d.id === detailScopeId)
                              ?.fullName
                          }
                        </p>
                      ) : null}
                    </div>
                  ) : null}
                  <div className="ui-field">
                    <label className="ui-field__label" htmlFor="iam-detail-status">
                      Trạng thái tài khoản
                    </label>
                    <select
                      id="iam-detail-status"
                      className="ui-input"
                      value={detailStatus}
                      onChange={(e) => setDetailStatus(e.target.value as IamUserStatus)}
                    >
                      <option value="ACTIVE">Hoạt động</option>
                      <option value="PENDING">Chờ xác nhận</option>
                      <option value="LOCKED">Đã khóa</option>
                      <option value="DISABLED">Đã vô hiệu hóa</option>
                    </select>
                  </div>
                  <div className="ui-field">
                    <label className="ui-field__label" htmlFor="iam-detail-reason">
                      Lý do thay đổi (Audit Reason) *
                    </label>
                    <input
                      id="iam-detail-reason"
                      className="ui-input"
                      value={detailReason}
                      onChange={(e) => setDetailReason(e.target.value)}
                      placeholder="Nhập lý do thay đổi trạng thái tài khoản..."
                    />
                  </div>
                  <div className="ui-field">
                    <label className="ui-field__label" htmlFor="iam-detail-new-password">
                      Mật khẩu mới (đặt lại bởi Admin)
                    </label>
                    <input
                      id="iam-detail-new-password"
                      className="ui-input"
                      type="password"
                      autoComplete="new-password"
                      value={detailNewPassword}
                      onChange={(e) => setDetailNewPassword(e.target.value)}
                      placeholder="Nhập mật khẩu mới (tối thiểu 10 ký tự)..."
                    />
                    <p className="patient-panel__meta">
                      Để trống nếu không đổi mật khẩu. Đặt lại mật khẩu sẽ thu hồi toàn bộ phiên
                      đăng nhập của tài khoản.
                    </p>
                  </div>
                  <div className="iam-detail-actions">
                    <Button
                      type="button"
                      variant="outline"
                      loading={passwordMutation.isPending}
                      disabled={detailNewPassword.length < 10}
                      onClick={() =>
                        selectedUser &&
                        passwordMutation.mutate({
                          userId: selectedUser.userId,
                          password: detailNewPassword,
                        })
                      }
                    >
                      Đặt lại mật khẩu
                    </Button>
                  </div>
                  <div className="iam-detail-actions">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => {
                        setDetailStatus(selectedUser.status);
                        setDetailRoleCode(selectedUser.roles[0] ?? 'PATIENT');
                        setDetailScopeId(currentScopeId);
                        setDetailReason('');
                      }}
                    >
                      Đặt lại
                    </Button>
                    <Button
                      type="button"
                      variant="primary"
                      loading={statusMutation.isPending || roleScopeMutation.isPending}
                      disabled={
                        (!roleChanged && !statusChanged && !scopeChanged) ||
                        scopeIdMissing ||
                        (statusChanged &&
                          (detailStatus === 'LOCKED' || detailStatus === 'DISABLED') &&
                          !detailReason.trim())
                      }
                      onClick={saveDetail}
                    >
                      Lưu thay đổi
                    </Button>
                  </div>

                </div>
              )}
              </>
            ) : null}

            {detailTab === 'permissions' ? (
              <section aria-label="Permission Preview">
                <div className="patient-panel__head">
                  <h3 className="patient-info-box__title">Permission Preview (Chỉ đọc)</h3>
                  <StatusBadge label="Chỉ đọc" tone="info" />
                </div>
                {previewPermissions.length === 0 ? (
                  <p className="patient-panel__meta">Tài khoản chưa có quyền trực tiếp.</p>
                ) : (
                  <ul className="patient-info-box__list">
                    {previewPermissions.map((perm) => (
                      <li key={perm}>
                        <code>{perm}</code>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            ) : null}

            {detailTab === 'sessions' ? (
              <section aria-label="Phiên hoạt động">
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
                            onClick={() => {
                              setDetailOpen(false);
                              setRevokeError(null);
                              setSessionToRevoke(session);
                            }}
                          >
                            Thu hồi phiên đăng nhập
                          </Button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            ) : null}

            {detailTab === 'audit' ? (
              <section aria-label="IAM Audit Log">
                {auditLogsQuery.isPending ? (
                  <Skeleton height="120px" />
                ) : auditLogsQuery.isError ? (
                  <ErrorState
                    title="Không tải được nhật ký kiểm toán IAM"
                    onRetry={() => void auditLogsQuery.refetch()}
                  />
                ) : userAuditLogs.length === 0 ? (
                  <p className="patient-panel__meta">Chưa có bản ghi kiểm toán cho tài khoản này.</p>
                ) : (
                  <ul className="doctor-audit-list">
                    {userAuditLogs.map((log) => (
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
            ) : null}
          </TabbedDetailModal>
        </div>
      </div>

      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        className="ui-modal--wide"
        title="Tạo tài khoản IAM mới"
        footer={
          <div className="patient-actions-row">
            <Button variant="secondary" onClick={() => setCreateOpen(false)}>
              Hủy
            </Button>
            <Button
              variant="primary"
              loading={createMutation.isPending}
              disabled={createInvalid}
              onClick={() => createMutation.mutate()}
            >
              Tạo tài khoản
            </Button>
          </div>
        }
      >
        <div className="patient-stack">
          {createError ? <Alert tone="danger">{createError}</Alert> : null}
          <div className="ui-field">
            <label className="ui-field__label" htmlFor="iam-create-username">
              Tên đăng nhập *
            </label>
            <input
              id="iam-create-username"
              className="ui-input"
              value={createUsername}
              onChange={(e) => setCreateUsername(e.target.value)}
              placeholder="VD: reception02"
            />
          </div>
          <div className="ui-field">
            <label className="ui-field__label" htmlFor="iam-create-email">
              Email (bắt buộc nếu không nhập số điện thoại)
            </label>
            <input
              id="iam-create-email"
              className="ui-input"
              type="email"
              value={createEmail}
              onChange={(e) => setCreateEmail(e.target.value)}
              placeholder="VD: reception02@medibook.local"
            />
          </div>
          <div className="ui-field">
            <label className="ui-field__label" htmlFor="iam-create-phone">
              Số điện thoại
            </label>
            <input
              id="iam-create-phone"
              className="ui-input"
              value={createPhone}
              onChange={(e) => setCreatePhone(e.target.value)}
            />
          </div>
          <div className="ui-field">
            <label className="ui-field__label" htmlFor="iam-create-password">
              Mật khẩu khởi tạo *
            </label>
            <input
              id="iam-create-password"
              className="ui-input"
              type="password"
              autoComplete="new-password"
              value={createPassword}
              onChange={(e) => setCreatePassword(e.target.value)}
              placeholder="Tối thiểu 10 ký tự"
            />
          </div>
          <div className="ui-field">
            <label className="ui-field__label" htmlFor="iam-create-role">
              Vai trò (Role)
            </label>
            <select
              id="iam-create-role"
              className="ui-input"
              value={createRoleCode}
              onChange={(e) => {
                setCreateRoleCode(e.target.value);
                setCreateScopeId('');
              }}
            >
              {roleOptions.map((r) => (
                <option key={r.roleCode} value={r.roleCode}>
                  {r.roleCode}
                </option>
              ))}
            </select>
            <p className="patient-panel__meta">Data Scope sẽ được cấp theo vai trò: {createScopeType}.</p>
          </div>
          {createRoleCode === 'PATIENT' ? (
            <>
              <div className="ui-field">
                <label className="ui-field__label" htmlFor="iam-create-patient-lastname">
                  Họ bệnh nhân *
                </label>
                <input
                  id="iam-create-patient-lastname"
                  className="ui-input"
                  value={createPatientLastName}
                  onChange={(e) => setCreatePatientLastName(e.target.value)}
                  placeholder="VD: Nguyễn"
                />
              </div>
              <div className="ui-field">
                <label className="ui-field__label" htmlFor="iam-create-patient-firstname">
                  Tên bệnh nhân *
                </label>
                <input
                  id="iam-create-patient-firstname"
                  className="ui-input"
                  value={createPatientFirstName}
                  onChange={(e) => setCreatePatientFirstName(e.target.value)}
                  placeholder="VD: Văn An"
                />
                <p className="patient-panel__meta">
                  Hồ sơ bệnh nhân sẽ được tạo và liên kết với tài khoản này để mở quyền SELF.
                </p>
              </div>
            </>
          ) : null}
          {createRoleCode === 'RECEPTIONIST' ? (
            <div className="ui-field">
              <label className="ui-field__label" htmlFor="iam-create-branch">
                Cơ sở áp dụng (Branch) *
              </label>
              <select
                id="iam-create-branch"
                className="ui-input"
                value={createScopeId}
                onChange={(e) => setCreateScopeId(e.target.value)}
              >
                <option value="">Chọn cơ sở...</option>
                {(branchesQuery.data ?? []).map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} ({b.code})
                  </option>
                ))}
              </select>
              {branchesQuery.isPending ? (
                <p className="patient-panel__meta">Đang tải danh sách cơ sở...</p>
              ) : branchesQuery.isError ? (
                <p className="patient-panel__meta">Không tải được danh sách cơ sở.</p>
              ) : null}
            </div>
          ) : null}
          {createRoleCode === 'DOCTOR' ? (
            <div className="ui-field">
              <label className="ui-field__label" htmlFor="iam-create-doctor">
                Hồ sơ bác sĩ được phân công *
              </label>
              <select
                id="iam-create-doctor"
                className="ui-input"
                value={createScopeId}
                onChange={(e) => setCreateScopeId(e.target.value)}
              >
                <option value="">Chọn hồ sơ bác sĩ...</option>
                {createDoctorOptions.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.fullName}
                  </option>
                ))}
              </select>
              {doctorsQuery.isPending ? (
                <p className="patient-panel__meta">Đang tải danh sách bác sĩ...</p>
              ) : doctorsQuery.isError ? (
                <p className="patient-panel__meta">Không tải được danh sách bác sĩ.</p>
              ) : null}
            </div>
          ) : null}
          <div className="ui-field">
            <label className="ui-field__label" htmlFor="iam-create-status">
              Trạng thái khởi tạo
            </label>
            <select
              id="iam-create-status"
              className="ui-input"
              value={createStatus}
              onChange={(e) => setCreateStatus(e.target.value as IamUserStatus)}
            >
              <option value="ACTIVE">Hoạt động</option>
              <option value="PENDING">Chờ xác nhận</option>
            </select>
          </div>
        </div>
      </Modal>

      <ConfirmModal
        open={Boolean(sessionToRevoke)}
        onClose={() => setSessionToRevoke(null)}
        title="Xác nhận thu hồi phiên đăng nhập"
        confirmLabel="Xác nhận thu hồi"
        confirmVariant="danger"
        confirmLoading={revokeMutation.isPending}
        onConfirm={() => {
          if (sessionToRevoke) revokeMutation.mutate(sessionToRevoke);
        }}
        error={revokeError}
      >
        <p>
          Phiên <strong>{sessionToRevoke?.sessionId}</strong> ({sessionToRevoke?.clientLabel}) sẽ bị
          chấm dứt ngay lập tức và người dùng phải đăng nhập lại. Hành động này sẽ được ghi vào nhật
          ký kiểm toán IAM.
        </p>
      </ConfirmModal>
    </StaffShell>
  );
}
