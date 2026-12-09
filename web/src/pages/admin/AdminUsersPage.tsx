import { useLocation } from 'react-router-dom';
import { Alert, PageHeader, RealtimeConnectionBadge, StaffShell } from '@/components';
import { useAuth } from '@/features/auth/AuthContext';
import { getNavItemsForRole, getStaffRoleLabel } from '@/features/auth/roles';
import { useRealtime } from '@/features/realtime/RealtimeContext';
import { usePageMeta } from '@/lib/seo';
import '../patient/PatientPages.css';

export function AdminUsersPage() {
  usePageMeta(
    'Quản trị người dùng và quyền',
    'Quản lý tài khoản, phân quyền và phiên đăng nhập hiện chưa được triển khai.',
  );

  const { user, logout } = useAuth();
  const location = useLocation();
  const { status: realtimeStatus, lastSyncAt } = useRealtime();

  if (!user) return null;

  const navItems = getNavItemsForRole(user, location.pathname);
  const roleLabel = getStaffRoleLabel(user);

  return (
    <StaffShell
      roleLabel={roleLabel}
      contextLabel="Quản trị"
      pageTitle="Quản trị người dùng và quyền"
      navItems={navItems}
      user={user}
      onLogout={logout}
      topbarRight={<RealtimeConnectionBadge status={realtimeStatus} lastSyncAt={lastSyncAt} />}
    >
      <div className="patient-page">
        <PageHeader
          breadcrumbs={[{ label: 'Quản trị' }, { label: 'Người dùng và quyền' }]}
          title="Người dùng và quyền"
          subtitle="Các thao tác quản trị IAM chưa nằm trong phạm vi triển khai hiện tại."
        />
        <Alert tone="warning" title="Tính năng đang hoãn">
          Quản lý tài khoản, vai trò, quyền, phiên đăng nhập và nhật ký Identity đang được hoãn theo hợp đồng API.
          Trang này không gửi yêu cầu tới Identity Service.
        </Alert>
      </div>
    </StaffShell>
  );
}
