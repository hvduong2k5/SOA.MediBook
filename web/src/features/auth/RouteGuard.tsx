import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import type { UserRole } from '@/api/types';
import { Skeleton } from '@/components';
import { useAuth } from '@/features/auth/AuthContext';
import { getDefaultRouteForRole, hasRequiredAccess } from '@/features/auth/roles';
import '@/pages/auth/AuthPages.css';

interface RouteGuardProps {
  roles?: UserRole[];
  permissions?: string[];
  children: ReactNode;
}

export function RouteGuard({ roles, permissions, children }: RouteGuardProps) {
  const { user, isAuthenticated, isInitializing } = useAuth();
  const location = useLocation();

  // Do NOT flash protected UI while session bootstrap is running
  if (isInitializing) {
    return (
      <main className="auth-guard-loading" aria-busy="true">
        <Skeleton height={28} width="40%" />
        <div className="auth-guard-loading__body">
          <Skeleton height={120} />
        </div>
      </main>
    );
  }

  if (!isAuthenticated) {
    return <Navigate to="/login" state={{ from: location.pathname }} replace />;
  }

  if (!hasRequiredAccess(user, { roles, permissions })) {
    // Đã đăng nhập nhưng không đủ quyền: đưa về trang chủ của role thay vì màn hình cấm.
    return <Navigate to={getDefaultRouteForRole(user?.roles ?? [])} replace />;
  }

  return <>{children}</>;
}
