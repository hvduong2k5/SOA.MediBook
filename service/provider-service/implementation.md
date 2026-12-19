# Trạng thái hoàn thiện Provider Service

Triển khai Provider dùng NestJS 12, TypeScript ESM, PostgreSQL qua `pg`. Phạm vi hiện tại có 87 operation: 76 operation v1 và 11 mutation v2 bắt buộc phiên bản theo ADR 0003.

## Kết quả đã triển khai

| Phần | Trạng thái và bằng chứng |
| --- | --- |
| HTTP và contract | Có controller cho 87 operation, validation request từ OpenAPI và mapper ErrorEnvelope. Suite hiện hữu và suite chứng chỉ riêng kiểm tra response thành công cho từng operation. |
| Migration | Có baseline nhận diện DB hiện có, migration có checksum và advisory lock. Suite chạy bootstrap, seed lặp, nâng cấp và chạy migration lại. |
| Auth và scope | RS256/JWKS, issuer/audience, token use, permission ALL/ANY, scope SELF/ASSIGNED/BRANCH/GLOBAL. Suite kiểm tra mọi route protected thiếu token và thiếu quyền. |
| Hồ sơ cá nhân | GET/PATCH `/doctors/me`, sửa displayName, biography và avatarUrl. Test kiểm tra field ngoài DTO và user chưa liên kết. |
| Danh mục | Bệnh viện, chi nhánh, chuyên khoa, phòng, bác sĩ, chuyên khoa bác sĩ, phân công, ca, dịch vụ, giá, ngày nghỉ và audit log có operation theo contract. |
| Lịch và nghỉ | Kiểm tra assignment, branch/room/shift, nguồn lực active, ngày nghỉ, overlap và chuyển trạng thái. Duyệt nghỉ hủy lịch gốc và tạo tối đa hai lịch thay thế trong transaction. |
| Idempotency | Replay theo principal/operation/key, hash payload chuẩn hóa, expiry 48 giờ. Migration gia hạn các bản ghi còn hiệu lực thêm 24 giờ. |
| Outbox | Ghi cùng transaction, lease và publisher confirm. Retry sau 5 giây, 30 giây và 5 phút. DLQ giữ nguyên event ID và payload. |

## Quyết định áp dụng

- Danh sách dùng page từ 0, size mặc định 20 và tối đa 100. Sort dùng `field,asc|desc` theo field schema và khóa phụ ID. Query dùng allowlist cột và tham số SQL.
- Danh mục công khai chỉ trả ACTIVE. Public bác sĩ bỏ userId/licenseNumber, public lịch bỏ createdByUserId và chỉ trả PUBLISHED. Token có quyền quản trị được đọc projection riêng trong scope.
- Bộ lọc cơ sở dùng địa chỉ hành chính lưu trong Provider. Chưa có nguồn tọa độ xác thực cho bản đồ nên contract chưa có latitude/longitude. Dịch vụ có phạm vi toàn hệ thống hoặc danh sách chi nhánh, giá riêng có hiệu lực độc lập theo từng chi nhánh và ưu tiên hơn giá mặc định khi lọc chi nhánh.
- Ngày nghiệp vụ và giờ ca dùng Asia/Ho_Chi_Minh. Ca dùng `HH:mm:ss`. Các khoảng thời điểm dùng `[start,end)`.
- Bác sĩ có quyền self được tạo/cập nhật/publish/cancel lịch của mình. Published giữ nguyên doctor/specialty/branch. Cancelled là trạng thái cuối.
- Yêu cầu nghỉ tạo PENDING. Duyệt/từ chối dùng operation decision. Khi quyết định đã có, cùng quyết định trả kết quả hiện tại, quyết định khác trả conflict.
- Nghỉ một phần tạo lịch thay thế liên kết lịch gốc. Mỗi lịch có phiên bản riêng. Event có aggregateVersion bằng scheduleVersion và ID giữ nguyên qua retry.
- Các thao tác ghi dùng một advisory lock chung trong transaction cho v1 để bảo vệ invariant xuyên bảng và idempotency. Việc ghi được tuần tự hóa ở mức Provider DB. Khi cần tăng throughput, thay bằng cơ chế khóa theo tài nguyên sau khi có kiểm thử concurrency tương ứng.
- Thay đổi nguồn lực đang được lịch publish tương lai sử dụng bị chặn với 409 để caller xử lý lịch liên quan trước.
- Adapter IAM dùng timeout và trả 503 khi phụ thuộc không sẵn sàng. Key/JWT lấy từ cấu hình môi trường.
- Test dùng Node test runner, PostgreSQL thật, HTTP NestJS, JWKS/IAM fixture và RabbitMQ thật.

