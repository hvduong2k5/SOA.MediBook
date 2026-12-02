import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useLocation, useNavigate } from 'react-router-dom';
import { z } from 'zod';
import { authApi } from '@/api/endpoints/auth';
import { Alert, Button, FormField, Input, PageHeader, PatientShell, StaffShell } from '@/components';
import { useAuth } from '@/features/auth/AuthContext';
import { mapAuthError } from '@/features/auth/errorMessages';
import { getNavItemsForRole } from '@/features/auth/roles';
import './AuthPages.css';

const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(6, 'Vui lòng nhập mật khẩu hiện tại'),
    newPassword: z.string().min(8, 'Mật khẩu mới tối thiểu 8 ký tự'),
    confirmPassword: z.string().min(8, 'Vui lòng xác nhận mật khẩu mới'),
  })
  .refine((data) => data.newPassword === data.confirmPassword, {
    message: 'Mật khẩu xác nhận không khớp',
    path: ['confirmPassword'],
  });

type ChangePasswordValues = z.infer<typeof changePasswordSchema>;

export function ChangePasswordPage() {
  const { user, logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [submitError, setSubmitError] = useState<string | undefined>();
  const [successMsg, setSuccessMsg] = useState<string | undefined>();

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<ChangePasswordValues>({
    resolver: zodResolver(changePasswordSchema),
    defaultValues: { currentPassword: '', newPassword: '', confirmPassword: '' },
  });

  if (!user) return null;

  const navItems = getNavItemsForRole(user, location.pathname);
  const handleLogout = async () => {
    await logout();
    navigate('/login', { replace: true });
  };

  const onSubmit = async (values: ChangePasswordValues) => {
    setSubmitError(undefined);
    setSuccessMsg(undefined);
    try {
      await authApi.changeOwnPassword({
        currentPassword: values.currentPassword,
        newPassword: values.newPassword,
      });
      setSuccessMsg('Đổi mật khẩu thành công.');
      reset();
    } catch (error) {
      setSubmitError(mapAuthError(error));
    }
  };

  const content = (
    <>
      <PageHeader title="Đổi mật khẩu" subtitle={`Tài khoản: ${user.email}`} />
      <section className="auth-card auth-card--left">
        {successMsg && (
          <div className="auth-card__alert">
            <Alert tone="success">{successMsg}</Alert>
          </div>
        )}
        {submitError && (
          <div className="auth-card__alert">
            <Alert tone="danger">{submitError}</Alert>
          </div>
        )}
        <form onSubmit={(e) => void handleSubmit(onSubmit)(e)} noValidate className="auth-form">
          <FormField
            id="cp-current"
            label="Mật khẩu hiện tại"
            required
            error={errors.currentPassword?.message}
          >
            <Input
              id="cp-current"
              type="password"
              autoComplete="current-password"
              hasError={Boolean(errors.currentPassword)}
              {...register('currentPassword')}
            />
          </FormField>

          <FormField id="cp-new" label="Mật khẩu mới" required error={errors.newPassword?.message}>
            <Input
              id="cp-new"
              type="password"
              autoComplete="new-password"
              hasError={Boolean(errors.newPassword)}
              {...register('newPassword')}
            />
          </FormField>

          <FormField
            id="cp-confirm"
            label="Xác nhận mật khẩu mới"
            required
            error={errors.confirmPassword?.message}
          >
            <Input
              id="cp-confirm"
              type="password"
              autoComplete="new-password"
              hasError={Boolean(errors.confirmPassword)}
              {...register('confirmPassword')}
            />
          </FormField>

          <Button type="submit" loading={isSubmitting}>
            Cập nhật mật khẩu
          </Button>
        </form>
      </section>
    </>
  );

  const logoutBtn = (
    <Button variant="outline" size="sm" onClick={() => void handleLogout()}>
      Đăng xuất
    </Button>
  );

  if (user.roles.includes('PATIENT') && user.roles.length === 1) {
    return (
      <PatientShell navItems={navItems} user={user} onLogout={handleLogout}>
        {content}
      </PatientShell>
    );
  }

  return (
    <StaffShell roleLabel={user.roles.join(', ')} navItems={navItems} topbarRight={logoutBtn}>
      {content}
    </StaffShell>
  );
}
