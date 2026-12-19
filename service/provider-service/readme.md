# Provider Service

Provider dùng NestJS 12, TypeScript ESM và PostgreSQL 17. Source triển khai 87 operation: 76 operation dưới `/api/v1/provider` và 11 mutation có điều kiện dưới `/api/v2/provider`. Request được xác thực và kiểm tra theo OpenAPI tại runtime. [OpenAPI](../../api-contract/api-contract.yaml) · [Quy tắc](AGENTS.md) · [Trạng thái và quyết định triển khai](implementation.md)

## Khởi chạy

Dùng Node.js từ 22.12, npm và Docker Desktop. Chạy từ thư mục `service/provider-service`.

```powershell
$env:PROVIDER_DB_PASSWORD = [System.Net.NetworkCredential]::new(
    '', (Read-Host 'Mật khẩu PostgreSQL local' -AsSecureString)
).Password
docker compose up -d --wait
npm ci
npm run build
npm run db:migrate
docker compose exec -T db psql -X -v ON_ERROR_STOP=1 -U provider -d provider_db -f /opt/provider/seeds/demo.sql
npm start
```

Migration tự nhận diện DB trống để chạy bootstrap. Với volume đã có schema, migration thêm bảng `credentials`, giữ dữ liệu và nâng TTL idempotency lên 48 giờ. Lần nâng cấp gia hạn 24 giờ cho các bản ghi còn hiệu lực. Seed tạo danh mục mẫu và lịch `PUBLISHED` cho 14 ngày tiếp theo theo `Asia/Ho_Chi_Minh`. Chạy lại để bổ sung các ngày còn thiếu trong cửa sổ demo.

Chứng chỉ có API riêng tư và lịch sử xác minh theo [ADR chứng chỉ](../../docs/adr/0002-provider-professional-credentials.md). Seed không tạo chứng chỉ hoặc xác minh giả cho bác sĩ demo. Hai ngày nghỉ năm 2025 là dữ liệu lịch sử; test riêng đặt ngày nghỉ trong cửa sổ 14 ngày để kiểm tra seed loại lịch tương ứng. Khi có ngày nghỉ hoặc nghỉ phép thực tế, số lịch có thể ít hơn 56.

## Chứng chỉ hành nghề

`/api/v1/provider/credentials` hỗ trợ list/create, `/{credentialId}` hỗ trợ detail/PATCH, `/{credentialId}/verify` duyệt/từ chối và `/verifications` đọc lịch sử. Admin dùng doctor.manage/GLOBAL; bác sĩ dùng doctor.profile.read.self/SELF để đọc và doctor.profile.update.self/SELF để nộp/sửa của mình. BRANCH/ASSIGNED không được xem chứng chỉ. Chỉ admin GLOBAL được quyết định, cấm tự duyệt. Metadata thay đổi đưa trạng thái về PENDING và gỡ tài liệu hiện hành, giữ lịch sử bất biến; cần nộp tài liệu mới trước khi duyệt VERIFIED. expectedVersion chặn stale write. VERIFIED cần tài liệu đã hoàn tất, đã được cấp và chưa hết hạn; reason bắt buộc khi sửa/duyệt.

POST `/{credentialId}/document-uploads` nhận metadata file, SHA-256 dạng hex và expectedVersion, trả URL PUT 5 phút cùng requiredHeaders. POST `/documents/{documentId}/complete` kiểm tra file/version và gắn tài liệu vào credential; GET `/documents/{documentId}/download` trả URL 60 giây sau kiểm tra quyền và audit. PDF/JPEG/PNG tối đa 10 MiB, bucket private/versioning bắt buộc; download khóa theo version đã hoàn tất. Các URL phải được giữ kín như bearer capability. Replay upload key trả URL gốc; nếu URL hết hạn dùng key mới. Create/verify/upload/complete yêu cầu Idempotency-Key.

