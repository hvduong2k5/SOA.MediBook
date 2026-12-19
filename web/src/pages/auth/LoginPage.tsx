import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { z } from 'zod';
import { Alert, Button, FormField, Input } from '@/components';
import { useAuth } from '@/features/auth/AuthContext';
import { mapAuthError } from '@/features/auth/errorMessages';
import { getDefaultRouteForRole } from '@/features/auth/roles';
import { AuthSplitLayout } from '@/pages/auth/AuthSplitLayout';
import './AuthPages.css';

const loginSchema = z.object({
  email: z.string().trim().email('Email không hợp lệ'),
  password: z.string().min(6, 'Mật khẩu tối thiểu 6 ký tự'),
});

type LoginFormValues = z.infer<typeof loginSchema>;

export function LoginPage() {
  const { user, isAuthenticated, login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [submitError, setSubmitError] = useState<string | undefined>();
  const [showPassword, setShowPassword] = useState(false);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<LoginFormValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: '', password: '' },
  });

  if (isAuthenticated && user) {
    return <Navigate to={getDefaultRouteForRole(user.roles)} replace />;
  }

  const onSubmit = async (values: LoginFormValues) => {
    setSubmitError(undefined);
    try {
      const target = await login(values);
      // Staff always land on their role home after signing in (admin → catalog,
      // doctor → queue, receptionist → queue board): returning to a stale `from`
      // page made the post-login destination depend on where the session expired.
      // Patients keep the deep link (e.g. a booking link) they were sent to.
      const isStaffHome =
        target.startsWith('/admin') ||
        target.startsWith('/doctor') ||
        target.startsWith('/reception');
      const from = (location.state as { from?: string } | null)?.from;
      navigate(!isStaffHome && from && from !== '/login' ? from : target, { replace: true });
    } catch (error) {
      setSubmitError(mapAuthError(error));
    }
  };

  return (
    <AuthSplitLayout activeTab="login">
      <h1 className="auth-card__title">Đăng nhập</h1>
      <p className="auth-card__subtitle">
        Chào mừng quay trở lại — đăng nhập để quản lý lịch khám, số thứ tự và hồ sơ bệnh án.
      </p>

      {submitError && (
        <div className="auth-card__alert">
          <Alert tone="danger">{submitError}</Alert>
        </div>
      )}

      <form onSubmit={(e) => void handleSubmit(onSubmit)(e)} noValidate className="auth-form">
        <FormField id="login-email" label="Email" required error={errors.email?.message}>
          <Input
            id="login-email"
            type="email"
            autoComplete="email"
            placeholder="patient@example.com"
            hasError={Boolean(errors.email)}
            {...register('email')}
          />
        </FormField>

        <FormField id="login-password" label="Mật khẩu" required error={errors.password?.message}>
          <div className="auth-password-wrap">
            <Input
              id="login-password"
              type={showPassword ? 'text' : 'password'}
              autoComplete="current-password"
              hasError={Boolean(errors.password)}
              {...register('password')}
            />
            <button
              type="button"
              className="auth-password-toggle"
              aria-label={showPassword ? 'Che ký tự' : 'Hiển thị ký tự'}
              aria-pressed={showPassword}
              onClick={() => setShowPassword((prev) => !prev)}
            >
              {showPassword ? 'Ẩn' : 'Hiện'}
            </button>
          </div>
        </FormField>

        <Button type="submit" loading={isSubmitting}>
          Đăng nhập
        </Button>
      </form>

      <p className="auth-card__footer">
        Chưa có tài khoản bệnh nhân?{' '}
        <Link to="/register" className="auth-card__link">
          Đăng ký tài khoản mới
        </Link>
      </p>
    </AuthSplitLayout>
  );
}
