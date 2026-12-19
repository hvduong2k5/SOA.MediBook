import { useLocation, useNavigate } from 'react-router-dom';
import {
  PageHeader,
  PatientShell,
  RealtimeConnectionBadge,
  StaffShell,
} from '@/components';
import { useAuth } from '@/features/auth/AuthContext';
import { getNavItemsForRole, getStaffRoleLabel } from '@/features/auth/roles';
import { useRealtime } from '@/features/realtime/RealtimeContext';
import './auth/AuthPages.css';

interface RoleLandingPageProps {
  title: string;
  subtitle: string;
  shell: 'patient' | 'staff';
}

export function RoleLandingPage({ title, subtitle, shell }: RoleLandingPageProps) {
  const { user, logout } = useAuth();
  const { status: realtimeStatus, lastSyncAt } = useRealtime();
  const location = useLocation();
  const navigate = useNavigate();

  if (!user) return null;

  const navItems = getNavItemsForRole(user, location.pathname);
  const handleLogout = async () => {
    await logout();
    navigate('/login', { replace: true });
  };

  const headerActions = (
    <RealtimeConnectionBadge status={realtimeStatus} lastSyncAt={lastSyncAt} />
  );

  const body = (
    <>
      <PageHeader title={title} subtitle={subtitle} />
      <section className="role-landing-card">
        <p className="role-landing-card__text">
          Xin chào <strong>{user.fullName}</strong> ({user.roles.join(', ')}).
        </p>
      </section>
    </>
  );

  if (shell === 'patient') {
    return (
      <PatientShell
        navItems={navItems}
        user={user}
        onLogout={handleLogout}
        headerRight={<RealtimeConnectionBadge status={realtimeStatus} lastSyncAt={lastSyncAt} />}
      >
        {body}
      </PatientShell>
    );
  }

  return (
    <StaffShell
      roleLabel={getStaffRoleLabel(user)}
      pageTitle={title}
      navItems={navItems}
      user={user}
      onLogout={handleLogout}
      topbarRight={headerActions}
    >
      {body}
    </StaffShell>
  );
}