Cấu hình `PROVIDER_STORAGE_ENDPOINT` (S3-compatible; HTTPS trừ localhost), `PROVIDER_STORAGE_REGION` (mặc định us-east-1), `PROVIDER_STORAGE_BUCKET`, `PROVIDER_STORAGE_ACCESS_KEY`, `PROVIDER_STORAGE_SECRET_KEY`. Bucket cần bật versioning và chặn public access; runtime cần GetBucketVersioning, PutObject, Head/GetObject/GetObjectVersion trong prefix credentials. Browser upload cần CORS cho origin của ứng dụng và checksum/content-type headers. Không có cấu hình storage vẫn chạy API cũ; thao tác tài liệu trả 503. Local/CI dùng RustFS S3-compatible; kiểm thử qua SDK và HTTP thật, không dùng dữ liệu chứng chỉ thật.

Local: đặt access/secret riêng rồi chạy `docker compose -f compose.yaml -f compose.credentials.yaml up -d`; đặt endpoint `http://127.0.0.1:59066`, bucket riêng và chạy `npm run storage:init` để tạo bucket/bật versioning. Script dùng quyền provisioning, không chạy tự động khi start service. Production dùng bucket private do hạ tầng cấp và credential runtime giới hạn quyền; không dùng các credential test trong triển khai thật.

Kết quả VERIFIED ghi lịch sử, snapshot, audit và outbox `provider.doctor.credential.verified.v1` cùng transaction. Event chỉ có ID/version, không chứa số chứng chỉ hoặc URL. Quyết định đã chốt với người dùng: giữ tương thích v1, chưa bắt chứng chỉ VERIFIED để publish lịch/đặt lịch hiện hữu. Consumer/quy tắc cấp quyền phải triển khai riêng theo ADR; không coi event là một quyền IAM.

Migration `003_effective_periods.sql` kiểm tra dữ liệu cũ trước khi thêm ràng buộc phân công và giá. Nếu có xung đột, migration rollback và báo ID của cặp bản ghi đầu tiên trong trường `DETAIL` của PostgreSQL. Đối soát các khoảng hiệu lực với dữ liệu nghiệp vụ rồi chạy lại migration. Migration khóa ghi và đọc hai bảng trong lúc đối soát và tạo ràng buộc, nên lên lịch chạy phù hợp với thời gian bảo trì của DB.

Phân công chồng lấn khi cùng bác sĩ, chi nhánh và phòng. Các phân công không chỉ định phòng được so với nhau. Giá chồng lấn khi cùng dịch vụ, kể cả khi khác đơn vị tiền tệ. Cả hai loại khoảng đều tính cả ngày kết thúc; bỏ trống ngày kết thúc nghĩa là hiệu lực vô thời hạn. Tạo hoặc cập nhật gây chồng lấn trả `409`. Chỉ xóa được giá có ngày bắt đầu sau ngày hiện tại theo `Asia/Ho_Chi_Minh`.

```powershell
Invoke-RestMethod http://127.0.0.1:8083/health
Invoke-RestMethod http://127.0.0.1:8083/health/ready
Invoke-RestMethod http://127.0.0.1:8083/api/v1/provider/specialties
```

`/health` kiểm tra tiến trình HTTP. `/health/ready` kiểm tra schema cần cho API, trả `503` khi DB hoặc migration chưa sẵn sàng. Runtime đọc contract từ `api-contract/` trong repo. Khi đóng gói triển khai, mang theo contract và các SQL migration cùng ứng dụng.

## Cấu hình

