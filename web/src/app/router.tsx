import { createBrowserRouter, RouterProvider } from 'react-router-dom';
import { RouteGuard } from '@/features/auth/RouteGuard';
import { HomePage } from '@/pages/HomePage';
import { SpecialtiesPage } from '@/pages/public/SpecialtiesPage';
import { SpecialtyDetailPage } from '@/pages/public/SpecialtyDetailPage';
import { DoctorsPage } from '@/pages/public/DoctorsPage';
import { DoctorDetailPage } from '@/pages/public/DoctorDetailPage';
import { LoginPage } from '@/pages/auth/LoginPage';
import { RegisterPage } from '@/pages/auth/RegisterPage';
import { ChangePasswordPage } from '@/pages/auth/ChangePasswordPage';
import { PatientDashboardPage } from '@/pages/patient/PatientDashboardPage';
import { PatientProfilePage } from '@/pages/patient/PatientProfilePage';
import { BookAppointmentPage } from '@/pages/patient/BookAppointmentPage';
import { NotificationsPage } from '@/pages/patient/NotificationsPage';
import { AppointmentsPage } from '@/pages/patient/AppointmentsPage';
import { QueueTrackerPage } from '@/pages/patient/QueueTrackerPage';
import { MedicalHistoryPage } from '@/pages/patient/MedicalHistoryPage';
import { ReceptionPatientsPage } from '@/pages/reception/ReceptionPatientsPage';
import { ReceptionBookingPage } from '@/pages/reception/ReceptionBookingPage';
import { ReceptionCheckInPage } from '@/pages/reception/ReceptionCheckInPage';
import { ReceptionQueueBoardPage } from '@/pages/reception/ReceptionQueueBoardPage';
import { ReceptionWalkInPage } from '@/pages/reception/ReceptionWalkInPage';
import { DoctorSchedulesPage } from '@/pages/doctor/DoctorSchedulesPage';
import { DoctorEncounterPage } from '@/pages/doctor/DoctorEncounterPage';
import { DoctorDiagnosticsPage } from '@/pages/doctor/DoctorDiagnosticsPage';
import { DoctorAssignedQueuePage } from '@/pages/doctor/DoctorAssignedQueuePage';
import { RoleLandingPage } from '@/pages/RoleLandingPage';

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
    path: '/admin/catalog',
    element: (
      <RouteGuard roles={['ADMIN']}>
        <RoleLandingPage
          shell="staff"
          title="Quản lý cơ sở & danh mục nguồn lực"
          subtitle="Cấu hình bệnh viện, chi nhánh, phòng khám và bác sĩ"
        />
      </RouteGuard>
    ),
  },
  { path: '*', element: <HomePage /> },
]);

export function AppRouter() {
  return <RouterProvider router={router} />;
}
