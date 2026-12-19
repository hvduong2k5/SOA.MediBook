import { catalogApi } from '@/api/endpoints/catalog';
import { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ApiError } from '@/api/errors';
import { clinicalApi } from '@/api/endpoints/clinical';
import type {
  EncounterDiagnosis,
  FollowUpRecommendation,
  Prescription,
  PrescriptionItem,
  PublishedEncounter,
  TestOrder,
  TestOrderItem,
  TestResult,
} from '@/api/types';
import {
  EmptyState,
  ErrorState,
  PageHeader,
  PatientShell,
  RealtimeConnectionBadge,
  Skeleton,
  StatusBadge,
} from '@/components';
import { useAuth } from '@/features/auth/AuthContext';
import { getNavItemsForRole } from '@/features/auth/roles';
import { useRealtime } from '@/features/realtime/RealtimeContext';
import { usePageMeta } from '@/lib/seo';
import './PatientPages.css';

type HistoryTab = 'summary' | 'diagnosis' | 'lab' | 'prescription' | 'followup';

function formatDateVi(isoOrYmd?: string): string {
  if (!isoOrYmd) return '—';
  const d = new Date(isoOrYmd);
  if (Number.isNaN(d.getTime())) return isoOrYmd;
  return d.toLocaleDateString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

function getResultStatusTone(status: TestResult['resultStatus']): 'success' | 'warning' | 'neutral' {
  if (status === 'FINAL' || status === 'AMENDED') return 'success';
  if (status === 'PRELIMINARY') return 'warning';
  return 'neutral';
}

function getResultStatusLabel(status: TestResult['resultStatus']): string {
  if (status === 'FINAL') return 'Đã xác nhận (FINAL)';
  if (status === 'AMENDED') return 'Đã hiệu chỉnh';
  if (status === 'PRELIMINARY') return 'Sơ bộ';
  return 'Đang chờ';
}

export function MedicalHistoryPage() {
  usePageMeta(
    'Lịch sử khám & kết quả',
    'Xem hồ sơ khám đã được bác sĩ công bố: tóm tắt, chẩn đoán, xét nghiệm, đơn thuốc và tái khám.',
  );

  const { user, logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const { status: realtimeStatus, lastSyncAt } = useRealtime();
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedEncounterId = searchParams.get('encounterId');

  const [selectedId, setSelectedId] = useState<string | null>(requestedEncounterId);
  const [activeTab, setActiveTab] = useState<HistoryTab>('summary');

  const navItems = user ? getNavItemsForRole(user, location.pathname) : [];

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  const headerRight = (
    <div className="patient-header-actions">
      <RealtimeConnectionBadge status={realtimeStatus} lastSyncAt={lastSyncAt} />
    </div>
  );

  const doctors = useQuery({
    queryKey: ['catalog', 'doctors', 'directory'],
    queryFn: () => catalogApi.listDoctors({ page: 1, pageSize: 100 }),
    enabled: Boolean(user),
  });
  const specialties = useQuery({
    queryKey: ['catalog', 'specialties', 'directory'],
    queryFn: () => catalogApi.listSpecialties({ page: 1, pageSize: 100 }),
    enabled: Boolean(user),
  });
  const doctorName = (id?: string | null) => doctors.data?.items.find((d) => d.id === id)?.fullName;
  const specialtyName = (id?: string | null) => specialties.data?.items.find((s) => s.id === id)?.name;

  const encountersQuery = useQuery({
    queryKey: ['encounters', 'me'],
    queryFn: () => clinicalApi.listMyPublishedEncounters({ page: 1, pageSize: 50 }),
  });

  const encounters = useMemo(
    () => (encountersQuery.data?.items ?? []).filter((e) => e.status === 'PUBLISHED'),
    [encountersQuery.data?.items],
  );

  useEffect(() => {
    if (requestedEncounterId) {
      setSelectedId(requestedEncounterId);
      return;
    }
    const firstEncounter = encounters[0];
    if (!selectedId && firstEncounter) {
      setSelectedId(firstEncounter.id);
    }
  }, [encounters, requestedEncounterId, selectedId]);

  const encounterDetailQuery = useQuery<PublishedEncounter, ApiError>({
    queryKey: ['encounters', 'detail', selectedId],
    queryFn: () => clinicalApi.getEncounter(selectedId!),
    enabled: Boolean(selectedId),
    retry: false,
  });

  const activeEncounter = useMemo(() => {
    if (encounterDetailQuery.data?.status === 'PUBLISHED') {
      return encounterDetailQuery.data;
    }
    return encounters.find((e) => e.id === selectedId && e.status === 'PUBLISHED') ?? null;
  }, [encounterDetailQuery.data, encounters, selectedId]);

  const isPublished = activeEncounter?.status === 'PUBLISHED';

  const isNotPublishedError =
    encounterDetailQuery.isError &&
    (encounterDetailQuery.error.status === 403 || encounterDetailQuery.error.status === 404);

  const diagnosesQuery = useQuery<EncounterDiagnosis[]>({
    queryKey: ['encounters', selectedId, 'diagnoses'],
    queryFn: () => clinicalApi.listEncounterDiagnoses(selectedId!),
    enabled: Boolean(selectedId && isPublished),
  });

  const labDetailsQuery = useQuery<{
    orders: TestOrder[];
    rows: Array<{ item: TestOrderItem; results: TestResult[] }>;
  }>({
    queryKey: ['encounters', selectedId, 'lab-details'],
    enabled: Boolean(selectedId && isPublished),
    queryFn: async () => {
      const orders = await clinicalApi.listEncounterTestOrders(selectedId!);
      const itemGroups = await Promise.all(
        orders.map((order) => clinicalApi.listTestOrderItems(order.testOrderId)),
      );
      const allItems = itemGroups.flat();
      const rows = await Promise.all(
        allItems.map(async (item) => ({
          item,
          results: await clinicalApi.listTestResults(item.testOrderItemId),
        })),
      );
      return { orders, rows };
    },
  });

  const prescriptionsQuery = useQuery<Array<{ prescription: Prescription; items: PrescriptionItem[] }>>({
    queryKey: ['encounters', selectedId, 'prescriptions'],
    enabled: Boolean(selectedId && isPublished),
    queryFn: async () => {
      const list = await clinicalApi.listEncounterPrescriptions(selectedId!);
      return Promise.all(
        list.map(async (p) => {
          const [prescription, items] = await Promise.all([
            clinicalApi.getPrescription(p.prescriptionId),
            clinicalApi.listPrescriptionItems(p.prescriptionId),
          ]);
          return { prescription, items };
        }),
      );
    },
  });

  const followUpsQuery = useQuery<FollowUpRecommendation[]>({
    queryKey: ['encounters', selectedId, 'follow-ups'],
    queryFn: () => clinicalApi.listEncounterFollowUps(selectedId!),
    enabled: Boolean(selectedId && isPublished),
  });

  const primaryDiagnosis = diagnosesQuery.data?.[0];
  const firstFollowUp = followUpsQuery.data?.[0];

  const handleSelectEncounter = (id: string) => {
    setSelectedId(id);
    setActiveTab('summary');
    if (requestedEncounterId) {
      setSearchParams({});
    }
  };

  return (
    <PatientShell navItems={navItems} user={user} onLogout={handleLogout} headerRight={headerRight}>
      <PageHeader
        title="Lịch sử khám & kết quả"
        subtitle="Chỉ hiển thị hồ sơ đã được bác sĩ công bố"
        breadcrumbs={[
          { label: 'Trang chủ', href: '/patient/dashboard' },
          { label: 'Lịch sử khám & kết quả' },
        ]}
      />

      {encountersQuery.isError && (
        <ErrorState
          title="Không thể tải danh sách lịch sử khám"
          description={encountersQuery.error instanceof Error ? encountersQuery.error.message : undefined}
          onRetry={() => void encountersQuery.refetch()}
        />
      )}

      <div className="history-layout">
        <aside className="patient-panel history-list-col" aria-label="Danh sách lịch sử lần khám">
          <h2 className="patient-panel__title">Lịch sử lần khám</h2>

          {encountersQuery.isLoading && <Skeleton height="160px" />}

          {encountersQuery.isSuccess && encounters.length === 0 && (
            <EmptyState
              title="Chưa có hồ sơ khám được công bố"
              description="Sau khi bác sĩ hoàn tất và công bố hồ sơ khám, kết quả sẽ xuất hiện tại đây."
            />
          )}

          {encounters.length > 0 && (
            <div className="history-encounter-list" role="listbox" aria-label="Các lần khám đã công bố">
              {encounters.map((enc) => {
                const isSelected = enc.id === selectedId && !isNotPublishedError;
                return (
                  <button
                    key={enc.id}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    className={`history-encounter-item ${isSelected ? 'history-encounter-item--active' : ''}`}
                    onClick={() => handleSelectEncounter(enc.id)}
                  >
                    <div className="history-encounter-item__date">{formatDateVi(enc.visitDate)}</div>
                    <div className="history-encounter-item__dept">
                      {enc.specialtyName ?? specialtyName(enc.specialtyId) ?? 'Khám chuyên khoa'}
                    </div>
                    <div>{enc.doctorName || doctorName(enc.doctorId)}</div>
                    <div>
                      {enc.startedAt && new Date(enc.startedAt).toLocaleTimeString('vi-VN', {
                        hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Ho_Chi_Minh',
                      })} · {enc.encounterCode ?? enc.id.slice(0, 8)}
                    </div>
                    <div className="history-encounter-item__badge">
                      <StatusBadge label="Đã công bố" tone="success" />
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </aside>

        <section className="patient-panel history-detail-col" aria-label="Chi tiết hồ sơ khám">
          <h2 className="patient-panel__title">Chi tiết hồ sơ khám</h2>

          {encounterDetailQuery.isLoading && <Skeleton height="240px" />}

          {isNotPublishedError && (
            <EmptyState
              title="Hồ sơ khám chưa công bố"
              description="Hồ sơ khám này chưa được bác sĩ công bố hoặc bạn không có quyền truy cập."
            />
          )}

          {!encounterDetailQuery.isLoading && !isNotPublishedError && !activeEncounter && (
            <EmptyState
              title="Chọn một lần khám để xem chi tiết"
              description="Vui lòng chọn một hồ sơ đã công bố ở danh sách bên trái."
            />
          )}

          {!isNotPublishedError && activeEncounter && (
            <>
              <div className="history-detail-header">
                <div>
                  <h3 className="history-detail-header__title">
                    {formatDateVi(activeEncounter.visitDate)} •{' '}
                    {activeEncounter.specialtyName ?? specialtyName(activeEncounter.specialtyId) ?? 'Khám chuyên khoa'}
                  </h3>
                  <p className="history-detail-header__doctor">
                    Bác sĩ: {activeEncounter.doctorName || doctorName(activeEncounter.doctorId) || 'Chưa có thông tin'}
                  </p>
                </div>
                <StatusBadge label="ĐÃ CÔNG BỐ" tone="success" />
              </div>

              <div className="appointments-tabs history-tabs" role="tablist" aria-label="Các mục chi tiết hồ sơ">
                {(
                  [
                    ['summary', 'Tóm tắt'],
                    ['diagnosis', 'Chẩn đoán'],
                    ['lab', 'Kết quả xét nghiệm'],
                    ['prescription', 'Đơn thuốc'],
                    ['followup', 'Tái khám'],
                  ] as const
                ).map(([tabKey, label]) => (
                  <button
                    key={tabKey}
                    type="button"
                    role="tab"
                    aria-selected={activeTab === tabKey}
                    className={`appointments-tab ${activeTab === tabKey ? 'appointments-tab--active' : ''}`}
                    onClick={() => setActiveTab(tabKey)}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {activeTab === 'summary' && (
                <div className="history-tab-panel" role="tabpanel">
                  <div className="patient-panel history-subcard">
                    <h4 className="history-subcard__title">Tóm tắt lần khám</h4>
                    <p className="history-subcard__body">
                      {activeEncounter.summary ?? 'Bác sĩ đã hoàn tất đánh giá lâm sàng và công bố hồ sơ.'}
                    </p>
                  </div>

                  <div className="history-summary-grid">
                    <div className="patient-panel history-subcard">
                      <h4 className="history-subcard__title">Chẩn đoán</h4>
                      <div className="history-subcard__caption">Mã / tên chẩn đoán</div>
                      <div className="history-subcard__highlight">
                        {primaryDiagnosis
                          ? `${primaryDiagnosis.diagnosisCode ? `${primaryDiagnosis.diagnosisCode} — ` : ''}${primaryDiagnosis.diagnosisName}`
                          : activeEncounter.diagnosis ?? 'Thông tin theo hồ sơ đã công bố'}
                      </div>
                    </div>

                    <div className="patient-panel history-subcard">
                      <h4 className="history-subcard__title">Đơn thuốc / tái khám</h4>
                      <div className="history-subcard__highlight">Đơn thuốc</div>
                      <button
                        type="button"
                        className="history-link-btn"
                        onClick={() => setActiveTab('prescription')}
                      >
                        Xem chi tiết đơn thuốc
                      </button>
                      <p className="history-subcard__caption">
                        {firstFollowUp?.recommendedDate
                          ? `Tái khám đề xuất: ${formatDateVi(firstFollowUp.recommendedDate)}`
                          : 'Lịch tái khám nếu được đề xuất'}
                      </p>
                    </div>
                  </div>
                </div>
              )}

              {activeTab === 'diagnosis' && (
                <div className="history-tab-panel" role="tabpanel">
                  {diagnosesQuery.isLoading && <Skeleton height="100px" />}
                  {diagnosesQuery.isSuccess && diagnosesQuery.data.length === 0 && (
                    <EmptyState
                      title="Chưa có chẩn đoán chi tiết"
                      description="Không có mã chẩn đoán bổ sung trong hồ sơ này."
                    />
                  )}
                  {diagnosesQuery.isSuccess &&
                    diagnosesQuery.data.map((diag) => (
                      <div key={diag.diagnosisId} className="patient-panel history-subcard">
                        <div className="history-diag-row">
                          <div>
                            <h4 className="history-subcard__title">
                              {diag.diagnosisCode ? `${diag.diagnosisCode} — ` : ''}
                              {diag.diagnosisName}
                            </h4>
                            <p className="history-subcard__caption">
                              Ghi nhận lúc: {formatDateVi(diag.diagnosedAt)}
                            </p>
                          </div>
                          <StatusBadge
                            label={diag.diagnosisKind === 'PRIMARY' ? 'Chẩn đoán chính' : 'Chẩn đoán phụ'}
                            tone={diag.diagnosisKind === 'PRIMARY' ? 'info' : 'neutral'}
                          />
                        </div>
                        {diag.notes && <p className="history-subcard__body">{diag.notes}</p>}
                      </div>
                    ))}
                </div>
              )}

              {activeTab === 'lab' && (
                <div className="history-tab-panel" role="tabpanel">
                  {labDetailsQuery.isLoading && <Skeleton height="120px" />}
                  {labDetailsQuery.isSuccess && labDetailsQuery.data.rows.length === 0 && (
                    <EmptyState
                      title="Không có kết quả xét nghiệm"
                      description="Không có chỉ định xét nghiệm bổ sung trong lần khám này."
                    />
                  )}
                  {labDetailsQuery.isSuccess && labDetailsQuery.data.rows.length > 0 && (
                    <div className="history-table-wrap">
                      <table className="history-table">
                        <thead>
                          <tr>
                            <th>Xét nghiệm</th>
                            <th>Kết quả</th>
                            <th>Đơn vị</th>
                            <th>Khoảng tham chiếu</th>
                            <th>Trạng thái xác nhận</th>
                          </tr>
                        </thead>
                        <tbody>
                          {labDetailsQuery.data.rows.flatMap(({ item, results }) => {
                            if (results.length === 0) {
                              return (
                                <tr key={item.testOrderItemId}>
                                  <td>{item.testNameSnapshot}</td>
                                  <td>—</td>
                                  <td>—</td>
                                  <td>—</td>
                                  <td>
                                    <StatusBadge label="Đang chờ kết quả" tone="neutral" />
                                  </td>
                                </tr>
                              );
                            }
                            return results.map((res) => (
                              <tr key={res.testResultId}>
                                <td>
                                  <strong>{item.testNameSnapshot}</strong>
                                  {item.testCodeSnapshot && (
                                    <div className="history-subcard__caption">
                                      Mã: {item.testCodeSnapshot}
                                    </div>
                                  )}
                                </td>
                                <td>
                                  <strong>{String(res.resultData.value ?? res.resultSummary ?? '—')}</strong>
                                </td>
                                <td>{res.resultData.unit ?? '—'}</td>
                                <td>{res.resultData.referenceRange ?? '—'}</td>
                                <td>
                                  <StatusBadge
                                    label={getResultStatusLabel(res.resultStatus)}
                                    tone={getResultStatusTone(res.resultStatus)}
                                  />
                                </td>
                              </tr>
                            ));
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {activeTab === 'prescription' && (
                <div className="history-tab-panel" role="tabpanel">
                  {prescriptionsQuery.isLoading && <Skeleton height="120px" />}
                  {prescriptionsQuery.isSuccess && prescriptionsQuery.data.length === 0 && (
                    <EmptyState
                      title="Không có đơn thuốc"
                      description="Bác sĩ không kê đơn thuốc cho lần khám này."
                    />
                  )}
                  {prescriptionsQuery.isSuccess &&
                    prescriptionsQuery.data.map(({ prescription, items }) => (
                      <div key={prescription.prescriptionId} className="patient-panel history-subcard">
                        <div className="history-diag-row">
                          <div>
                            <h4 className="history-subcard__title">
                              Đơn thuốc {prescription.prescriptionCode ?? ''}
                            </h4>
                            {prescription.instructions && (
                              <p className="history-subcard__body">{prescription.instructions}</p>
                            )}
                          </div>
                          <StatusBadge label={prescription.status} tone="success" />
                        </div>

                        {items.length > 0 && (
                          <div className="history-table-wrap">
                            <table className="history-table">
                              <thead>
                                <tr>
                                  <th>Tên thuốc</th>
                                  <th>Liều dùng</th>
                                  <th>Tần suất</th>
                                  <th>Thời gian / SL</th>
                                  <th>Cách dùng</th>
                                </tr>
                              </thead>
                              <tbody>
                                {items.map((med) => (
                                  <tr key={med.prescriptionItemId}>
                                    <td>
                                      <strong>{med.medicationName}</strong>
                                      {med.strength && (
                                        <div className="history-subcard__caption">{med.strength}</div>
                                      )}
                                    </td>
                                    <td>
                                      {[med.dosage, med.route].filter(Boolean).join(' • ') || '—'}
                                    </td>
                                    <td>{med.frequency ?? '—'}</td>
                                    <td>
                                      {[
                                        med.durationDays ? `${med.durationDays} ngày` : null,
                                        med.quantity ? `SL: ${med.quantity}` : null,
                                      ]
                                        .filter(Boolean)
                                        .join(' • ') || '—'}
                                    </td>
                                    <td>{med.usageInstruction ?? '—'}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    ))}
                </div>
              )}

              {activeTab === 'followup' && (
                <div className="history-tab-panel" role="tabpanel">
                  {followUpsQuery.isLoading && <Skeleton height="100px" />}
                  {followUpsQuery.isSuccess && followUpsQuery.data.length === 0 && (
                    <EmptyState
                      title="Chưa có lịch tái khám"
                      description="Lịch tái khám nếu được bác sĩ đề xuất sẽ hiển thị tại đây."
                    />
                  )}
                  {followUpsQuery.isSuccess &&
                    followUpsQuery.data.map((fu) => (
                      <div key={fu.followUpId} className="patient-panel history-subcard">
                        <h4 className="history-subcard__title">
                          Ngày tái khám đề xuất: {formatDateVi(fu.recommendedDate)}
                          {fu.recommendedAfterDays ? ` (sau ${fu.recommendedAfterDays} ngày)` : ''}
                        </h4>
                        <p className="history-subcard__body">
                          {fu.instructions ?? 'Thực hiện tái khám theo hướng dẫn của bác sĩ.'}
                        </p>
                      </div>
                    ))}
                </div>
              )}
            </>
          )}
        </section>
      </div>
    </PatientShell>
  );
}