| Biến môi trường | Ý nghĩa |
| --- | --- |
| `PROVIDER_HOST`, `PROVIDER_PORT` | Mặc định `127.0.0.1:8083`. |
| `PROVIDER_DB_URL` | URL PostgreSQL do hạ tầng cấp. |
| `PROVIDER_DB_PASSWORD`, `PROVIDER_DB_PORT` | Kết nối local nếu bỏ trống URL, mặc định cổng `55433`, user `provider`, DB `provider_db`. |
| `PROVIDER_JWT_ISSUER` | Mặc định `https://identity.medibook.local`. |
| `PROVIDER_JWKS_URL` | Endpoint JWKS do IAM cấp, dùng xác minh RS256. |
| `PROVIDER_JWKS_JSON` | Public JWKS cho môi trường local/test khi bỏ trống URL. |
| `PROVIDER_IDENTITY_URL`, `PROVIDER_IDENTITY_SERVICE_TOKEN` | Adapter kiểm tra tài khoản trước khi liên kết `doctors.user_id`. |
| `PROVIDER_INTERNAL_API_TOKEN` | Bearer token nội bộ cho `GET /api/v1/internal/doctors/{doctorId}/account` (Reminder fallback khi projection chưa có liên kết); không log, không đưa qua Gateway công khai. |
| `PROVIDER_RABBITMQ_URL` | AMQP URL cho worker outbox. |
| `PROVIDER_CONTRACT_PATH` | Override đường dẫn OpenAPI khi đóng gói khác cấu trúc repo. |

JWT chứa `sub`, `iss`, `aud`, `iat`, `exp`, `jti`, `tokenUse` và `grants`, header có `kid`. User token có `tokenUse=access`, audience `medibook-api`. Service token có `tokenUse=service`, audience `provider-service`.

Mỗi grant gắn permission với scope, ví dụ `{ "permission": "doctor.schedule.manage.self", "scope": "SELF" }` hoặc `{ "permission": "doctor.assignment.manage", "scope": "BRANCH", "branchIds": ["UUID-v4"] }`. `ASSIGNED` dùng `doctorIds`. Quyền toàn hệ thống cần `GLOBAL` trên permission tương ứng.

Khi thay đổi trạng thái bệnh viện, cơ sở, chuyên khoa, phòng hoặc hủy lịch làm việc, gửi `reason`. Mutation thành công ghi actor, lý do, dữ liệu trước và sau vào audit. Bệnh viện và cơ sở còn phòng `ACTIVE` hoặc lịch tương lai đã công bố không thể chuyển sang `INACTIVE`.

Để tránh ghi đè bản cập nhật mới, gửi `X-Expected-Updated-At` bằng `updatedAt` đọc từ API khi PATCH cập nhật hoặc đổi trạng thái bệnh viện, cơ sở, chuyên khoa, phòng. Các PATCH Provider khác không hỗ trợ header này. Khi cập nhật, publish, hủy lịch, dùng `X-Expected-Schedule-Version` bằng `scheduleVersion` đã đọc. Giá trị cũ trả `409 STALE_RESOURCE_VERSION`, header sai định dạng trả `400`. Thiếu header giữ hành vi cập nhật trực tiếp. Trong cập nhật danh mục, `updatedAt` tăng ít nhất 1 millisecond để hai lần ghi liên tiếp vẫn có phiên bản khác nhau trên DTO JavaScript.

Web quản trị gửi phiên bản cho bốn danh mục trên và mọi thao tác sửa/publish/cancel lịch ở trang bác sĩ/admin. Form giữ phiên bản lúc mở; refetch nền không thay phiên bản của nội dung đang sửa. Nếu thiếu phiên bản, Web chặn gửi; nếu stale, giữ dữ liệu nhập, báo cần kiểm tra lại và cho tải/chọn lại bản ghi. Không tự retry mutation với phiên bản mới. Đổi trạng thái danh mục yêu cầu nhập reason. Quy định bắt buộc ở client này không đổi tính tùy chọn của header trên API v1 cho client cũ.

## Chuyển đổi client cho `reason`

Yêu cầu lý do đến từ #19 (trạng thái danh mục) và #22 (hủy lịch), được triển khai qua PR #144. Đây là thay đổi không tương thích với request cũ thiếu `reason`, không phải phần mở rộng tùy chọn của `/v1`.

