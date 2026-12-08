# Trạng thái hoàn thiện Provider Service

Triển khai trên nhánh `feat/provider-service-nestjs`, NestJS 12, TypeScript ESM, PostgreSQL qua `pg`. Phạm vi hiện tại có 67 operation, gồm 65 operation ban đầu và hai operation hồ sơ bác sĩ tự quản lý.

## Kết quả đã triển khai

| Phần | Trạng thái và bằng chứng |
| --- | --- |
| HTTP và contract | Có controller cho 67 operation, validation request từ OpenAPI và mapper ErrorEnvelope. Suite có response thành công được kiểm tra schema cho từng operation. |
| Migration | Có baseline nhận diện DB hiện có, migration có checksum và advisory lock. Suite chạy bootstrap, seed lặp, nâng cấp và chạy migration lại. |
| Auth và scope | RS256/JWKS, issuer/audience, token use, permission ALL/ANY, scope SELF/ASSIGNED/BRANCH/GLOBAL. Suite kiểm tra mọi route protected thiếu token và thiếu quyền. |
| Hồ sơ cá nhân | GET/PATCH `/doctors/me`, sửa displayName, biography và avatarUrl. Test kiểm tra field ngoài DTO và user chưa liên kết. |
| Danh mục | Bệnh viện, chi nhánh, chuyên khoa, phòng, bác sĩ, chuyên khoa bác sĩ, phân công, ca, dịch vụ, giá, ngày nghỉ và audit log có operation theo contract. |
| Lịch và nghỉ | Kiểm tra assignment, branch/room/shift, nguồn lực active, ngày nghỉ, overlap và chuyển trạng thái. Duyệt nghỉ hủy lịch gốc và tạo tối đa hai lịch thay thế trong transaction. |
| Idempotency | Replay theo principal/operation/key, hash payload chuẩn hóa, expiry 48 giờ. Migration gia hạn các bản ghi còn hiệu lực thêm 24 giờ. |
| Outbox | Ghi cùng transaction, lease và publisher confirm, mandatory return, backoff. Test dùng RabbitMQ thật, gồm retry và duplicate. |

## Quyết định áp dụng

- Danh sách dùng page từ 0, size mặc định 20 và tối đa 100. Sort dùng `field,asc|desc` theo field schema và khóa phụ ID. Query dùng allowlist cột và tham số SQL.
- Chuyên khoa và bác sĩ mặc định ACTIVE. Public bác sĩ bỏ userId/licenseNumber, public lịch bỏ createdByUserId và chỉ trả PUBLISHED. Token có quyền quản trị được đọc projection riêng trong scope.
- Ngày nghiệp vụ và giờ ca dùng Asia/Ho_Chi_Minh. Ca dùng `HH:mm:ss`. Các khoảng thời điểm dùng `[start,end)`.
- Bác sĩ có quyền self được tạo/cập nhật/publish/cancel lịch của mình. Published giữ nguyên doctor/specialty/branch. Cancelled là trạng thái cuối.
- Yêu cầu nghỉ tạo PENDING. Duyệt/từ chối dùng operation decision. Khi quyết định đã có, cùng quyết định trả kết quả hiện tại, quyết định khác trả conflict.
- Nghỉ một phần tạo lịch thay thế liên kết lịch gốc. Mỗi lịch có phiên bản riêng. Event có aggregateVersion bằng scheduleVersion và ID giữ nguyên qua retry.
- Các thao tác ghi dùng một advisory lock chung trong transaction cho v1 để bảo vệ invariant xuyên bảng và idempotency. Việc ghi được tuần tự hóa ở mức Provider DB. Khi cần tăng throughput, thay bằng cơ chế khóa theo tài nguyên sau khi có kiểm thử concurrency tương ứng.
- Thay đổi nguồn lực đang được lịch publish tương lai sử dụng bị chặn với 409 để caller xử lý lịch liên quan trước.
- Adapter IAM dùng timeout và trả 503 khi phụ thuộc không sẵn sàng. Key/JWT lấy từ cấu hình môi trường.
- Test dùng Node test runner, PostgreSQL thật, HTTP NestJS, JWKS/IAM fixture và RabbitMQ thật.

## Các phần cần runtime liên service để nghiệm thu

- [ ] Gateway route đúng prefix, truyền Bearer/correlation ID và áp policy rate limit với response 429 theo hợp đồng.
- [ ] IAM phát token theo grants, cung cấp JWKS và interface nội bộ kiểm tra tài khoản được mô tả trong README.
- [ ] Scheduling dùng service JWT lấy availability và sinh slot từ scheduleId với policy capacity của Scheduling.
- [ ] Scheduling consume event, dedupe eventId, áp phiên bản và reconciliation khi thiếu event.
- [ ] Khi lịch hủy/thu hẹp, Scheduling đóng OPEN tương lai, giải phóng HELD, đưa lịch CONFIRMED vào danh sách lễ tân theo branch.
- [ ] Frontend chứng minh F006 cùng luồng chuyên khoa → bác sĩ → lịch → slot qua Gateway.