## Kiểm thử tích hợp

- [ ] Gateway route đúng prefix, truyền Bearer/correlation ID và áp policy rate limit với response 429 theo hợp đồng.
- [ ] IAM phát token theo grants, cung cấp JWKS và interface nội bộ kiểm tra tài khoản được mô tả trong README.
- [x] Provider nhận service JWT để đọc working windows. Scheduling nhận event từ RabbitMQ và sinh slot theo booking policy.
- [x] Luồng Provider → Scheduling thật đã kiểm tra lịch seed và lịch công bố qua API. Hủy lịch đóng slot, giải phóng HELD và giữ appointment CONFIRMED trong danh sách xử lý.
- [x] Scheduling xử lý event lặp hoặc cũ theo event ID và phiên bản.
- [ ] Nghiệm thu chuyên khoa → bác sĩ → lịch → slot qua Gateway của nhóm.

Những mục này cần được xác minh với runtime liên service của các đội; test Provider không thay thế nghiệm thu #24. [Lệnh chạy và cấu hình](readme.md) · [OpenAPI](../../api-contract/api-contract.yaml) · [AsyncAPI](../../api-contract/event-api.yaml)

## Bằng chứng kiểm tra của lần triển khai này

- Build TypeScript thành công.
- `npm test` với PostgreSQL, RabbitMQ và `PROVIDER_TEST_SCHEDULING=1` chạy cả kiểm thử HTTP, migration, seed, retry, DLQ và luồng Provider → Scheduling.
- Đo tại localhost với seed demo, 30 request sau khi làm nóng cho mỗi endpoint. p95 danh sách bác sĩ 4,8 ms và chuyên khoa 5,0 ms.
- Mỗi operation trong 67 operation có ít nhất một HTTP success được validate bằng schema response của OpenAPI.
- `npm run check:contract` kiểm tra đủ operation, controller và các tham chiếu OpenAPI.
- OpenAPI validator và AsyncAPI parser chạy qua, AsyncAPI có 0 lỗi.
- `npm audit --omit=dev` trả 0 lỗ hổng tại thời điểm kiểm tra.

Adapter IAM có timeout 2 giây cho mỗi lần gọi, tối đa 2 lần thử. Sau 3 lần lookup liên tiếp thất bại vì dependency, circuit mở 30 giây rồi cho phép thử lại. Lookup truyền correlation ID. Kiểm thử xác minh failure rollback và cùng idempotency key tạo được hồ sơ khi IAM fixture phục hồi.

## Kiểm tra khi xử lý conflict PR #166 (08/12/2026)

- Gộp dev, giữ migration khoảng hiệu lực, danh mục theo chi nhánh và các sửa shutdown/reconnect của consumer Scheduling.
- Giữ mapper và màn quản trị mới trên dev; nối phân trang slot đầy đủ, roomId, giờ Việt Nam và danh mục công khai của PR.
- npm run check:contract và npm test Provider thành công: 34 test, không bỏ qua, PostgreSQL 17, RabbitMQ và PROVIDER_TEST_SCHEDULING=1.
- Scheduling build và 211 test trong 17 suite thành công với PostgreSQL và RabbitMQ thật.
- Frontend build, typecheck và lint thành công (7 warning có sẵn). Các test danh mục, đặt lịch, lịch bác sĩ và quản trị liên quan đã chạy lại thành công. Thêm test phân trang slot; ngày tạo lịch trong test quản trị dùng ngày tương đối ngoài cửa sổ seed để tránh xung đột theo thời gian.
- Browser QA với mock: trang chủ → hồ sơ bác sĩ → đổi ngày → chọn slot → chuyển đăng nhập, không có console error.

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

