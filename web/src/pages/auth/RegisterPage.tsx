import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { z } from 'zod';
import { Alert, Button, FormField, Input, PublicShell } from '@/components';
import { useAuth } from '@/features/auth/AuthContext';
import { mapAuthError } from '@/features/auth/errorMessages';
import { getDefaultRouteForRole } from '@/features/auth/roles';
import './AuthPages.css';

const registerSchema = z.object({
  fullName: z.string().trim().min(2, 'Họ tên tối thiểu 2 ký tự'),
  email: z.string().trim().email('Email không hợp lệ'),
  phone: z.string().trim().optional(),
  password: z.string().min(8, 'Mật khẩu tối thiểu 8 ký tự'),
});

type RegisterFormValues = z.infer<typeof registerSchema>;

export function RegisterPage() {
  const { user, isAuthenticated, register: registerAccount } = useAuth();
  const navigate = useNavigate();
  const [submitError, setSubmitError] = useState<string | undefined>();

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<RegisterFormValues>({
    resolver: zodResolver(registerSchema),
    defaultValues: { fullName: '', email: '', phone: '', password: '' },
  });

  if (isAuthenticated && user) {
    return <Navigate to={getDefaultRouteForRole(user.roles)} replace />;
  }

  const onSubmit = async (values: RegisterFormValues) => {
    setSubmitError(undefined);
    try {
      const target = await registerAccount({
        fullName: values.fullName,
        email: values.email,
        phone: values.phone || undefined,
        password: values.password,
      });
      navigate(target, { replace: true });
    } catch (error) {
      setSubmitError(mapAuthError(error));
    }
  };

  return (
    <PublicShell>
      <section className="auth-card">
        <h1 className="auth-card__title">Đăng ký bệnh nhân</h1>
        <p className="auth-card__subtitle">
          Tạo tài khoản tối giản để đặt lịch khám và theo dõi số thứ tự.
        </p>

        {submitError && (
          <div className="auth-card__alert">
            <Alert tone="danger">{submitError}</Alert>
          </div>
        )}

        <form onSubmit={(e) => void handleSubmit(onSubmit)(e)} noValidate className="auth-form">
          <FormField id="reg-name" label="Họ và tên" required error={errors.fullName?.message}>
            <Input
              id="reg-name"
              autoComplete="name"
              hasError={Boolean(errors.fullName)}
              {...register('fullName')}
            />
          </FormField>

          <FormField id="reg-email" label="Email" required error={errors.email?.message}>
            <Input
              id="reg-email"
              type="email"
              autoComplete="email"
              hasError={Boolean(errors.email)}
              {...register('email')}
            />
          </FormField>

          <FormField id="reg-phone" label="Số điện thoại" error={errors.phone?.message}>
            <Input id="reg-phone" type="tel" autoComplete="tel" {...register('phone')} />
          </FormField>

          <FormField id="reg-password" label="Mật khẩu" required error={errors.password?.message}>
            <Input
              id="reg-password"
              type="password"
              autoComplete="new-password"
              hasError={Boolean(errors.password)}
              {...register('password')}
            />
          </FormField>

          <Button type="submit" loading={isSubmitting}>
            Tạo tài khoản
          </Button>
        </form>

        <p className="auth-card__footer">
          Đã có tài khoản?{' '}
          <Link to="/login" className="auth-card__link">
            Đăng nhập
          </Link>
        </p>
      </section>
    </PublicShell>
  );
}
