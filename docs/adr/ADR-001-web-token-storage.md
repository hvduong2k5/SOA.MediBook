# ADR-001: Lưu trữ Token trên Web Frontend

- **Trạng thái:** Đã chấp nhận (2026-11-29)
- **Liên quan:** Issue `#51`, `#53`

## Bối cảnh
OpenAPI hiện tại (`/api/v1/auth/login` và `/api/v1/auth/refresh`) trả về `TokenPair` (`accessToken`, `refreshToken`) trong JSON body, chưa thiết lập `HttpOnly Secure SameSite` cookie ở Gateway/Identity.

## Quyết định
1. **Access token** chỉ lưu **in-memory** (`tokenStore.ts`), không bao giờ ghi vào `localStorage`, `sessionStorage` hay URL/log.
2. **Refresh token** lưu **in-memory** kết hợp `sessionStorage` (`medibook.rt`) để giữ phiên qua thao tác tải lại tab (F5) mà không tồn tại lâu dài như `localStorage`, và tự xóa khi logout hoặc đóng tab.
3. Khi backend/Gateway chuyển sang `HttpOnly` cookie cho refresh token, chỉ cần bỏ đọc/ghi `sessionStorage` trong `tokenStore.ts` mà không đổi API của các feature.