- `changeHospitalStatus`, `changeBranchStatus`, `changeSpecialtyStatus`, `changeRoomStatus` và PATCH cùng tài nguyên có `status`: gửi `reason` có ít nhất một ký tự không phải khoảng trắng.
- `cancelDoctorSchedule` và `updateDoctorSchedule` với `status=CANCELLED`: gửi `reason` dài ít nhất 3 ký tự và không chỉ chứa khoảng trắng. PATCH chỉ sửa field khác không cần lý do.
- Cả hai nhóm thiếu/sai lý do trả `422 VALIDATION_FAILED`. Header kiểm tra phiên bản vẫn tùy chọn; chỉ client gửi header mới cần xử lý `409 STALE_RESOURCE_VERSION` bằng cách đọc lại dữ liệu và yêu cầu người dùng kiểm tra thay đổi.

Với demo nội bộ nâng cấp từ build cũ, dừng nhận mutation, cập nhật đồng bộ backend và các client quản trị/bác sĩ, chạy thử đổi trạng thái và hủy lịch có lý do rồi mới mở lại traffic. Client mới không được gửi thêm `reason` vào PATCH của backend cũ vì schema cũ có thể từ chối field này. Khi rollback, khôi phục cả backend và client cùng phiên bản; migration DB và TTL vẫn giữ nguyên.

Nếu `/v1` đã phát hành cho client không thể nâng cấp đồng bộ, không triển khai thay đổi bắt buộc này đè lên bản đang phục vụ. Giữ nguyên contract `/v1` đã phát hành và đưa yêu cầu bắt buộc vào `/v2` trước khi chuyển traffic. Các mutation v2 có điều kiện đã được bổ sung; việc này không tự khôi phục semantics v1 legacy thiếu reason và không thay thế bước nghiệm thu/chuyển đổi môi trường đang chạy.

## Kết nối Identity

Adapter IAM gọi `GET /api/v1/identity/internal/users/{userId}` với service Bearer token, timeout 2 giây mỗi lần gọi và tối đa hai lần thử, nhận `{ data: { userId, status } }`. User phải tồn tại và `ACTIVE`. Đây là interface cần đội IAM cung cấp khi tích hợp.

Danh mục công khai trả tài nguyên `ACTIVE` với phân trang `page` từ 0 và `size`. Các route giá công khai lọc theo ngày hiệu lực được yêu cầu hoặc ngày hiện tại tại `Asia/Ho_Chi_Minh`. Quản trị viên có thể xem các trạng thái và kỳ giá theo scope được cấp.

Hospital, specialty và medical service là nguồn lực toàn hệ thống. Chỉ grant `catalog.manage/GLOBAL` mở private view và cho phép mutation các nguồn lực này. Token BRANCH vẫn đọc public view `ACTIVE` như Guest; không được đọc bản ghi INACTIVE hoặc `branchIds` quản trị. Với branch, room, doctor và tài nguyên có liên kết chi nhánh/bác sĩ, tiếp tục áp dụng scope tương ứng; việc sửa public view không mở rộng quyền mutation.

Catalog hỗ trợ tìm tên hoặc mã cơ sở và dịch vụ. Cơ sở có bộ lọc tỉnh/thành và quận/huyện. Dịch vụ có thể khai báo `branchIds` khi tạo hoặc cập nhật. Dịch vụ toàn hệ thống dùng mảng rỗng. Giá có `branchId` tùy chọn khi tạo, với hiệu lực độc lập theo từng chi nhánh. Khi người dùng chọn chi nhánh, API ưu tiên giá riêng hiệu lực và dùng giá mặc định nếu chưa có giá riêng.

Tạo và cập nhật phân công yêu cầu nguồn lực đang hoạt động. Duyệt nghỉ trả `affectedScheduleIds` để bên gọi biết các lịch gốc bị hủy. Provider chuyển lịch ảnh hưởng và lịch thay thế sang Scheduling qua outbox.

## Worker và RabbitMQ

```powershell
$env:PROVIDER_BROKER_PASSWORD = [System.Net.NetworkCredential]::new(
    '', (Read-Host 'Mật khẩu RabbitMQ local' -AsSecureString)
).Password
docker compose -f compose.yaml -f compose.events.yaml up -d --wait
# Đặt PROVIDER_RABBITMQ_URL theo credentials môi trường.
npm run start:worker
```

