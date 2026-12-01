import { Button, PageHeader, StaffShell } from '@/components';
import { useAuth } from '@/features/auth/AuthContext';
import { getNavItemsForRole } from '@/features/auth/roles';
import { usePageMeta } from '@/lib/seo';
import '../patient/PatientPages.css';

export function ReceptionBookingPage() {
  usePageMeta('Đặt lịch tại quầy', 'Đặt lịch khám thay bệnh nhân đã xác minh tại quầy tiếp nhận.');

  const { user } = useAuth();
  if (!user) return null;

  const navItems = getNavItemsForRole(user, '/reception/patients');

  return (
    <StaffShell roleLabel="Quầy tiếp đón" navItems={navItems}>
      <PageHeader
        title="Đặt lịch tại quầy"
        subtitle="Tạo lịch hẹn thay bệnh nhân đã xác minh — nguồn RECEPTION"
        breadcrumbs={[{ label: 'Tiếp nhận', href: '/reception/queue' }, { label: 'Đặt lịch tại quầy' }]}
        actions={
          <Button type="button" variant="outline" disabled>
            + Tạo lịch
          </Button>
        }
      />
    </StaffShell>
  );
}
