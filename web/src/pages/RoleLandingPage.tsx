import { useLocation, useNavigate } from 'react-router-dom';
import { Button, PageHeader, PatientShell, StaffShell } from '@/components';
import { useAuth } from '@/features/auth/AuthContext';
import { getNavItemsForRole } from '@/features/auth/roles';
import './auth/AuthPages.css';

interface RoleLandingPageProps {
  title: string;
  subtitle: string;
  shell: 'patient' | 'staff';
}

export function RoleLandingPage({ title, subtitle, shell }: RoleLandingPageProps) {
  const { user, logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();

  if (!user) return null;

  const navItems = getNavItemsForRole(user, location.pathname);
  const handleLogout = async () => {
    await logout();
    navigate('/login', { replace: true });
  };

  const logoutBtn = (
    <Button variant="outline" size="sm" onClick={() => void handleLogout()}>
      Đăng xuất
    </Button>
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
      <PatientShell navItems={navItems} headerRight={logoutBtn}>
        {body}
      </PatientShell>
    );
  }

  return (
    <StaffShell roleLabel={user.roles.join(', ')} navItems={navItems} topbarRight={logoutBtn}>
      {body}
    </StaffShell>
  );
}