## Sửa lỗi sau review PR #166 (11/12/2026)

- Gộp dev và xử lý sáu file conflict, giữ account-linked event/internal account API, kế hoạch migrate reason, seed phát event và kiểm thử lịch/constraint từ #146.
- Nguồn lực toàn hệ thống (hospital, specialty, medical service) chỉ mở private view với catalog.manage/GLOBAL. Token BRANCH đọc public view ACTIVE thay vì bị scope FALSE làm rỗng danh mục. Quyền mutation và scope cho nguồn lực gắn chi nhánh/bác sĩ giữ nguyên. Đồng bộ OpenAPI, Matrix và README.
- Test HTTP mới xác minh BRANCH và Guest nhận cùng public list/detail, GLOBAL vẫn thấy bản ghi INACTIVE và branchIds quản trị, BRANCH không thấy các dữ liệu đó và không được sửa tài nguyên toàn hệ thống.
- Web chỉ lọc specialtyId khi người dùng đã chọn hoặc link truyền rõ chuyên khoa. Không tự chọn chuyên khoa chính của bác sĩ. Mapper slot giữ specialtyId từ nhóm Scheduling; link tiếp tục đặt lịch trên hồ sơ bác sĩ giữ chuyên khoa của slot đã chọn.
- Test hồi quy đã xác nhận thất bại trước sửa và pass sau sửa: link chỉ có bác sĩ/ngày vẫn thấy slot chuyên khoa phụ, link chỉ định chuyên khoa giữ đúng bộ lọc, link từ hồ sơ mang chuyên khoa của slot.
- Local: check:contract pass 67 operation; npm test Provider có PostgreSQL 17, RabbitMQ 4 và PROVIDER_TEST_SCHEDULING=1 pass 39/39, 0 skip. Scheduling build thành công. Web có 3 test hồi quy pass; build/typecheck và lint pass với 7 warning ở file không sửa. Kết quả full Web và CI được cập nhật trong PR.
- Logic retry/DLQ giữ nguyên: một lần gửi đầu và ba retry (5/30/300 giây), sau đó chuyển DLQ; lỗi gửi DLQ giữ bản ghi chờ broker confirm.

## Hoàn thiện luồng chứng chỉ theo thiết kế ban đầu (11/12/2026)

