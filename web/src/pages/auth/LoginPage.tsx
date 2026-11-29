import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { z } from 'zod';
import { Alert, Button, FormField, Input, PublicShell } from '@/components';
import { useAuth } from '@/features/auth/AuthContext';
import { mapAuthError } from '@/features/auth/errorMessages';
import { getDefaultRouteForRole } from '@/features/auth/roles';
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
      const from = (location.state as { from?: string } | null)?.from;
      navigate(from && from !== '/login' ? from : target, { replace: true });
    } catch (error) {
      setSubmitError(mapAuthError(error));
    }
  };

  return (
    <PublicShell>
      <section className="auth-card auth-card--narrow">
        <h1 className="auth-card__title">Đăng nhập</h1>
        <p className="auth-card__subtitle">Sử dụng tài khoản MediBook của bạn để tiếp tục.</p>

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
              hasError={Boolean(errors.email)}
              {...register('email')}
            />
          </FormField>

          <FormField id="login-password" label="Mật khẩu" required error={errors.password?.message}>
            <Input
              id="login-password"
              type="password"
              autoComplete="current-password"
              hasError={Boolean(errors.password)}
              {...register('password')}
            />
          </FormField>

          <Button type="submit" loading={isSubmitting}>
            Đăng nhập
          </Button>
        </form>

        <p className="auth-card__footer">
          Chưa có tài khoản bệnh nhân?{' '}
          <Link to="/register" className="auth-card__link">
            Đăng ký
          </Link>
        </p>
      </section>
    </PublicShell>
  );
}
