import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { QueryClient } from '@tanstack/react-query';
import { ErrorBoundary } from '@/app/ErrorBoundary';
import { AppProviders } from '@/app/providers';
import { HomePage } from '@/pages/HomePage';
import { reportClientError, sanitizeTelemetryContext } from '@/lib/telemetry';

function ThrowingChild(): JSX.Element {
  throw new Error('Simulated UI crash for patient@example.com');
}

describe('Accessibility, ErrorBoundary & Telemetry (#72)', () => {
  it('redacts sensitive PII and token fields from telemetry context', () => {
    const safe = sanitizeTelemetryContext({
      route: '/doctor/encounters',
      boundary: 'root',
      accessToken: 'secret-jwt-token',
      authorization: 'Bearer abc',
      email: 'patient@example.com',
      phone: '0901234567',
      patientName: 'Nguyễn Văn A',
      cccd: '012345678901',
    });

    expect(safe).toEqual({
      route: '/doctor/encounters',
      boundary: 'root',
      accessToken: '[REDACTED]',
      authorization: '[REDACTED]',
      email: '[REDACTED]',
      phone: '[REDACTED]',
      patientName: '[REDACTED]',
      cccd: '[REDACTED]',
    });

    const reported = reportClientError(new TypeError('Boom'), {
      token: 'abc',
      route: '/login',
    });
    expect(reported.name).toBe('TypeError');
    expect(reported.context.token).toBe('[REDACTED]');
    expect(reported.context.route).toBe('/login');
  });

  it('ErrorBoundary renders accessible alert without exposing error message/PII', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    render(
      <ErrorBoundary>
        <ThrowingChild />
      </ErrorBoundary>,
    );

    const alertMain = screen.getByRole('alert');
    expect(alertMain).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Đã xảy ra lỗi giao diện' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tải lại trang' })).toBeInTheDocument();
    expect(screen.queryByText(/patient@example\.com/)).not.toBeInTheDocument();

    errorSpy.mockRestore();
    warnSpy.mockRestore();
  });

  it('HomePage preserves accessible landmarks and heading hierarchy', async () => {
    const router = createMemoryRouter([{ path: '/', element: <HomePage /> }], {
      initialEntries: ['/'],
    });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    render(
      <AppProviders queryClient={queryClient}>
        <RouterProvider router={router} />
      </AppProviders>,
    );

    expect(await screen.findByRole('main')).toBeInTheDocument();
    expect(screen.getByRole('banner')).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Điều hướng chính' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Đặt lịch khám dễ dàng' })).toBeInTheDocument();
    expect(screen.getByRole('search')).toBeInTheDocument();
  });
});
