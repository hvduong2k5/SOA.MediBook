import { describe, expect, it } from 'vitest';
import { ApiError, parseApiError } from '@/api/errors';
import { mapAuthError } from '@/features/auth/errorMessages';

describe('mapAuthError validation branches', () => {
  it('shows the Vietnamese password message for a password field error', () => {
    const error = new ApiError({
      message: 'Dữ liệu đầu vào vi phạm quy tắc kiểm tra.',
      status: 422,
      code: 'VALIDATION_ERROR',
      fieldErrors: [{ field: 'password', message: 'password must be longer than or equal to 10 characters' }],
    });
    expect(mapAuthError(error)).toBe('Mật khẩu tối thiểu 10 ký tự.');
  });

  it('joins other field reasons for validation errors', () => {
    const error = new ApiError({
      message: 'Dữ liệu đầu vào vi phạm quy tắc kiểm tra.',
      status: 422,
      code: 'VALIDATION_ERROR',
      fieldErrors: [
        { field: 'email', message: 'email must be an email' },
        { field: 'username', message: 'username is required' },
      ],
    });
    expect(mapAuthError(error)).toBe('email must be an email; username is required');
  });

  it('surfaces the server detail for BAD_REQUEST without field errors', () => {
    const error = new ApiError({
      message: 'password must be longer than or equal to 10 characters',
      status: 400,
      code: 'BAD_REQUEST',
    });
    expect(mapAuthError(error)).toBe('password must be longer than or equal to 10 characters');
  });

  it('falls back to the generic validation message when no detail is available', () => {
    const error = new ApiError({ message: 'Request failed with status 422', status: 422, code: 'VALIDATION_ERROR' });
    expect(mapAuthError(error)).toBe('Thông tin nhập chưa hợp lệ. Vui lòng kiểm tra lại.');
  });

  it('normalizes backend {field, reason} errors to {field, message} when parsing', async () => {
    const response = new Response(
      JSON.stringify({
        type: 'https://medibook.invalid/problems/validation_error',
        title: 'Unprocessable Entity',
        status: 422,
        detail: 'Dữ liệu đầu vào vi phạm quy tắc kiểm tra.',
        code: 'VALIDATION_ERROR',
        traceId: 'trace-1',
        errors: [{ field: 'password', reason: 'password must be longer than or equal to 10 characters' }],
      }),
      { status: 422, headers: { 'Content-Type': 'application/problem+json' } },
    );
    const parsed = await parseApiError(response);
    expect(parsed.fieldErrors).toEqual([
      { field: 'password', message: 'password must be longer than or equal to 10 characters' },
    ]);
    expect(mapAuthError(parsed)).toBe('Mật khẩu tối thiểu 10 ký tự.');
  });

  it('keeps the generic fallback for unknown codes', () => {
    const error = new ApiError({ message: 'whatever', status: 418, code: 'SOMETHING_ELSE' });
    expect(mapAuthError(error)).toBe('Đã xảy ra lỗi. Vui lòng thử lại.');
  });
});
