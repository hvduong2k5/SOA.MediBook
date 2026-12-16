import { Suspense, lazy } from 'react';
import { createBrowserRouter, Navigate, RouterProvider, useLocation } from 'react-router-dom';
import { Skeleton } from '@/components';
import { useAuth } from '@/features/auth/AuthContext';
import { getDefaultRouteForRole } from '@/features/auth/roles';
import { RouteGuard } from '@/features/auth/RouteGuard';
import { HomePage } from '@/pages/HomePage';

const SpecialtiesPage = lazy(() =>
  import('@/pages/public/SpecialtiesPage').then((m) => ({ default: m.SpecialtiesPage })),
);
const SpecialtyDetailPage = lazy(() =>
  import('@/pages/public/SpecialtyDetailPage').then((m) => ({ default: m.SpecialtyDetailPage })),
);
const DoctorsPage = lazy(() =>
  import('@/pages/public/DoctorsPage').then((m) => ({ default: m.DoctorsPage })),
);
const DoctorDetailPage = lazy(() =>
  import('@/pages/public/DoctorDetailPage').then((m) => ({ default: m.DoctorDetailPage })),
);
const LoginPage = lazy(() =>
  import('@/pages/auth/LoginPage').then((m) => ({ default: m.LoginPage })),
);
const RegisterPage = lazy(() =>
  import('@/pages/auth/RegisterPage').then((m) => ({ default: m.RegisterPage })),
);
const ChangePasswordPage = lazy(() =>
  import('@/pages/auth/ChangePasswordPage').then((m) => ({ default: m.ChangePasswordPage })),
);
const PatientDashboardPage = lazy(() =>
  import('@/pages/patient/PatientDashboardPage').then((m) => ({ default: m.PatientDashboardPage })),
);
const PatientProfilePage = lazy(() =>
  import('@/pages/patient/PatientProfilePage').then((m) => ({ default: m.PatientProfilePage })),
);
const BookAppointmentPage = lazy(() =>
  import('@/pages/patient/BookAppointmentPage').then((m) => ({ default: m.BookAppointmentPage })),
);
const NotificationsPage = lazy(() =>
  import('@/pages/patient/NotificationsPage').then((m) => ({ default: m.NotificationsPage })),
);
const AppointmentsPage = lazy(() =>
  import('@/pages/patient/AppointmentsPage').then((m) => ({ default: m.AppointmentsPage })),
);
const QueueTrackerPage = lazy(() =>
  import('@/pages/patient/QueueTrackerPage').then((m) => ({ default: m.QueueTrackerPage })),
);
const MedicalHistoryPage = lazy(() =>
  import('@/pages/patient/MedicalHistoryPage').then((m) => ({ default: m.MedicalHistoryPage })),
);
const ReceptionPatientsPage = lazy(() =>
  import('@/pages/reception/ReceptionPatientsPage').then((m) => ({
    default: m.ReceptionPatientsPage,
  })),
);
const ReceptionBookingPage = lazy(() =>
  import('@/pages/reception/ReceptionBookingPage').then((m) => ({
    default: m.ReceptionBookingPage,
  })),
);
const ReceptionCheckInPage = lazy(() =>
  import('@/pages/reception/ReceptionCheckInPage').then((m) => ({
    default: m.ReceptionCheckInPage,
  })),
);
const ReceptionQueueBoardPage = lazy(() =>
  import('@/pages/reception/ReceptionQueueBoardPage').then((m) => ({
    default: m.ReceptionQueueBoardPage,
  })),
);
const ReceptionWalkInPage = lazy(() =>
  import('@/pages/reception/ReceptionWalkInPage').then((m) => ({ default: m.ReceptionWalkInPage })),
);
const ReceptionAuditPage = lazy(() =>
  import('@/pages/reception/ReceptionAuditPage').then((m) => ({
    default: m.ReceptionAuditPage,
  })),
);
const DoctorSchedulesPage = lazy(() =>
  import('@/pages/doctor/DoctorSchedulesPage').then((m) => ({ default: m.DoctorSchedulesPage })),
);
const DoctorEncounterPage = lazy(() =>
  import('@/pages/doctor/DoctorEncounterPage').then((m) => ({ default: m.DoctorEncounterPage })),
);
const DoctorDiagnosticsPage = lazy(() =>
  import('@/pages/doctor/DoctorDiagnosticsPage').then((m) => ({
    default: m.DoctorDiagnosticsPage,
  })),
);
const DoctorPrescriptionsPage = lazy(() =>
  import('@/pages/doctor/DoctorPrescriptionsPage').then((m) => ({
    default: m.DoctorPrescriptionsPage,
  })),
);
const DoctorPublishPage = lazy(() =>
  import('@/pages/doctor/DoctorPublishPage').then((m) => ({
    default: m.DoctorPublishPage,
  })),
);
const DoctorAssignedQueuePage = lazy(() =>
  import('@/pages/doctor/DoctorAssignedQueuePage').then((m) => ({
    default: m.DoctorAssignedQueuePage,
  })),
);
const AdminCatalogPage = lazy(() =>
  import('@/pages/admin/AdminCatalogPage').then((m) => ({ default: m.AdminCatalogPage })),
);
const AdminSchedulesPage = lazy(() =>
  import('@/pages/admin/AdminSchedulesPage').then((m) => ({ default: m.AdminSchedulesPage })),
);
const AdminPoliciesPage = lazy(() =>
  import('@/pages/admin/AdminPoliciesPage').then((m) => ({ default: m.AdminPoliciesPage })),
);
const AdminNotificationsPage = lazy(() =>
  import('@/pages/admin/AdminNotificationsPage').then((m) => ({
    default: m.AdminNotificationsPage,
  })),
);
const AdminAuditPage = lazy(() =>
  import('@/pages/admin/AdminAuditPage').then((m) => ({
    default: m.AdminAuditPage,
  })),
);
const AdminUsersPage = lazy(() =>
  import('@/pages/admin/AdminUsersPage').then((m) => ({ default: m.AdminUsersPage })),
);
const AdminStatisticsPage = lazy(() =>
  import('@/pages/admin/AdminStatisticsPage').then((m) => ({ default: m.AdminStatisticsPage })),
);
const RoleLandingPage = lazy(() =>
  import('@/pages/RoleLandingPage').then((m) => ({ default: m.RoleLandingPage })),
);

