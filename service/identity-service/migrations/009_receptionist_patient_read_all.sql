BEGIN;

-- Receptionist làm việc với data scope BRANCH. Ở Consumer Service, endpoint
-- GET /api/v1/patients/{patientId} chỉ áp kiểm tra BRANCH khi caller có
-- patient.read.all (xem docs/adr/ADR-001-consumer-assigned-branch-scope.md và
-- service/consumer-service/readme.md). Với mỗi patient.read.assigned, lễ tân
-- vẫn list được bệnh nhân trong chi nhánh nhưng mở chi tiết lại bị
-- 403 DATA_SCOPE_FORBIDDEN. Cấp patient.read.all KHÔNG mở quyền GLOBAL: dữ liệu
-- vẫn bị giới hạn ở chi nhánh được phân công bởi user_role_scopes (BRANCH).
INSERT INTO role_permissions(role_id, permission_id)
SELECT r.role_id, p.permission_id
FROM roles r, permissions p
WHERE r.role_code = 'RECEPTIONIST'
  AND p.permission_code = 'patient.read.all'
ON CONFLICT DO NOTHING;

COMMIT;
