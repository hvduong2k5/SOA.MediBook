# 0004: Lựa chọn API Gateway — self-code Express 5 thay vì Kong OSS

- **Trạng thái:** Accepted
- **Issue liên quan:** [#74 — Chọn Kong OSS vs self-code, scaffold, docker compose](https://github.com/hvduong2k5/SOA.MediBook/issues/74), epic [#73](https://github.com/hvduong2k5/SOA.MediBook/issues/73)
- **Service:** `api-gateway`

## 1. Bối cảnh

API Gateway là entry point duy nhất của hệ thống: routing tới 6 service (lưu ý `/api/v1/admin/*` bị chia cho Identity, Scheduling và Reminder nên phải route theo prefix cụ thể, không route theo `/admin` chung), xác thực Bearer JWT RS256 qua JWKS + introspection phiên với Identity, rate limit theo user/IP và route nhạy cảm, CORS, chuẩn hoá lỗi biên `application/problem+json`, correlation ID, và proxy SSE `/api/v1/realtime/stream` không buffer.

## 2. Các phương án đã cân nhắc

1. **Self-code (Express 5 + `http-proxy` + `jose`)** — gateway hiện tại trong `service/api-gateway/`.
2. **Kong Gateway OSS** — declarative routes/plugins, vận hành thêm một hạ tầng riêng.

Tiêu chí so sánh chính: JWKS rotation + introspection theo phiên, tách 3 nhánh `/admin`, proxy SSE không buffer/timeout dài, format Problem Details RFC 9457 có `code` + `traceId`, và effort cho giai đoạn demo.

## 3. Quyết định

Chọn **Phương án 1 — self-code Express 5 + `http-proxy` + `jose`**, với các lựa chọn kèm theo:

- Gateway verify chữ ký RS256 + `iss`/`aud`/`exp` bằng JWKS của Identity (cache theo `kid`, refresh khi gặp `kid` lạ) và introspect trạng thái phiên; introspection không khả dụng thì fail-closed 503.
- Gateway **forward nguyên Bearer token** xuống service để service tự verify và tự quyết định 403 theo permission + data scope; gateway không inject claim header nội bộ và không quyết định thay quyền. Mọi header client tự gửi thuộc nhóm `x-user-*`, `x-data-scopes`, `x-identity-service-token`, `x-internal-*` đều bị strip tại biên.
- Route table khai báo tường minh trong `route-target.ts` (có test chống nhầm 3 nhánh `/admin`), timeout upstream 10s (SSE không timeout), lỗi biên luôn là Problem Details.
- Chạy local bằng Dockerfile riêng cho gateway và `compose.app.yaml` nối gateway với 6 service (xem PR #218); broker dùng `compose.broker.yaml` chung.

## 4. Hệ quả và đánh đổi đã biết

- Kiểm soát hoàn toàn hành vi JWKS rotation, introspection, SSE streaming và định dạng Problem Details mà không cần plugin tuỳ biến; effort demo thấp.
- Chưa retry tự động khi upstream lỗi (#75): `http-proxy` đã pipe `IncomingMessage` single-use nên gọi lại `proxy.web` không an toàn; retry an toàn cần buffering request hoặc custom agent. Gateway trả 503 Problem Details thay vì retry mù — theo dõi lại khi có nhu cầu thực tế.
- Rate limit hiện in-memory theo từng instance (không chia sẻ giữa các bản sao gateway) và giới hạn kết nối SSE trả 503 `SSE_CONNECTION_LIMIT_EXCEEDED` thay vì 429 (#78).
- Chưa có metrics endpoint; observability hiện dựa trên log JSON có correlation ID (#79).

## 5. Khi nào đánh giá lại

Đánh giá lại việc chuyển Kong (hoặc gateway managed) khi xuất hiện nhu cầu nằm ngoài mô hình hiện tại, ví dụ: cần bộ plugin xác thực/ủy quyền phức tạp sẵn có, nhiều instance gateway cần rate-limit tập trung, mTLS giữa các service, hoặc đội vận hành đã chuẩn hoá trên Kong. Khi chuyển, giữ nguyên route table và ngữ nghĩa lỗi biên trong tài liệu này làm đặc tả nghiệm thu.

## Tham chiếu

- Epic gateway: #73; routing #75; AuthN #76; policy #77; SSE #78; integration/observability #79; rate limit nhạy cảm #209.
- Triển khai: PR #218 (hardening + Docker + wiring), cấu hình trong `service/api-gateway/.env.example` và `service/api-gateway/readme.md`.
