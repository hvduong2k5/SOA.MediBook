import { ApiError } from '@/api/errors';

/** Refuse an unguarded write when an old response did not contain its version. */
export function updatedAtHeaders(updatedAt: string | undefined): Record<string, string> {
  if (!updatedAt || !Number.isFinite(Date.parse(updatedAt))) {
    throw new ApiError({ status: 409, code: 'RESOURCE_VERSION_REQUIRED',
      message: 'Chưa có phiên bản bản ghi. Vui lòng tải lại dữ liệu trước khi sửa.' });
  }
  return { 'X-Expected-Updated-At': updatedAt };
}

export function scheduleVersionHeaders(version: number | undefined): Record<string, string> {
  if (!Number.isSafeInteger(version) || version! < 1) {
    throw new ApiError({ status: 409, code: 'RESOURCE_VERSION_REQUIRED',
      message: 'Chưa có phiên bản lịch. Vui lòng tải lại dữ liệu trước khi sửa.' });
  }
  return { 'X-Expected-Schedule-Version': String(version) };
}