function RouteFallback() {
  return (
    <main className="route-loading-fallback" aria-busy="true" aria-label="Đang tải trang">
      <Skeleton height="220px" />
    </main>
  );
}

/** Đường dẫn không tồn tại: đã đăng nhập -> trang chủ của role; chưa đăng nhập -> login. */
function RoleHomeRedirect() {
  const { user, isAuthenticated, isInitializing } = useAuth();
  const location = useLocation();
  if (isInitializing) return <RouteFallback />;
  if (!isAuthenticated || !user) {
    return <Navigate to="/login" state={{ from: location.pathname }} replace />;
  }
  return <Navigate to={getDefaultRouteForRole(user.roles)} replace />;
}

export function preloadPrimaryRoutes() {
  void import('@/pages/auth/LoginPage');
  void import('@/pages/patient/BookAppointmentPage');
  void import('@/pages/reception/ReceptionQueueBoardPage');
  void import('@/pages/doctor/DoctorEncounterPage');
}

/**
 * Note: F004 (forgot/reset password) is OUT per demo-scope.md — NO routes for it.
 */
const router = createBrowserRouter([
  { path: '/', element: <HomePage /> },
  { path: '/specialties', element: <SpecialtiesPage /> },
  { path: '/specialties/:specialtyId', element: <SpecialtyDetailPage /> },
  { path: '/doctors', element: <DoctorsPage /> },
  { path: '/doctors/:doctorId', element: <DoctorDetailPage /> },
  { path: '/login', element: <LoginPage /> },
  { path: '/register', element: <RegisterPage /> },
  {
    path: '/account/password',
    element: (
      <RouteGuard>
        <ChangePasswordPage />
      </RouteGuard>
    ),
  },
  {
    path: '/patient/dashboard',
    element: (
      <RouteGuard roles={['PATIENT']}>
        <PatientDashboardPage />
      </RouteGuard>
    ),
  },
  {
    path: '/patient/profile',
    element: (
      <RouteGuard roles={['PATIENT']}>
        <PatientProfilePage />
      </RouteGuard>
    ),
  },
  {
    path: '/patient/appointments',
    element: (
      <RouteGuard roles={['PATIENT']}>
        <AppointmentsPage />
      </RouteGuard>
    ),
  },
  {
    path: '/patient/queue',
    element: (
      <RouteGuard roles={['PATIENT']}>
        <QueueTrackerPage />
      </RouteGuard>
    ),
  },
  {
    path: '/appointments',
    element: (
      <RouteGuard roles={['PATIENT', 'DOCTOR', 'RECEPTIONIST', 'ADMIN']}>
        <AppointmentsPage />
      </RouteGuard>
    ),
  },
  {
    path: '/patient/book',
    element: (
      <RouteGuard roles={['PATIENT']}>
        <BookAppointmentPage />
      </RouteGuard>
    ),
  },
  {
    path: '/patient/notifications',
    element: (
      <RouteGuard roles={['PATIENT']}>
        <NotificationsPage />
      </RouteGuard>
    ),
  },
  {
    path: '/patient/history',
    element: (
      <RouteGuard roles={['PATIENT']}>
        <MedicalHistoryPage />
      </RouteGuard>
    ),
  },
  {
    path: '/doctor/queue',
    element: (
      <RouteGuard roles={['DOCTOR']}>
        <DoctorAssignedQueuePage />
      </RouteGuard>
    ),
  },
  {
    path: '/doctor/schedules',
    element: (
      <RouteGuard roles={['DOCTOR', 'ADMIN']}>
        <DoctorSchedulesPage />
      </RouteGuard>
    ),
  },
  {
    path: '/doctor/encounters',
    element: (
      <RouteGuard roles={['DOCTOR']}>
        <DoctorEncounterPage />
      </RouteGuard>
    ),
  },
  {
    path: '/doctor/encounters/:encounterId',
    element: (
      <RouteGuard roles={['DOCTOR']}>
        <DoctorEncounterPage />
      </RouteGuard>
    ),
  },
  {
    path: '/doctor/diagnostics',
    element: (
      <RouteGuard roles={['DOCTOR']}>
        <DoctorDiagnosticsPage />
      </RouteGuard>
    ),
  },
  {
    path: '/doctor/encounters/:encounterId/diagnostics',
    element: (
      <RouteGuard roles={['DOCTOR']}>
        <DoctorDiagnosticsPage />
      </RouteGuard>
    ),
  },
  {
    path: '/doctor/prescriptions',
    element: (
      <RouteGuard roles={['DOCTOR']}>
        <DoctorPrescriptionsPage />
      </RouteGuard>
    ),
  },
  {
    path: '/doctor/encounters/:encounterId/prescriptions',
    element: (
      <RouteGuard roles={['DOCTOR']}>
        <DoctorPrescriptionsPage />
      </RouteGuard>
    ),
  },
  {
    path: '/doctor/publish',
    element: (
      <RouteGuard roles={['DOCTOR']}>
        <DoctorPublishPage />
      </RouteGuard>
    ),
  },
  {
    path: '/doctor/encounters/:encounterId/publish',
    element: (
      <RouteGuard roles={['DOCTOR']}>
        <DoctorPublishPage />
      </RouteGuard>
    ),
  },
  {
    path: '/reception/queue',
    element: (
      <RouteGuard roles={['RECEPTIONIST']}>
        <RoleLandingPage
          shell="staff"
          title="Bảng điều phối quầy tiếp nhận"
          subtitle="Check-in, tiếp nhận walk-in và điều phối hàng đợi"
        />
      </RouteGuard>
    ),
  },
  {
    path: '/reception/queue-board',
    element: (
      <RouteGuard roles={['RECEPTIONIST']}>
        <ReceptionQueueBoardPage />
      </RouteGuard>
    ),
  },
  {
    path: '/reception/checkin',
    element: (
      <RouteGuard roles={['RECEPTIONIST']}>
        <ReceptionCheckInPage />
      </RouteGuard>
    ),
  },
  {
    path: '/reception/patients',
    element: (
      <RouteGuard roles={['RECEPTIONIST']}>
        <ReceptionPatientsPage />
      </RouteGuard>
    ),
  },
  {
    path: '/reception/book',
    element: (
      <RouteGuard roles={['RECEPTIONIST']}>
        <ReceptionBookingPage />
      </RouteGuard>
    ),
  },
  {
    path: '/reception/walk-in',
    element: (
      <RouteGuard roles={['RECEPTIONIST']}>
        <ReceptionWalkInPage />
      </RouteGuard>
    ),
  },
  {
    path: '/reception/audit',
    element: (
      <RouteGuard roles={['RECEPTIONIST']}>
        <ReceptionAuditPage />
      </RouteGuard>
    ),
  },
  {
    path: '/admin/catalog',
    element: (
      <RouteGuard roles={['ADMIN']}>
        <AdminCatalogPage />
      </RouteGuard>
    ),
  },
  {
    path: '/admin/users',
    element: (
      <RouteGuard roles={['ADMIN']}>
        <AdminUsersPage />
      </RouteGuard>
    ),
  },
  {
    path: '/admin/schedules',
    element: (
      <RouteGuard roles={['ADMIN']}>
        <AdminSchedulesPage />
      </RouteGuard>
    ),
  },
  {
    path: '/admin/policies',
    element: (
      <RouteGuard roles={['ADMIN']}>
        <AdminPoliciesPage />
      </RouteGuard>
    ),
  },
  {
    path: '/admin/notifications',
    element: (
      <RouteGuard roles={['ADMIN']}>
        <AdminNotificationsPage />
      </RouteGuard>
    ),
  },
  {
    path: '/admin/audit',
    element: (
      <RouteGuard roles={['ADMIN', 'RECEPTIONIST']}>
        <AdminAuditPage />
      </RouteGuard>
    ),
  },
  {
    path: '/admin/statistics',
    element: (
      <RouteGuard roles={['ADMIN']}>
        <AdminStatisticsPage />
      </RouteGuard>
    ),
  },
  { path: '*', element: <RoleHomeRedirect /> },
]);

export function AppRouter() {
  return (
    <Suspense fallback={<RouteFallback />}>
      <RouterProvider router={router} />
    </Suspense>
  );
}