Broker local nghe cổng `56739`, user `provider`. Worker phát persistent message lên topic exchange `clinic.events`, routing key `provider.doctor.schedule.changed.v1`. Scheduling cần bind durable queue `q.scheduling.doctor-schedule-changed` trước khi nghiệm thu. Worker cũng phát `provider.doctor.account-linked.v1` (payload `doctorId`, `userId` có thể null khi gỡ liên kết) trong cùng transaction ghi `doctors.user_id` để Reminder duy trì projection tài khoản bác sĩ.

Trước mỗi lần phát `provider.doctor.credential.verified.v1`, worker khai báo durable queue `q.provider.credential-verified` và bind riêng routing key này trên `clinic.events`. Tài khoản worker cần quyền khai báo và bind queue. V1 chưa có consumer nên cần theo dõi số lượng message và dung lượng queue. Khi triển khai consumer sau này, cần xử lý cả backlog trong queue này. Binding mới không tự phát lại event đã vào DLQ hoặc tự cấp quyền nhận lịch.

Seed Provider ghi event `PUBLISHED` cho lịch mẫu trong cùng transaction. Khởi động consumer Scheduling và worker Provider để sinh slot từ các lịch đó.

Worker dùng lease 30 giây, publisher confirm 5 giây và xử lý return khi message thiếu route. Sau lần gửi đầu, worker thử lại sau 5 giây, 30 giây và 5 phút, giữ nguyên event ID. Nếu hết lượt, worker gửi event vào durable queue `dlq.provider.outbox`. Worker giữ bản ghi chờ chuyển DLQ nếu broker vẫn lỗi và ghi `dead_lettered_at` khi broker xác nhận. Log lỗi từng event có event ID, correlation ID và routing key. Bản ghi chưa xử lý quá 5 phút tạo log `OUTBOX_DELAYED`.

## Kiểm thử

```powershell
npm run check:contract
# Đặt PROVIDER_TEST_DB_URL là URL PostgreSQL có quyền tạo DB test riêng.
# Đặt PROVIDER_TEST_RABBITMQ_URL tới broker hoặc vhost riêng cho test vì suite đọc cả queue chứng chỉ và DLQ.
npm test
```

Để chạy thêm kiểm thử Provider → RabbitMQ → Scheduling, cài dependency và chạy `npm run build` trong `service/scheduling-service`. Sau đó đặt `PROVIDER_TEST_SCHEDULING=1` cùng hai URL kiểm thử rồi chạy lại `npm test` trong Provider. Suite tạo một database Scheduling riêng và dùng queue kiểm thử riêng cho consumer.

Suite tự tạo DB tên `provider_test_*` rồi xóa đúng DB đó sau khi chạy. Chạy bootstrap, seed hai lần, migration hai lần, HTTP qua NestJS và validate response với OpenAPI. Test có JWKS và IAM fixture riêng.

Suite kiểm tra success cho 67 operation hiện hữu và 9 operation chứng chỉ trong `credentials.test.mjs`, xác thực trên mọi route protected, phạm vi SELF/BRANCH, DTO public, query lỗi, replay đồng thời, rollback, lịch chồng giờ, tách nghỉ một phần, availability và audit. Khi có RabbitMQ URL, kiểm tra confirm, thiếu route, connection lỗi, lease hết hạn và duplicate sau confirm. Test broker hiển thị skip nếu thiếu URL.

Đặt `PROVIDER_TEST_STORAGE_URL` tới RustFS/S3-compatible test instance để chạy cả upload/download, checksum, version pinning, expiry và rollback chứng chỉ; user test mặc định `provider-test-storage`, secret test `local-test-storage-password` chỉ dành cho instance local/CI. Có thể override bằng `PROVIDER_TEST_STORAGE_ACCESS_KEY`/`PROVIDER_TEST_STORAGE_SECRET_KEY`. Suite tạo bucket riêng, bật versioning và xóa đúng bucket/test DB đó. Thiếu URL chỉ bỏ qua test storage; CI luôn đặt cả ba dependency URL.