Những mục này cần được xác minh với runtime liên service của các đội; test Provider không thay thế nghiệm thu #24. [Lệnh chạy và cấu hình](readme.md) · [OpenAPI](../../api-contract/api-contract.yaml) · [AsyncAPI](../../api-contract/event-api.yaml)

## Bằng chứng kiểm tra của lần triển khai này

- Build TypeScript thành công.
- `npm test` chạy 8 nhóm kiểm thử, 8 pass, 0 fail và 0 skip khi có cả PostgreSQL và RabbitMQ.
- Mỗi operation trong 67 operation có ít nhất một HTTP success được validate bằng schema response của OpenAPI.
- `npm run check:contract` kiểm tra đủ operation, controller và các tham chiếu OpenAPI.
- OpenAPI validator và AsyncAPI parser chạy qua, AsyncAPI có 0 lỗi.
- `npm audit --omit=dev` trả 0 lỗ hổng tại thời điểm kiểm tra.

Adapter IAM có timeout 2 giây cho mỗi lần gọi, tối đa 2 lần thử. Sau 3 lần lookup liên tiếp thất bại vì dependency, circuit mở 30 giây rồi cho phép thử lại. Lookup truyền correlation ID. Kiểm thử xác minh failure rollback và cùng idempotency key tạo được hồ sơ khi IAM fixture phục hồi.

## Kiểm tra khi xử lý conflict PR #146 (08/12/2026)

- Gộp dev, giữ kiểm tra migration khoảng hiệu lực cùng credentials và TTL 48 giờ.
- npm run check:contract và npm test thành công: 29 test, không bỏ qua, PostgreSQL 17 và RabbitMQ thật.


## Kiểm tra khi xử lý conflict PR #144 (08/12/2026)

- Gộp nhánh base PR #146 đã cập nhật dev, giữ cả test mutation contract và khoảng hiệu lực.
- npm run check:contract và npm test thành công: 30 test, không bỏ qua, PostgreSQL 17 và RabbitMQ thật.

## Kiểm thử constraint đồng thời (08/12/2026)

Test khoảng hiệu lực giữ bản ghi đầu tiên trong transaction chưa commit trước khi gửi INSERT cạnh tranh. Sau COMMIT, INSERT thứ hai phải trả `23P01`; chỉ bản ghi đầu tiên được ghi thành công. Cách sắp thứ tự này kiểm tra exclusion constraint mà không phụ thuộc việc hai INSERT cùng xây index gây deadlock `40P01` theo timing của runner.

Xác minh local với PostgreSQL 17 và RabbitMQ: build + toàn bộ 25/25 test pass; test constraint đồng thời chạy riêng 3 lần đều pass.

## Xử lý review PR #146 (08/12/2026)

- Gộp dev, giữ test constraint đồng thời và cả hai phần bằng chứng kiểm tra trước đó.
- OpenAPI, Matrix và README ghi rõ header updatedAt chỉ áp dụng PATCH cập nhật/đổi trạng thái hospital, branch, specialty, room. Availability trả working windows; Scheduling sở hữu slot và capacity.
- Credential chỉ là schema/bảng nội bộ theo #17/#18, chưa mở API quản lý hoặc xác minh. Không thêm operation hoặc seed chứng chỉ.
- Giữ reason theo #19/#22. [Kế hoạch chuyển đổi client](readme.md#chuyển-đổi-client-cho-reason) ghi rõ cách nâng cấp/rollback đồng bộ cho demo; môi trường có client v1 không nâng cấp đồng bộ phải giữ v1 và version hóa trước khi chuyển traffic.
- Test HTTP mới kiểm tra cả bốn route hospital/branch từ chối lịch PUBLISHED tương lai dù không có phòng active, không ghi audit khi thất bại, và cho ngừng hoạt động sau khi hủy lịch.
- Test timestamp xác minh phiên bản tăng ở độ chính xác millisecond kể cả khi đồng hồ DB nhỏ hơn updatedAt; stale trả 409, header sai định dạng trả 400.
- Test DB mới đặt ngày nghỉ cơ sở ở ngày +7 và toàn hệ thống ở ngày +10 trong cửa sổ demo, chạy seed hai lần: 50 lịch, không có lịch vào ngày nghỉ tương ứng, không trùng. Seed mặc định vẫn có 56 lịch và hai ngày nghỉ lịch sử. Smoke SQL chạy trên DB test này thành công.
- npm run check:contract: 67 operation khớp Matrix, controller và $ref. npm test gồm build TypeScript, PostgreSQL 17 và RabbitMQ 4: 33/33 pass, 0 fail, 0 skip.