- Khôi phục phần nghiệp vụ đã dự kiến trong README gốc 6c387a1: nộp/sửa chứng chỉ, admin duyệt hoặc từ chối, lịch sử quyết định, tài liệu riêng tư và event kết quả. ADR 0002 ghi quyết định giữ tương thích v1 theo lựa chọn của người dùng: chưa dùng chứng chỉ để chặn lịch/đặt lịch hiện hữu.
- Bổ sung 9 operation protected, tổng Provider 76. SELF chỉ thao tác bản ghi của mình theo permission đọc/sửa; doctor.manage/GLOBAL quản trị, cấm tự duyệt. Không mở dữ liệu chứng chỉ trong Doctor public DTO. Có controller/service riêng; generic resource ID tests không áp dụng cho route lồng document của module này, được kiểm tra trong suite credential riêng.
- Migration 007 giữ bảng credentials và dữ liệu cũ, thêm revision, tài liệu/version ID và lịch sử snapshot bất biến; import kết quả legacy một lần. Check readiness kiểm tra các bảng/cột mới. Metadata sửa đưa về PENDING; expectedVersion chặn mất cập nhật; idempotency kiểm tra quyền trước replay và bao gồm path trong hash.
- Dùng AWS SDK S3/presigner 3.1189.0 cho URL PUT 5 phút, SHA-256/kích thước/type và URL download 60 giây khóa theo object version. Bộ test chạy trên RustFS S3-compatible thật, xác minh anonymous/tampered/expired URL bị chặn và overwrite object không đổi bản tài liệu đã hoàn tất. Tài liệu hoàn tất và lịch sử được khóa bất biến bằng trigger DB.
- Quyết định VERIFIED ghi lịch sử, trạng thái, audit và outbox cùng transaction; broker confirm giữ eventId. Audit loại bỏ số chứng chỉ khỏi reason và chỉ ghi ID/version/trạng thái, không copy metadata/tài liệu/signed URL. Event provider.doctor.credential.verified.v1 chỉ có 4 ID/version; chưa bật consumer/gate trong IAM/Scheduling.
- Local check:contract pass 76 operation; npm test với PostgreSQL 17, RabbitMQ 4, Scheduling và RustFS pass 51/51, 0 fail, 0 skip. Trong đó 12 test của module mới phủ cả 9 operation success với response schema, 401/403/400/409/422/503, rollback, nâng cấp legacy, race, idempotency và storage. npm audit --omit=dev báo 0 lỗ hổng.
- CI Provider khởi động storage bằng image digest cố định và luôn bật test storage; compose.credentials.yaml và storage:init phục vụ setup local. Không seed chứng chỉ VERIFIED giả cho bác sĩ demo. UI quản trị chứng chỉ chưa được bổ sung; đây là luồng HTTP/API theo contract.

## Theo dõi review: phạm vi cơ sở và cập nhật đồng thời (11/12/2026)

- Hồ sơ bác sĩ chỉ cung cấp lựa chọn cơ sở ACTIVE có lịch công bố hoặc slot của bác sĩ trong khoảng ngày đang xem. Nguồn options không bị lọc theo lựa chọn hiện tại; chuyển A sang B không làm biến mất B. Đọc đủ trang cơ sở và lịch, giữ trạng thái loading/error/empty. Chuyển cơ sở hoặc slot hết chỗ xóa lựa chọn slot; response lỗi không giữ link xác nhận cũ.
- Dùng ngày và ranh giới ngày Asia/Ho_Chi_Minh; khắc phục mốc bắt đầu 00:00Z làm mất lịch trước 07:00 ICT. Test đặt thời điểm 00:30 ICT, kiểm tra ngày đúng và query bắt đầu 17:00Z hôm trước, lịch 01:00 ICT vẫn hiển thị.
- Mapper của hospital/branch/specialty/room giữ updatedAt; mutation danh mục gửi tên field OpenAPI và map response DTO. Đổi status có reason do người dùng nhập. Sửa branch giữ addressLine gốc, không ghi chuỗi địa chỉ đã ghép ngược vào addressLine. Danh sách chuyên khoa quản trị lấy cả ACTIVE/INACTIVE qua filter status hợp đồng và đọc đủ trang thay vì dựa vào includeInactive không có trong contract.
- Web bắt buộc dùng phiên bản đã đọc cho bốn danh mục và update/publish/cancel lịch; chặn gửi khi response legacy thiếu phiên bản. Snapshot form không đổi theo refetch nền; stale giữ input, hiển thị lỗi riêng và yêu cầu tải/chọn lại bản ghi. Không đọc phiên bản mới rồi âm thầm gửi lại. Header API v1 vẫn tùy chọn cho client cũ. Giữ nguyên ràng buộc DB và outbox.
- Mock danh mục/lịch được đồng bộ DTO, reason và kiểm tra phiên bản để không tiếp tục cho request sai contract thành công. Regression gồm bốn loại danh mục, ba mutation lịch, phiên bản thiếu/stale, race refetch nền, lựa chọn cơ sở/slot và ngày ICT. Full Web local pass 241/241 trước case filter status cuối; suite cuối Provider concurrency + Admin catalog có 11 test. Build/typecheck pass; lint 0 lỗi, 7 warning sẵn có. Kết quả CI của head cuối cập nhật trong PR.
- Chrome headless đã chạy route hồ sơ bác sĩ ở 1366x900 và 390x844, chọn slot/link tiếp tục, không tràn ngang mobile và không pageerror. Trang admin thực hiện đổi trạng thái có reason, mô phỏng một phiên khác sửa trước khi lưu: hiện stale conflict, giữ input và tải lại đúng bản mới. Đây là QA trên MSW local; nghiệm thu Gateway/Identity triển khai vẫn riêng.

