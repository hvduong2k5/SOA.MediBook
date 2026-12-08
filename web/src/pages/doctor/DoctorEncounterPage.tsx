import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useBlocker, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError } from '@/api/errors';
import { clinicalApi } from '@/api/endpoints/clinical';
import { patientsApi } from '@/api/endpoints/patients';
import type {
  EncounterDiagnosis,
  EncounterFinding,
  EncounterNote,
  EncounterSymptom,
} from '@/api/types';
import {
  Alert,
  Button,
  EmptyState,
  ErrorState,
  FormField,
  Input,
  Modal,
  PageHeader,
  RealtimeConnectionBadge,
  Select,
  Skeleton,
  StaffShell,
  StatusBadge,
} from '@/components';
import { useAuth } from '@/features/auth/AuthContext';
import { getNavItemsForRole, getStaffRoleLabel } from '@/features/auth/roles';
import { useRealtime } from '@/features/realtime/RealtimeContext';
import { generateUuid } from '@/lib/correlation';
import { usePageMeta } from '@/lib/seo';
import '../patient/PatientPages.css';

type WorkspaceTab = 'summary' | 'symptoms' | 'findings' | 'diagnoses' | 'notes';

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length === 0) return 'BN';
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ''}${parts[parts.length - 1]![0] ?? ''}`.toUpperCase();
}

function calcAge(dob?: string): string {
  if (!dob) return '—';
  const d = new Date(dob);
  if (Number.isNaN(d.getTime())) return '—';
  const diff = Date.now() - d.getTime();
  const age = Math.floor(diff / (365.25 * 24 * 60 * 60 * 1000));
  return age >= 0 ? String(age) : '—';
}

function formatTimeNow(): string {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
}

export function DoctorEncounterPage() {
  usePageMeta(
    'Workspace lần khám',
    'Bác sĩ ghi nhận triệu chứng, khám lâm sàng, chẩn đoán và ghi chú trong lần khám được phân công.',
  );

  const { user, logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const { encounterId: paramEncounterId } = useParams<{ encounterId?: string }>();
  const [searchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const { status: realtimeStatus, lastSyncAt } = useRealtime();

  const [activeTab, setActiveTab] = useState<WorkspaceTab>('symptoms');
  const [saveLabel, setSaveLabel] = useState('Đã lưu');
  const [isDirty, setIsDirty] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Summary form
  const [chiefComplaint, setChiefComplaint] = useState('');
  const [summaryText, setSummaryText] = useState('');

  // Symptom form
  const [editingSymptomId, setEditingSymptomId] = useState<string | null>(null);
  const [symptomName, setSymptomName] = useState('');
  const [symptomDuration, setSymptomDuration] = useState('');
  const [symptomSeverity, setSymptomSeverity] = useState<'MILD' | 'MODERATE' | 'SEVERE'>('MODERATE');
  const [symptomDesc, setSymptomDesc] = useState('');

  // Finding form
  const [editingFindingId, setEditingFindingId] = useState<string | null>(null);
  const [findingArea, setFindingArea] = useState('');
  const [findingSummary, setFindingSummary] = useState('');
  const [vitalSigns, setVitalSigns] = useState('');

  // Diagnosis form
  const [editingDiagnosisId, setEditingDiagnosisId] = useState<string | null>(null);
  const [diagnosisCode, setDiagnosisCode] = useState('');
  const [diagnosisName, setDiagnosisName] = useState('');
  const [diagnosisKind, setDiagnosisKind] = useState<'PRIMARY' | 'SECONDARY'>('PRIMARY');
  const [diagnosisNotes, setDiagnosisNotes] = useState('');

  // Note form
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [noteType, setNoteType] = useState<'CLINICAL' | 'PROGRESS' | 'COUNSELING'>('CLINICAL');
  const [noteContent, setNoteContent] = useState('');

  // List assigned encounters for selector
  const encountersQuery = useQuery({
    queryKey: ['clinical', 'encounters', 'assigned', user?.doctorId],
    queryFn: () => clinicalApi.listEncounters({ doctorId: user?.doctorId ?? undefined, pageSize: 20 }),
    enabled: Boolean(user),
  });

  const assignedEncounters = useMemo(
    () => encountersQuery.data?.items ?? [],
    [encountersQuery.data?.items],
  );

  const activeEncounterId =
    paramEncounterId ??
    searchParams.get('encounterId') ??
    assignedEncounters.find((e) => e.status === 'IN_PROGRESS')?.id ??
    assignedEncounters[0]?.id ??
    '';

  const encounterQuery = useQuery({
    queryKey: ['clinical', 'encounter', activeEncounterId],
    queryFn: () => clinicalApi.getEncounter(activeEncounterId),
    enabled: Boolean(activeEncounterId),
  });

  const encounter = encounterQuery.data;

  const patientQuery = useQuery({
    queryKey: ['clinical', 'encounter-patient', encounter?.patientId],
    queryFn: () => patientsApi.getPatient(encounter!.patientId),
    enabled: Boolean(encounter?.patientId),
  });

  const symptomsQuery = useQuery({
    queryKey: ['clinical', 'encounter-symptoms', activeEncounterId],
    queryFn: () => clinicalApi.listEncounterSymptoms(activeEncounterId),
    enabled: Boolean(activeEncounterId && encounterQuery.isSuccess),
  });

  const findingsQuery = useQuery({
    queryKey: ['clinical', 'encounter-findings', activeEncounterId],
    queryFn: () => clinicalApi.listEncounterFindings(activeEncounterId),
    enabled: Boolean(activeEncounterId && encounterQuery.isSuccess),
  });

  const diagnosesQuery = useQuery({
    queryKey: ['clinical', 'encounter-diagnoses', activeEncounterId],
    queryFn: () => clinicalApi.listEncounterDiagnoses(activeEncounterId),
    enabled: Boolean(activeEncounterId && encounterQuery.isSuccess),
  });

  const notesQuery = useQuery({
    queryKey: ['clinical', 'encounter-notes', activeEncounterId],
    queryFn: () => clinicalApi.listEncounterNotes(activeEncounterId),
    enabled: Boolean(activeEncounterId && encounterQuery.isSuccess),
  });

  useEffect(() => {
    if (encounter) {
      setChiefComplaint(encounter.chiefComplaint ?? '');
      setSummaryText(encounter.summary ?? '');
      setIsDirty(false);
    }
  }, [encounter]);

  // Warn on browser close / reload with unsaved changes
  useEffect(() => {
    if (!isDirty) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [isDirty]);

  // Warn on in-app route navigation with unsaved changes
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      isDirty && currentLocation.pathname !== nextLocation.pathname,
  );

  const markDirty = () => {
    setIsDirty(true);
    setSaveLabel('Chưa lưu thay đổi');
    setFormError(null);
  };

  const markSaved = () => {
    setIsDirty(false);
    setSaveLabel(`Đã lưu lúc ${formatTimeNow()}`);
    setFormError(null);
  };

  const createEncounterMutation = useMutation({
    mutationFn: (patientId: string) =>
      clinicalApi.createEncounter(
        {
          patientId,
          doctorId: user?.doctorId ?? undefined,
          branchId: user?.branchId ?? undefined,
          chiefComplaint: 'Khám trực tiếp tại phòng khám',
        },
        generateUuid(),
      ),
    onSuccess: (created) => {
      void queryClient.invalidateQueries({ queryKey: ['clinical', 'encounters'] });
      navigate(`/doctor/encounters/${created.id}`);
    },
  });

  const updateSummaryMutation = useMutation({
    mutationFn: () =>
      clinicalApi.updateEncounter(activeEncounterId, {
        chiefComplaint: chiefComplaint.trim(),
        summary: summaryText.trim(),
      }),
    onSuccess: () => {
      markSaved();
      void queryClient.invalidateQueries({ queryKey: ['clinical', 'encounter', activeEncounterId] });
    },
    onError: (err) => {
      setFormError(err instanceof ApiError ? err.message : 'Không thể lưu tóm tắt lần khám.');
    },
  });

  const saveSymptomMutation = useMutation({
    mutationFn: () => {
      const payload = {
        symptomName: symptomName.trim(),
        durationText: symptomDuration.trim() || undefined,
        severity: symptomSeverity,
        description: symptomDesc.trim() || undefined,
      };
      if (editingSymptomId) {
        return clinicalApi.updateEncounterSymptom(activeEncounterId, editingSymptomId, payload);
      }
      return clinicalApi.createEncounterSymptom(activeEncounterId, payload, generateUuid());
    },
    onSuccess: () => {
      setEditingSymptomId(null);
      setSymptomName('');
      setSymptomDuration('');
      setSymptomSeverity('MODERATE');
      setSymptomDesc('');
      markSaved();
      void queryClient.invalidateQueries({
        queryKey: ['clinical', 'encounter-symptoms', activeEncounterId],
      });
    },
    onError: (err) => {
      setFormError(err instanceof ApiError ? err.message : 'Không thể lưu triệu chứng.');
    },
  });

  const saveFindingMutation = useMutation({
    mutationFn: () => {
      const payload = {
        findingArea: findingArea.trim(),
        findingSummary: findingSummary.trim(),
        vitalSigns: vitalSigns.trim() || undefined,
      };
      if (editingFindingId) {
        return clinicalApi.updateEncounterFinding(activeEncounterId, editingFindingId, payload);
      }
      return clinicalApi.createEncounterFinding(activeEncounterId, payload, generateUuid());
    },
    onSuccess: () => {
      setEditingFindingId(null);
      setFindingArea('');
      setFindingSummary('');
      setVitalSigns('');
      markSaved();
      void queryClient.invalidateQueries({
        queryKey: ['clinical', 'encounter-findings', activeEncounterId],
      });
    },
    onError: (err) => {
      setFormError(err instanceof ApiError ? err.message : 'Không thể lưu khám lâm sàng.');
    },
  });

  const saveDiagnosisMutation = useMutation({
    mutationFn: () => {
      const payload = {
        diagnosisCode: diagnosisCode.trim() || undefined,
        diagnosisName: diagnosisName.trim(),
        diagnosisKind,
        notes: diagnosisNotes.trim() || undefined,
      };
      if (editingDiagnosisId) {
        return clinicalApi.updateEncounterDiagnosis(activeEncounterId, editingDiagnosisId, payload);
      }
      return clinicalApi.createEncounterDiagnosis(activeEncounterId, payload, generateUuid());
    },
    onSuccess: () => {
      setEditingDiagnosisId(null);
      setDiagnosisCode('');
      setDiagnosisName('');
      setDiagnosisKind('PRIMARY');
      setDiagnosisNotes('');
      markSaved();
      void queryClient.invalidateQueries({
        queryKey: ['clinical', 'encounter-diagnoses', activeEncounterId],
      });
    },
    onError: (err) => {
      setFormError(err instanceof ApiError ? err.message : 'Không thể lưu chẩn đoán.');
    },
  });

  const saveNoteMutation = useMutation({
    mutationFn: () => {
      const payload = {
        noteType,
        content: noteContent.trim(),
      };
      if (editingNoteId) {
        return clinicalApi.updateEncounterNote(activeEncounterId, editingNoteId, payload);
      }
      return clinicalApi.createEncounterNote(activeEncounterId, payload, generateUuid());
    },
    onSuccess: () => {
      setEditingNoteId(null);
      setNoteType('CLINICAL');
      setNoteContent('');
      markSaved();
      void queryClient.invalidateQueries({
        queryKey: ['clinical', 'encounter-notes', activeEncounterId],
      });
    },
    onError: (err) => {
      setFormError(err instanceof ApiError ? err.message : 'Không thể lưu ghi chú.');
    },
  });

  const handleSummarySubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!summaryText.trim() && !chiefComplaint.trim()) {
      setFormError('Vui lòng nhập lý do khám hoặc tóm tắt lần khám.');
      return;
    }
    updateSummaryMutation.mutate();
  };

  const handleSymptomSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!symptomName.trim()) {
      setFormError('Tên triệu chứng là bắt buộc.');
      return;
    }
    saveSymptomMutation.mutate();
  };

  const handleFindingSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!findingArea.trim() || !findingSummary.trim()) {
      setFormError('Vùng khám và kết quả khám lâm sàng là bắt buộc.');
      return;
    }
    saveFindingMutation.mutate();
  };

  const handleDiagnosisSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!diagnosisName.trim()) {
      setFormError('Tên chẩn đoán là bắt buộc.');
      return;
    }
    saveDiagnosisMutation.mutate();
  };

  const handleNoteSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!noteContent.trim()) {
      setFormError('Nội dung ghi chú không được để trống.');
      return;
    }
    saveNoteMutation.mutate();
  };

  const editSymptom = (item: EncounterSymptom) => {
    setEditingSymptomId(item.symptomId);
    setSymptomName(item.symptomName);
    setSymptomDuration(item.durationText ?? '');
    setSymptomSeverity(item.severity ?? 'MODERATE');
    setSymptomDesc(item.description ?? '');
    markDirty();
  };

  const editFinding = (item: EncounterFinding) => {
    setEditingFindingId(item.findingId);
    setFindingArea(item.findingArea);
    setFindingSummary(item.findingSummary);
    setVitalSigns(item.vitalSigns ?? '');
    markDirty();
  };

  const editDiagnosis = (item: EncounterDiagnosis) => {
    setEditingDiagnosisId(item.diagnosisId);
    setDiagnosisCode(item.diagnosisCode ?? '');
    setDiagnosisName(item.diagnosisName);
    setDiagnosisKind(item.diagnosisKind);
    setDiagnosisNotes(item.notes ?? '');
    markDirty();
  };

  const editNote = (item: EncounterNote) => {
    setEditingNoteId(item.noteId);
    setNoteType(item.noteType);
    setNoteContent(item.content);
    markDirty();
  };

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  const navItems = user ? getNavItemsForRole(user, location.pathname) : [];
  const patient = patientQuery.data?.data;
  const displayPatientName = patient?.fullName ?? encounter?.patientName ?? 'Bệnh nhân';

  return (
    <StaffShell
      roleLabel={user ? getStaffRoleLabel(user) : 'Bác sĩ'}
      pageTitle="Workspace lần khám"
      navItems={navItems}
      user={user}
      onLogout={handleLogout}
      topbarRight={
        <div className="patient-header-actions">
          <RealtimeConnectionBadge status={realtimeStatus} lastSyncAt={lastSyncAt} />
        </div>
      }
    >
      <PageHeader
        title="Workspace lần khám"
        subtitle="Chỉ bác sĩ được phân công mới truy cập được encounter"
        breadcrumbs={[
          { label: 'Clinical', href: '/doctor/queue' },
          { label: 'Workspace lần khám' },
        ]}
        actions={
          assignedEncounters.length > 0 && (
            <div className="doctor-schedules-doctor-filter">
              <Select
                aria-label="Chọn lần khám được phân công"
                value={activeEncounterId}
                onChange={(e) => {
                  setIsDirty(false);
                  navigate(`/doctor/encounters/${e.target.value}`);
                }}
                options={assignedEncounters.map((enc) => ({
                  value: enc.id,
                  label: `${enc.encounterCode ?? enc.id.slice(0, 8)} • ${enc.patientName ?? 'Bệnh nhân'} (${enc.status})`,
                }))}
              />
            </div>
          )
        }
      />

      {encounterQuery.isLoading && <Skeleton height="220px" />}

      {encounterQuery.isError && (
        <ErrorState
          title="Không thể truy cập lần khám"
          description={
            encounterQuery.error instanceof ApiError
              ? encounterQuery.error.message
              : 'Chỉ bác sĩ được phân công mới có quyền xem hoặc chỉnh sửa encounter này.'
          }
          onRetry={() => void encounterQuery.refetch()}
        />
      )}

      {!activeEncounterId && !encountersQuery.isLoading && (
        <EmptyState
          title="Chưa có lần khám nào được phân công"
          description="Bắt đầu lượt khám từ hàng đợi bác sĩ hoặc tạo encounter mới."
          actionLabel="Tạo lần khám mới"
          onAction={() => createEncounterMutation.mutate('00000000-0000-4000-8000-000000000201')}
        />
      )}

      {encounter && (
        <>
          {/* Encounter Header Card */}
          <section className="patient-panel doctor-encounter-header" aria-label="Thông tin lần khám">
            <div className="reception-patient-cell">
              <span className="reception-avatar reception-avatar--lg">
                {getInitials(displayPatientName)}
              </span>
              <div>
                <h2 className="patient-panel__title">{displayPatientName}</h2>
                <p className="public-card__meta">
                  {encounter.ticketCode ? `Ticket ${encounter.ticketCode} • ` : ''}
                  Encounter {encounter.encounterCode ?? encounter.id.slice(0, 8)}
                </p>
              </div>
            </div>
            <StatusBadge
              label={encounter.status}
              tone={encounter.status === 'PUBLISHED' ? 'success' : 'info'}
            />
          </section>

          {/* 2-pane clinical workspace */}
          <div className="appointments-split">
            {/* Left Pane: Ngữ cảnh bệnh nhân */}
            <aside className="patient-panel" aria-label="Ngữ cảnh bệnh nhân">
              <h3 className="patient-panel__title">Ngữ cảnh bệnh nhân</h3>

              <div className="appointments-detail-meta">
                <div className="reception-kv">
                  <span>Mã bệnh nhân</span>
                  <strong>{patient?.patientCode ?? '—'}</strong>
                </div>
                <div className="reception-kv">
                  <span>Tuổi</span>
                  <strong>{calcAge(patient?.dateOfBirth)}</strong>
                </div>
                <div className="reception-kv">
                  <span>Tiền sử</span>
                  <strong>Chỉ tải theo quyền</strong>
                </div>
              </div>

              <div className="doctor-encounter-turn-box">
                <div className="notifications-pref-heading">Trạng thái lượt</div>
                <StatusBadge
                  label={
                    encounter.status === 'IN_PROGRESS'
                      ? 'Đã bắt đầu khám'
                      : encounter.status === 'PUBLISHED'
                        ? 'Đã công bố'
                        : 'Bản nháp'
                  }
                  tone={encounter.status === 'PUBLISHED' ? 'success' : 'info'}
                />
              </div>
            </aside>

            {/* Right Pane: Thông tin chuyên môn */}
            <section className="patient-panel" aria-label="Thông tin chuyên môn">
              <div className="reception-section-head">
                <h3 className="patient-panel__title">Thông tin chuyên môn</h3>
                <StatusBadge
                  label={saveLabel}
                  tone={isDirty ? 'warning' : 'success'}
                />
              </div>

              <div className="profile-tabs" role="tablist" aria-label="Tabs thông tin chuyên môn">
                {(
                  [
                    { id: 'summary', label: 'Tóm tắt' },
                    { id: 'symptoms', label: 'Triệu chứng' },
                    { id: 'findings', label: 'Khám lâm sàng' },
                    { id: 'diagnoses', label: 'Chẩn đoán' },
                    { id: 'notes', label: 'Ghi chú' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={activeTab === tab.id}
                    className={`profile-tab ${activeTab === tab.id ? 'profile-tab--active' : ''}`}
                    onClick={() => {
                      setActiveTab(tab.id);
                      setFormError(null);
                    }}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              {formError && (
                <div className="auth-card__alert">
                  <Alert tone="danger">{formError}</Alert>
                </div>
              )}

              {/* Tab 1: Tóm tắt */}
              {activeTab === 'summary' && (
                <form className="reception-walkin-form" onSubmit={handleSummarySubmit}>
                  <FormField id="enc-chief-complaint" label="Lý do khám chính">
                    <Input
                      id="enc-chief-complaint"
                      value={chiefComplaint}
                      onChange={(e) => {
                        setChiefComplaint(e.target.value);
                        markDirty();
                      }}
                      placeholder="Nhập lý do đến khám..."
                    />
                  </FormField>
                  <FormField id="enc-summary" label="Tóm tắt diễn tiến & kết luận">
                    <textarea
                      id="enc-summary"
                      className="ui-input doctor-encounter-textarea"
                      rows={4}
                      value={summaryText}
                      onChange={(e) => {
                        setSummaryText(e.target.value);
                        markDirty();
                      }}
                      placeholder="Tóm tắt tình trạng lâm sàng và hướng xử trí..."
                    />
                  </FormField>
                  <div className="reception-verify-actions">
                    <Button type="submit" disabled={updateSummaryMutation.isPending}>
                      Lưu nội dung
                    </Button>
                  </div>
                </form>
              )}

              {/* Tab 2: Triệu chứng */}
              {activeTab === 'symptoms' && (
                <div className="doctor-encounter-tab-stack">
                  <form className="reception-walkin-form" onSubmit={handleSymptomSubmit}>
                    <div className="doctor-encounter-row-2">
                      <FormField id="symptom-name" label="Triệu chứng">
                        <Input
                          id="symptom-name"
                          value={symptomName}
                          onChange={(e) => {
                            setSymptomName(e.target.value);
                            markDirty();
                          }}
                          placeholder="Ví dụ: Đau đầu, sốt nhẹ..."
                        />
                      </FormField>
                      <FormField id="symptom-duration" label="Thời gian xuất hiện">
                        <Input
                          id="symptom-duration"
                          value={symptomDuration}
                          onChange={(e) => {
                            setSymptomDuration(e.target.value);
                            markDirty();
                          }}
                          placeholder="Ví dụ: Khoảng 2 ngày"
                        />
                      </FormField>
                    </div>
                    <FormField id="symptom-severity" label="Mức độ">
                      <Select
                        id="symptom-severity"
                        value={symptomSeverity}
                        onChange={(e) => {
                          setSymptomSeverity(
                            e.target.value as 'MILD' | 'MODERATE' | 'SEVERE',
                          );
                          markDirty();
                        }}
                        options={[
                          { value: 'MILD', label: 'Nhẹ' },
                          { value: 'MODERATE', label: 'Trung bình' },
                          { value: 'SEVERE', label: 'Nặng' },
                        ]}
                      />
                    </FormField>
                    <FormField id="symptom-detail" label="Mô tả chi tiết">
                      <textarea
                        id="symptom-detail"
                        className="ui-input doctor-encounter-textarea"
                        rows={3}
                        value={symptomDesc}
                        onChange={(e) => {
                          setSymptomDesc(e.target.value);
                          markDirty();
                        }}
                        placeholder="Nhập mô tả triệu chứng, mức độ, yếu tố liên quan..."
                      />
                    </FormField>
                    <div className="reception-verify-actions">
                      {editingSymptomId && (
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() => {
                            setEditingSymptomId(null);
                            setSymptomName('');
                            setSymptomDuration('');
                            setSymptomDesc('');
                          }}
                        >
                          Hủy sửa
                        </Button>
                      )}
                      <Button type="submit" disabled={saveSymptomMutation.isPending}>
                        {editingSymptomId ? 'Cập nhật triệu chứng' : 'Lưu nội dung'}
                      </Button>
                    </div>
                  </form>

                  <div className="doctor-leaves-list" aria-label="Danh sách triệu chứng">
                    {(symptomsQuery.data ?? []).map((item) => (
                      <div key={item.symptomId} className="reception-availability-card">
                        <div className="reception-availability-card__top">
                          <strong>{item.symptomName}</strong>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={() => editSymptom(item)}
                          >
                            Sửa
                          </Button>
                        </div>
                        <p className="public-card__meta">
                          {item.durationText ?? 'Chưa rõ thời gian'} · {item.severity ?? 'MODERATE'}
                        </p>
                        {item.description && <p className="public-card__meta">{item.description}</p>}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Tab 3: Khám lâm sàng */}
              {activeTab === 'findings' && (
                <div className="doctor-encounter-tab-stack">
                  <form className="reception-walkin-form" onSubmit={handleFindingSubmit}>
                    <div className="doctor-encounter-row-2">
                      <FormField id="finding-area" label="Cơ quan / Vùng khám">
                        <Input
                          id="finding-area"
                          value={findingArea}
                          onChange={(e) => {
                            setFindingArea(e.target.value);
                            markDirty();
                          }}
                          placeholder="Ví dụ: Tim mạch, Hô hấp..."
                        />
                      </FormField>
                      <FormField id="finding-vitals" label="Sinh hiệu">
                        <Input
                          id="finding-vitals"
                          value={vitalSigns}
                          onChange={(e) => {
                            setVitalSigns(e.target.value);
                            markDirty();
                          }}
                          placeholder="Ví dụ: HA 120/80 mmHg, Mạch 76 l/p"
                        />
                      </FormField>
                    </div>
                    <FormField id="finding-summary" label="Kết quả khám lâm sàng">
                      <textarea
                        id="finding-summary"
                        className="ui-input doctor-encounter-textarea"
                        rows={3}
                        value={findingSummary}
                        onChange={(e) => {
                          setFindingSummary(e.target.value);
                          markDirty();
                        }}
                        placeholder="Ghi nhận kết quả thăm khám thực thể..."
                      />
                    </FormField>
                    <div className="reception-verify-actions">
                      {editingFindingId && (
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() => {
                            setEditingFindingId(null);
                            setFindingArea('');
                            setFindingSummary('');
                            setVitalSigns('');
                          }}
                        >
                          Hủy sửa
                        </Button>
                      )}
                      <Button type="submit" disabled={saveFindingMutation.isPending}>
                        {editingFindingId ? 'Cập nhật khám lâm sàng' : 'Lưu khám lâm sàng'}
                      </Button>
                    </div>
                  </form>

                  <div className="doctor-leaves-list" aria-label="Danh sách khám lâm sàng">
                    {(findingsQuery.data ?? []).map((item) => (
                      <div key={item.findingId} className="reception-availability-card">
                        <div className="reception-availability-card__top">
                          <strong>{item.findingArea}</strong>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={() => editFinding(item)}
                          >
                            Sửa
                          </Button>
                        </div>
                        {item.vitalSigns && <p className="public-card__meta">{item.vitalSigns}</p>}
                        <p className="public-card__meta">{item.findingSummary}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Tab 4: Chẩn đoán */}
              {activeTab === 'diagnoses' && (
                <div className="doctor-encounter-tab-stack">
                  <form className="reception-walkin-form" onSubmit={handleDiagnosisSubmit}>
                    <div className="doctor-encounter-row-2">
                      <FormField id="diag-code" label="Mã ICD-10">
                        <Input
                          id="diag-code"
                          value={diagnosisCode}
                          onChange={(e) => {
                            setDiagnosisCode(e.target.value);
                            markDirty();
                          }}
                          placeholder="Ví dụ: J00, I10..."
                        />
                      </FormField>
                      <FormField id="diag-kind" label="Loại chẩn đoán">
                        <Select
                          id="diag-kind"
                          value={diagnosisKind}
                          onChange={(e) => {
                            setDiagnosisKind(e.target.value as 'PRIMARY' | 'SECONDARY');
                            markDirty();
                          }}
                          options={[
                            { value: 'PRIMARY', label: 'Chẩn đoán chính' },
                            { value: 'SECONDARY', label: 'Chẩn đoán phụ' },
                          ]}
                        />
                      </FormField>
                    </div>
                    <FormField id="diag-name" label="Tên chẩn đoán">
                      <Input
                        id="diag-name"
                        value={diagnosisName}
                        onChange={(e) => {
                          setDiagnosisName(e.target.value);
                          markDirty();
                        }}
                        placeholder="Ví dụ: Viêm mũi họng cấp"
                      />
                    </FormField>
                    <FormField id="diag-notes" label="Ghi chú chẩn đoán">
                      <Input
                        id="diag-notes"
                        value={diagnosisNotes}
                        onChange={(e) => {
                          setDiagnosisNotes(e.target.value);
                          markDirty();
                        }}
                        placeholder="Nhập ghi chú phân biệt hoặc theo dõi..."
                      />
                    </FormField>
                    <div className="reception-verify-actions">
                      {editingDiagnosisId && (
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() => {
                            setEditingDiagnosisId(null);
                            setDiagnosisCode('');
                            setDiagnosisName('');
                            setDiagnosisNotes('');
                          }}
                        >
                          Hủy sửa
                        </Button>
                      )}
                      <Button type="submit" disabled={saveDiagnosisMutation.isPending}>
                        {editingDiagnosisId ? 'Cập nhật chẩn đoán' : 'Lưu chẩn đoán'}
                      </Button>
                    </div>
                  </form>

                  <div className="doctor-leaves-list" aria-label="Danh sách chẩn đoán">
                    {(diagnosesQuery.data ?? []).map((item) => (
                      <div key={item.diagnosisId} className="reception-availability-card">
                        <div className="reception-availability-card__top">
                          <strong>
                            {item.diagnosisCode ? `[${item.diagnosisCode}] ` : ''}
                            {item.diagnosisName}
                          </strong>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={() => editDiagnosis(item)}
                          >
                            Sửa
                          </Button>
                        </div>
                        <p className="public-card__meta">
                          {item.diagnosisKind === 'PRIMARY' ? 'Chẩn đoán chính' : 'Chẩn đoán phụ'}
                          {item.notes ? ` · ${item.notes}` : ''}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Tab 5: Ghi chú */}
              {activeTab === 'notes' && (
                <div className="doctor-encounter-tab-stack">
                  <form className="reception-walkin-form" onSubmit={handleNoteSubmit}>
                    <FormField id="note-type" label="Loại ghi chú">
                      <Select
                        id="note-type"
                        value={noteType}
                        onChange={(e) => {
                          setNoteType(
                            e.target.value as 'CLINICAL' | 'PROGRESS' | 'COUNSELING',
                          );
                          markDirty();
                        }}
                        options={[
                          { value: 'CLINICAL', label: 'Ghi chú lâm sàng' },
                          { value: 'PROGRESS', label: 'Diễn tiến bệnh' },
                          { value: 'COUNSELING', label: 'Tư vấn bệnh nhân' },
                        ]}
                      />
                    </FormField>
                    <FormField id="note-content" label="Nội dung ghi chú">
                      <textarea
                        id="note-content"
                        className="ui-input doctor-encounter-textarea"
                        rows={4}
                        value={noteContent}
                        onChange={(e) => {
                          setNoteContent(e.target.value);
                          markDirty();
                        }}
                        placeholder="Nhập ghi chú chuyên môn..."
                      />
                    </FormField>
                    <div className="reception-verify-actions">
                      {editingNoteId && (
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() => {
                            setEditingNoteId(null);
                            setNoteContent('');
                          }}
                        >
                          Hủy sửa
                        </Button>
                      )}
                      <Button type="submit" disabled={saveNoteMutation.isPending}>
                        {editingNoteId ? 'Cập nhật ghi chú' : 'Lưu ghi chú'}
                      </Button>
                    </div>
                  </form>

                  <div className="doctor-leaves-list" aria-label="Danh sách ghi chú">
                    {(notesQuery.data ?? []).map((item) => (
                      <div key={item.noteId} className="reception-availability-card">
                        <div className="reception-availability-card__top">
                          <strong>{item.noteType}</strong>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={() => editNote(item)}
                          >
                            Sửa
                          </Button>
                        </div>
                        <p className="public-card__meta">{item.content}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>
          </div>
        </>
      )}

      {/* Unsaved changes confirmation modal */}
      <Modal
        open={blocker.state === 'blocked'}
        onClose={() => blocker.reset?.()}
        title="Bạn có thay đổi chưa lưu"
      >
        <div className="reception-modal-form">
          <Alert tone="warning">
            Thông tin lần khám đang nhập chưa được lưu. Nếu rời trang, thay đổi sẽ bị mất.
          </Alert>
          <div className="reception-verify-actions">
            <Button type="button" variant="outline" onClick={() => blocker.reset?.()}>
              Ở lại trang
            </Button>
            <Button type="button" variant="danger" onClick={() => blocker.proceed?.()}>
              Rời trang
            </Button>
          </div>
        </div>
      </Modal>
    </StaffShell>
  );
}
