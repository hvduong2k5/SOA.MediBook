---
name: medibook-provider-api
description: Dùng khi thiết kế, triển khai hoặc review API và dữ liệu Provider Service của SOA.MediBook, nhất là danh mục bệnh viện, bác sĩ, chuyên khoa, phòng, phân công, phân trang, permission và idempotency.
---

# API Provider của MediBook

Đọc [agent.md](../../../agent.md) và [Provider README](../../../service/provider-service/readme.md). Tìm operation bằng `operationId` trong [OpenAPI](../../../api-contract/api-contract.yaml), đối chiếu [API Matrix](../../../api-contract/matrix-api.md) và mức MUST/SHOULD/OUT trong [demo-scope](../../../demo-scope.md). Xem [kế hoạch Provider](../../../service/provider-service/implementation.md) để biết các quyết định còn mở. Nếu cần sửa hành vi API, đồng bộ contract, ma trận và README service trước khi triển khai.

- Prefix là `/api/v1/provider`, tag `Hospital resources`. Dùng shape của operation: danh sách phân trang dùng `page` bắt đầu từ 0, `size`, `data` là mảng và `meta`. Availability nội bộ trả mảng trực tiếp. Lỗi v1 theo `ErrorEnvelope` trong OpenAPI.
- Đọc danh mục qua DTO công khai đã duyệt. Kiểm tra projection của bác sĩ và lịch trước khi dùng schema sinh từ bảng làm response. F011 cần danh mục chuyên khoa hoạt động.
- Kiểm tra JWT đúng loại, permission và data scope tại Provider. Áp scope ngay khi lọc dữ liệu; không suy ra quyền từ role hoặc tin scope do client gửi. `userId` tham chiếu Identity qua contract.
- Với `x-idempotency-required: true`, đọc `Idempotency-Key` từ header và giữ kết quả theo principal + operation + key, phân biệt bằng payload. Cùng payload phát lại kết quả; khác payload trả `409 IDEMPOTENCY_KEY_REUSED`. Bảo đảm replay nhất quán cả khi request đồng thời.
- Dùng [bootstrap](../../../service/provider-service/provider_resource.sql) để đối chiếu tên cột và ràng buộc thực. Chạy seed và kiểm thử theo README khi chạm schema, danh mục hoặc phân công. Review các nhánh success, empty, validation, auth, scope và conflict có liên quan trong ma trận.

Khi sửa lịch làm việc, nghỉ phép hoặc sự kiện cho Scheduling, dùng thêm [medibook-provider-scheduling](../medibook-provider-scheduling/SKILL.md).
