import { ApiError } from '@/api/errors';

const CODE_MESSAGES: Record<string, string> = {
  INVALID_CREDENTIALS: 'Email hoặc mật khẩu không đúng.',
  UNAUTHORIZED: 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn.',
  SESSION_EXPIRED: 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.',
  ACCOUNT_LOCKED: 'Tài khoản tạm thời bị khóa. Vui lòng thử lại sau.',
  EMAIL_ALREADY_EXISTS: 'Email này đã được đăng ký.',
  USERNAME_ALREADY_EXISTS: 'Tên đăng nhập đã tồn tại.',
  CONFLICT: 'Dữ liệu bị trùng hoặc xung đột trạng thái.',
  VALIDATION_ERROR: 'Thông tin nhập chưa hợp lệ. Vui lòng kiểm tra lại.',
  INVALID_CURRENT_PASSWORD: 'Mật khẩu hiện tại không đúng.',
  REQUEST_TIMEOUT: 'Kết nối quá thời gian. Vui lòng thử lại.',
  NETWORK_ERROR: 'Không thể kết nối máy chủ. Kiểm tra mạng và thử lại.',
};

/**
 * Maps ApiError strictly by `code` (never by comparing display messages).
 */
export function mapAuthError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 429 || error.code === 'RATE_LIMITED') {
      return error.retryAfterSeconds
        ? `Bạn thao tác quá nhanh. Vui lòng thử lại sau ${error.retryAfterSeconds} giây.`
        : 'Bạn thao tác quá nhanh. Vui lòng thử lại sau ít phút.';
    }
    if (error.status === 401 && !CODE_MESSAGES[error.code]) {
      return CODE_MESSAGES.INVALID_CREDENTIALS ?? 'Xác thực thất bại.';
    }
    return CODE_MESSAGES[error.code] ?? 'Đã xảy ra lỗi. Vui lòng thử lại.';
  }

  return 'Đã xảy ra lỗi không mong muốn. Vui lòng thử lại.';
}