Kiểm thử PostgreSQL seed riêng:

```powershell
docker compose exec -T db psql -X -v ON_ERROR_STOP=1 -U provider -d provider_db -f /opt/provider/tests/database-smoke.sql
```

## Ranh giới triển khai

Provider lưu nguồn lực và lịch làm việc. Scheduling lưu slot, reservation, sức chứa, lịch hẹn và hàng đợi. IAM lưu tài khoản và cấp JWT. Mỗi service có thể chọn stack riêng theo [ADR](../../docs/adr/0001-provider-service-runtime.md).

`getProviderAvailability` trả working windows của lịch `PUBLISHED` sau khi lọc nguồn lực, ngày nghỉ và nghỉ phép. Provider không có bảng `availability` và không đọc slot đã đặt. Scheduling quyết định thời lượng/capacity, tạo slot và trừ phần đã giữ/đặt. Timeout, cache, fallback và nghiệm thu liên service tiếp tục thuộc #24.

Provider đã có contract test cho IAM và kiểm thử publish với RabbitMQ thật. Nghiệm thu toàn hệ thống cần runtime Gateway/IAM/Scheduling của nhóm, đặc biệt consumer dedupe/reconciliation và xử lý lịch hẹn bị ảnh hưởng theo [Event Matrix](../../api-contract/event-matrix.md).

## Mutation v2 có điều kiện

Theo [ADR 0003](../../docs/adr/0003-provider-conditional-writes.md), đọc dữ liệu và phiên bản qua GET v1, gửi PATCH/status danh mục và PATCH/publish/cancel lịch qua v2 với header phiên bản bắt buộc. Thiếu/sai header trả 400, stale trả 409 trước khi ghi DB/audit/outbox. Web dùng v2, không fallback v1. V1 vẫn hỗ trợ client cũ; cắt mutation v1 tại Gateway/ingress chỉ sau khi tất cả client đã chuyển. Header API v1 vẫn tùy chọn trong giai đoạn tương thích. Không thay điều kiện chứng chỉ để publish lịch.

Sau khi xác nhận mọi client đã chuyển, đặt `PROVIDER_ALLOW_LEGACY_WRITES=false` tại Provider để tắt 11 mutation v1 cũ với `409 PROVIDER_V2_REQUIRED`, kể cả khi gọi trực tiếp service. GET/create và chứng chỉ v1 vẫn hoạt động. Mặc định chưa bật công tắc để giữ tương thích; không tự chuyển môi trường đang chạy.

## Rollback migration có kiểm tra dữ liệu

Dừng API và worker, sao lưu DB và thử khôi phục bản sao trước khi chạy `npm run db:rollback -- 006` (gỡ 007), `005` (gỡ 007–006) hoặc `004` (gỡ 007–005). Runner dùng transaction, migration/write advisory lock, table lock và kiểm tra checksum; lỗi bất kỳ hoàn tác cả các bước đã gỡ trong lần chạy. Sau đó triển khai đúng phiên bản ứng dụng trước khi mở traffic. Không chạy app head mới trên schema cũ.

Rollback từ chối nếu có tài liệu/lịch sử/revision chứng chỉ mới, phạm vi dịch vụ/giá theo chi nhánh hoặc metadata retry/DLQ. Không có chế độ force xóa các dữ liệu đó; cần khôi phục backup đã kiểm chứng và xử lý event bên broker theo kế hoạch vận hành. Migration 004 gia hạn TTL một lần nên không có down-script tự trừ TTL: schema cũ vẫn dùng được TTL 48 giờ, rollback ứng dụng không tự đổi hạn bản ghi đang chạy. Nếu phải quay DB trước 004, dùng snapshot trước triển khai. Các file rollback nằm riêng ngoài migrations, không tự chạy khi khởi động.