## API v2 và rollback sau review (12/12/2026)

- Bổ sung 11 operation mutation v2, tổng 87 (76 v1 + 11 v2), bắt buộc header phiên bản theo ADR 0003. Validation dùng contract v2, tái sử dụng nghiệp vụ gốc và khóa hàng; auth/scope/state/transaction/outbox giữ nguyên. Web chuyển bảy lời gọi sửa/status danh mục và update/publish/cancel lịch sang v2, không fallback. Gateway route v2 tới Provider, mọi route v2 protected.
- V1 giữ tương thích mặc định. Sau khi chuyển đủ client, PROVIDER_ALLOW_LEGACY_WRITES=false chặn 11 mutation v1 tại Provider với 409 PROVIDER_V2_REQUIRED, cả khi caller bỏ qua Gateway; đọc/create/credential v1 không bị chặn. Có test đóng đường cũ và vẫn ghi được v2. Chưa đổi cấu hình môi trường đang phục vụ.
- Test HTTP/PostgreSQL phủ success cả 11 API v2 theo response schema, thiếu/sai header 400, thiếu token 401, thiếu quyền 403, stale 409 không audit/outbox, hai request cùng version chỉ một ghi. Chuỗi sửa/publish/cancel tăng version và chỉ tạo hai event publish/cancel.
- Có runner db:rollback về 006/005/004 cho migration 007–005: checksum, advisory/table lock, transaction và lock timeout; không tự chạy. Preflight từ chối workflow chứng chỉ/branch scope/retry-DLQ data, không có force. Test DB riêng: rollback trống rồi migrate lại; từ chối revision chứng chỉ; từ chối branch data/retry metadata; lỗi giữa chuỗi phục hồi cả schema và registry. TTL migration 004 không bị trừ ngược tùy tiện; backup/restore cho downgrade có dữ liệu.
- Local Provider 58/58 pass, 0 fail, 0 skip với PostgreSQL/RabbitMQ/Scheduling/RustFS; contract 87 pass. Gateway build và 8/8 test pass. Web regression 26/26, build/typecheck pass, lint 0 lỗi và 7 warning sẵn có. CI cuối ghi tại PR.
- Đã kiểm tra ba file Word trong thư mục tài liệu C:/SOAp. Data dictionary mục branches có address_line/ward/district/province/country và giờ mở cửa; không có latitude/longitude hoặc cặp tọa độ/nguồn geocoding xác thực. Không thêm tọa độ suy đoán. Refactor cấu trúc generic resource và lịch nghỉ vẫn là hạng mục bảo trì riêng, chưa có bug được chứng minh từ nhận xét smell.

## Binding sự kiện chứng chỉ (19/12/2026)

- Worker Provider tự bind `q.provider.credential-verified` trước khi phát `provider.doctor.credential.verified.v1`. Giữ nguyên ADR 0002, chưa thêm consumer hay cấp quyền.
- Bỏ binding thủ công trong test. Trước khi sửa, cả 3 event bị retry. Sau khi sửa, cả 3 giữ nguyên eventId và được broker xác nhận ngay khi chưa có consumer. Kiểm tra riêng trên RabbitMQ 4 cho thấy message vẫn còn sau khi khởi động lại ứng dụng RabbitMQ.
- Local chạy `npm run check:contract` thành công và `npm test` đạt 65/65 với PostgreSQL, RabbitMQ, RustFS và Scheduling, gồm cả retry/DLQ cho routing key thiếu binding.
