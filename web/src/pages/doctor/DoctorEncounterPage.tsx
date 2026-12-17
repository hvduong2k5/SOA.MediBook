import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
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
  EncounterSectionCard,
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
import './DoctorEncounterPage.css';

type WorkspaceTab = 'summary' | 'symptoms' | 'findings' | 'diagnoses' | 'notes';
type WorkspaceFilter = 'all' | WorkspaceTab;

const WORKSPACE_CHIPS: { id: WorkspaceFilter; label: string; sectionId?: string }[] = [
  { id: 'all', label: 'Tất cả' },
  { id: 'summary', label: 'Lý do đến khám', sectionId: 'enc-section-summary' },
  { id: 'symptoms', label: 'Triệu chứng', sectionId: 'enc-section-symptoms' },
  { id: 'findings', label: 'Khám lâm sàng (Findings)', sectionId: 'enc-section-findings' },
  { id: 'diagnoses', label: 'Chẩn đoán (Diagnosis)', sectionId: 'enc-section-diagnoses' },
  { id: 'notes', label: 'Ghi chú (Notes)', sectionId: 'enc-section-notes' },
];

interface VitalSignParts {
  pulse: string;
  bloodPressure: string;
  temperature: string;
  spo2: string;
  remainder: string;
}

/** Split the free-text `vitalSigns` contract field into the four vital cells. */
function parseVitalSigns(text: string): VitalSignParts {
  let rest = text;
  const extract = (pattern: RegExp): string => {
    const match = rest.match(pattern);
    if (!match?.[1]) return '';
    rest = rest.replace(match[0], ' ');
    return match[1].trim();
  };
  const bloodPressure = extract(/(?:HA|Huyết áp)\s*:?\s*(\d{2,3}\s*\/\s*\d{2,3})(?:\s*mmHg)?/i);
  const pulse = extract(/Mạch\s*:?\s*(\d{2,3}(?:\s*-\s*\d{2,3})?)(?:\s*l\/p)?/i);
  const temperature = extract(/Nhiệt độ\s*:?\s*(\d{2}(?:[.,]\d)?)(?:\s*°?C)?/i);
  const spo2 = extract(/SpO2\s*:?\s*(\d{2,3})(?:\s*%)?/i);
  return {
    pulse,
    bloodPressure,
    temperature,
    spo2,
    remainder: rest.replace(/[,;]+/g, ' ').replace(/\s+/g, ' ').trim(),
  };
}

/** Recompose the four vital cells back into the free-text contract field. */
function composeVitalSigns(parts: VitalSignParts): string {
  const segments: string[] = [];
  if (parts.bloodPressure.trim()) segments.push(`HA ${parts.bloodPressure.trim()} mmHg`);
  if (parts.pulse.trim()) segments.push(`Mạch ${parts.pulse.trim()} l/p`);
  if (parts.temperature.trim()) segments.push(`Nhiệt độ ${parts.temperature.trim()}°C`);
  if (parts.spo2.trim()) segments.push(`SpO2 ${parts.spo2.trim()}%`);
  if (parts.remainder.trim()) segments.push(parts.remainder.trim());
  return segments.join(', ');
}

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

/** UI severity label -> Clinical wire severity (integer 1–10, CreateSymptomDto). */
const SYMPTOM_SEVERITY_WIRE: Record<'MILD' | 'MODERATE' | 'SEVERE', number> = {
  MILD: 3,
  MODERATE: 5,
  SEVERE: 8,
};

/** Parse the free-text duration into an ISO date-time when the doctor typed a date; otherwise null. */
function parseDurationToOnsetAt(durationText: string): string | null {
  const trimmed = durationText.trim();
  if (!/^\d{4}-\d{2}-\d{2}([T ].*)?$/.test(trimmed)) return null;
  const date = new Date(trimmed);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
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

  const [activeFilter, setActiveFilter] = useState<WorkspaceFilter>('all');
  const [saveLabel, setSaveLabel] = useState('Đã lưu');
  const [isDirty, setIsDirty] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Summary form
  const [chiefComplaint, setChiefComplaint] = useState('');
  const [summaryText, setSummaryText] = useState('');
  // The clinical summary is persisted as a CLINICAL note (UpdateEncounterDto
  // has no summary field); track the note created this session so repeat
  // saves update it instead of duplicating.
  const [summaryNoteId, setSummaryNoteId] = useState<string | null>(null);
  const hydratedEncounterRef = useRef<string | null>(null);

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
  const [vitalPulse, setVitalPulse] = useState('');
  const [vitalBloodPressure, setVitalBloodPressure] = useState('');
  const [vitalTemperature, setVitalTemperature] = useState('');
  const [vitalSpo2, setVitalSpo2] = useState('');
  const [vitalRemainder, setVitalRemainder] = useState('');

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
    assignedEncounters.find((e) => e.status === 'COMPLETED')?.id ??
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
    // Hydrate the summary form once per encounter. Refetching after a save
    // must not clobber what the doctor just typed (on the real API the
    // encounter DTO has no summary text — it lives in the CLINICAL note).
    if (encounter && hydratedEncounterRef.current !== encounter.id) {
      hydratedEncounterRef.current = encounter.id;
      setChiefComplaint(encounter.chiefComplaint ?? '');
      setSummaryText(encounter.summary ?? '');
      setSummaryNoteId(null);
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

  const applyVitalParts = (parts: VitalSignParts) => {
    setVitalPulse(parts.pulse);
    setVitalBloodPressure(parts.bloodPressure);
    setVitalTemperature(parts.temperature);
    setVitalSpo2(parts.spo2);
    setVitalRemainder(parts.remainder);
  };

  const clearVitalParts = () => {
    applyVitalParts({ pulse: '', bloodPressure: '', temperature: '', spo2: '', remainder: '' });
  };

  const updateSummaryMutation = useMutation({
    mutationFn: async () => {
      const complaint = chiefComplaint.trim();
      const summary = summaryText.trim();
      // UpdateEncounterDto (contract PatchMedicalEncountersRequest) accepts
      // only chiefComplaint/status/expectedVersion/reason — sending `summary`
      // fails forbidNonWhitelisted with 422. Persist the clinical summary as
      // a CLINICAL note instead: the complete-encounter guard accepts a
      // chief complaint OR >= 1 clinical note, so the publish checklist's
      // "summary" item passes either way.
      if (complaint) {
        await clinicalApi.updateEncounter(activeEncounterId, { chiefComplaint: complaint });
      }
      if (summary) {
        if (summaryNoteId) {
          await clinicalApi.updateEncounterNote(activeEncounterId, summaryNoteId, {
            noteType: 'CLINICAL',
            content: summary,
          });
        } else {
          const created = await clinicalApi.createEncounterNote(
            activeEncounterId,
            { noteType: 'CLINICAL', content: summary },
            generateUuid(),
          );
          if (created?.noteId) setSummaryNoteId(created.noteId);
        }
      }
    },
    onSuccess: () => {
      markSaved();
      void queryClient.invalidateQueries({ queryKey: ['clinical', 'encounter', activeEncounterId] });
      void queryClient.invalidateQueries({
        queryKey: ['clinical', 'encounter-notes', activeEncounterId],
      });
    },
    onError: (err) => {
      setFormError(err instanceof ApiError ? err.message : 'Không thể lưu tóm tắt lần khám.');
    },
  });

  const saveSymptomMutation = useMutation({
    mutationFn: () => {
      // CreateSymptomDto wire shape: onsetAt (ISO date-time) + severity as an
      // integer 1–10. There is no durationText field and severity is not the
      // MILD/MODERATE/SEVERE label — sending either fails with 422. A
      // free-text duration that is not a date round-trips in the description
      // as a `Thời gian: …` line (parsed back by toSymptomView).
      const duration = symptomDuration.trim();
      const onsetAt = parseDurationToOnsetAt(duration);
      const descriptionParts = [symptomDesc.trim()];
      if (duration && !onsetAt) descriptionParts.push(`Thời gian: ${duration}`);
      const description = descriptionParts.filter(Boolean).join('\n');
      const payload = {
        symptomName: symptomName.trim(),
        onsetAt: onsetAt ?? undefined,
        severity: SYMPTOM_SEVERITY_WIRE[symptomSeverity],
        description: description || undefined,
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
      // CreateFindingDto wire shape: bodySystem / findingName (required) /
      // findingValue / notes. Map the exam area onto bodySystem + findingName,
      // the free-text result onto notes (unbounded), and the composed vital
      // signs onto findingValue; toFindingView maps them back for display.
      const area = findingArea.trim();
      const payload = {
        bodySystem: area || undefined,
        findingName: area.slice(0, 200),
        findingValue:
          composeVitalSigns({
            pulse: vitalPulse,
            bloodPressure: vitalBloodPressure,
            temperature: vitalTemperature,
            spo2: vitalSpo2,
            remainder: vitalRemainder,
          }) || undefined,
        notes: findingSummary.trim() || undefined,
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
      clearVitalParts();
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

  const submitSummary = (): boolean => {
    if (!summaryText.trim() && !chiefComplaint.trim()) {
      setFormError('Vui lòng nhập lý do khám hoặc tóm tắt lần khám.');
      return false;
    }
    updateSummaryMutation.mutate();
    return true;
  };

  const handleSummarySubmit = (e: FormEvent) => {
    e.preventDefault();
    submitSummary();
  };

  // Footer "Lưu nháp": persist the encounter-level draft (chief complaint + summary).
  const handleSaveDraft = () => {
    submitSummary();
  };

  // Footer "Lưu thông tin khám": save every section that currently has content,
  // in order, reusing the same per-section mutations/validation as the forms.
  const handleSaveAll = async () => {
    setFormError(null);
    try {
      if (chiefComplaint.trim() || summaryText.trim()) {
        await updateSummaryMutation.mutateAsync();
      }
      if (editingSymptomId || symptomName.trim()) {
        if (!symptomName.trim()) {
          setFormError('Tên triệu chứng là bắt buộc.');
          return;
        }
        await saveSymptomMutation.mutateAsync();
      }
      if (editingFindingId || findingArea.trim() || findingSummary.trim()) {
        if (!findingArea.trim() || !findingSummary.trim()) {
          setFormError('Vùng khám và kết quả khám lâm sàng là bắt buộc.');
          return;
        }
        await saveFindingMutation.mutateAsync();
      }
      if (editingDiagnosisId || diagnosisName.trim()) {
        if (!diagnosisName.trim()) {
          setFormError('Tên chẩn đoán là bắt buộc.');
          return;
        }
        await saveDiagnosisMutation.mutateAsync();
      }
      if (editingNoteId || noteContent.trim()) {
        if (!noteContent.trim()) {
          setFormError('Nội dung ghi chú không được để trống.');
          return;
        }
        await saveNoteMutation.mutateAsync();
      }
    } catch {
      // Each mutation's onError already surfaces its message via formError.
    }
  };

  const selectFilter = (filter: WorkspaceFilter, sectionId?: string) => {
    setActiveFilter(filter);
    setFormError(null);
    if (!sectionId) return;
    requestAnimationFrame(() => {
      const target = document.getElementById(sectionId);
      if (typeof target?.scrollIntoView === 'function') {
        target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    });
  };

  const startNewSymptom = () => {
    if (editingSymptomId) {
      setEditingSymptomId(null);
      setSymptomName('');
      setSymptomDuration('');
      setSymptomDesc('');
    }
    document.getElementById('symptom-name')?.focus();
  };

  const startNewFinding = () => {
    if (editingFindingId) {
      setEditingFindingId(null);
      setFindingArea('');
      setFindingSummary('');
      clearVitalParts();
    }
    document.getElementById('finding-area')?.focus();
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
    applyVitalParts(parseVitalSigns(item.vitalSigns ?? ''));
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
  const showAllSections = activeFilter === 'all';
  const isSectionVisible = (tab: WorkspaceTab) => showAllSections || activeFilter === tab;
  const isAnySavePending =
    updateSummaryMutation.isPending ||
    saveSymptomMutation.isPending ||
    saveFindingMutation.isPending ||
    saveDiagnosisMutation.isPending ||
    saveNoteMutation.isPending;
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
          description="Encounter được tạo từ lượt khám ở hàng đợi: gọi lượt, bấm Bắt đầu khám để hệ thống tạo hồ sơ lần khám."
          actionLabel="Đến hàng đợi để bắt đầu lượt khám"
          onAction={() => navigate('/doctor/queue')}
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
          <div className="appointments-split doctor-encounter-layout">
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

              <div
                className="doctor-encounter-chips"
                role="group"
                aria-label="Lọc phần thông tin chuyên môn"
              >
                {WORKSPACE_CHIPS.map((chip) => (
                  <button
                    key={chip.id}
                    type="button"
                    aria-pressed={activeFilter === chip.id}
                    className={`doctor-encounter-chip ${activeFilter === chip.id ? 'doctor-encounter-chip--active' : ''}`.trim()}
                    onClick={() => selectFilter(chip.id, chip.sectionId)}
                  >
                    {chip.label}
                  </button>
                ))}
              </div>

              {formError && (
                <div className="auth-card__alert">
                  <Alert tone="danger">{formError}</Alert>
                </div>
              )}

              <div className="doctor-encounter-stack">
              {/* Section: Lý do đến khám */}
              {isSectionVisible('summary') && (
                <EncounterSectionCard id="enc-section-summary" title="Lý do đến khám">
                  <form className="reception-walkin-form" onSubmit={handleSummarySubmit}>
                    <FormField id="enc-chief-complaint" label="Lý do đến khám">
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
                    <FormField id="enc-summary" label="Tóm tắt lâm sàng">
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
                        Lưu tóm tắt
                      </Button>
                    </div>
                  </form>
                </EncounterSectionCard>
              )}

              {/* Section: Triệu chứng */}
              {isSectionVisible('symptoms') && (
                <EncounterSectionCard
                  id="enc-section-symptoms"
                  title="Triệu chứng (Symptoms)"
                  action={
                    <Button type="button" variant="outline" size="sm" onClick={startNewSymptom}>
                      + Thêm triệu chứng
                    </Button>
                  }
                  isListLoading={symptomsQuery.isLoading}
                  hasListError={symptomsQuery.isError}
                  listErrorText="Không thể tải danh sách triệu chứng."
                  onListRetry={() => void symptomsQuery.refetch()}
                  isListEmpty={(symptomsQuery.data ?? []).length === 0}
                  emptyText="Chưa có triệu chứng nào."
                  listLabel="Danh sách triệu chứng"
                  listChildren={(symptomsQuery.data ?? []).map((item) => (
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
                >
                  <form className="reception-walkin-form" onSubmit={handleSymptomSubmit}>
                    <div className="doctor-encounter-row-2">
                      <FormField id="symptom-name" label="Tên triệu chứng">
                        <Input
                          id="symptom-name"
                          value={symptomName}
                          onChange={(e) => {
                            setSymptomName(e.target.value);
                            markDirty();
                          }}
                          placeholder="Nhập tên triệu chứng..."
                        />
                      </FormField>
                      <FormField id="symptom-duration" label="Thời gian">
                        <Input
                          id="symptom-duration"
                          value={symptomDuration}
                          onChange={(e) => {
                            setSymptomDuration(e.target.value);
                            markDirty();
                          }}
                          placeholder="Nhập thời gian xuất hiện..."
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
                    <FormField id="symptom-detail" label="Mô tả">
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
                </EncounterSectionCard>
              )}

              {/* Section: Khám lâm sàng */}
              {isSectionVisible('findings') && (
                <EncounterSectionCard
                  id="enc-section-findings"
                  title="Khám lâm sàng (Findings)"
                  action={
                    <Button type="button" variant="outline" size="sm" onClick={startNewFinding}>
                      + Thêm kết quả khám
                    </Button>
                  }
                  isListLoading={findingsQuery.isLoading}
                  hasListError={findingsQuery.isError}
                  listErrorText="Không thể tải danh sách khám lâm sàng."
                  onListRetry={() => void findingsQuery.refetch()}
                  isListEmpty={(findingsQuery.data ?? []).length === 0}
                  emptyText="Chưa có kết quả khám nào."
                  listLabel="Danh sách khám lâm sàng"
                  listChildren={(findingsQuery.data ?? []).map((item) => (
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
                >
                  <form className="reception-walkin-form" onSubmit={handleFindingSubmit}>
                    <FormField id="finding-area" label="Cơ quan / Vùng khám">
                      <Input
                        id="finding-area"
                        value={findingArea}
                        onChange={(e) => {
                          setFindingArea(e.target.value);
                          markDirty();
                        }}
                        placeholder="Nhập cơ quan hoặc vùng khám..."
                      />
                    </FormField>
                    <div className="doctor-encounter-vitals">
                      <FormField id="finding-pulse" label="Mạch">
                        <Input
                          id="finding-pulse"
                          value={vitalPulse}
                          onChange={(e) => {
                            setVitalPulse(e.target.value);
                            markDirty();
                          }}
                          placeholder="Nhập"
                        />
                      </FormField>
                      <FormField id="finding-blood-pressure" label="Huyết áp">
                        <Input
                          id="finding-blood-pressure"
                          value={vitalBloodPressure}
                          onChange={(e) => {
                            setVitalBloodPressure(e.target.value);
                            markDirty();
                          }}
                          placeholder="Nhập"
                        />
                      </FormField>
                      <FormField id="finding-temperature" label="Nhiệt độ">
                        <Input
                          id="finding-temperature"
                          value={vitalTemperature}
                          onChange={(e) => {
                            setVitalTemperature(e.target.value);
                            markDirty();
                          }}
                          placeholder="Nhập"
                        />
                      </FormField>
                      <FormField id="finding-spo2" label="SpO2">
                        <Input
                          id="finding-spo2"
                          value={vitalSpo2}
                          onChange={(e) => {
                            setVitalSpo2(e.target.value);
                            markDirty();
                          }}
                          placeholder="Nhập"
                        />
                      </FormField>
                    </div>
                    <FormField id="finding-summary" label="Kết quả khám thực thể">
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
                            clearVitalParts();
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
                </EncounterSectionCard>
              )}

              {/* Section: Chẩn đoán và ghi chú */}
              {(isSectionVisible('diagnoses') || isSectionVisible('notes')) && (
                <section
                  id="enc-section-diagnoses"
                  className="doctor-encounter-section"
                  aria-label="Chẩn đoán và ghi chú"
                >
                  <h4 className="doctor-encounter-section__title">Chẩn đoán và ghi chú</h4>
                  <div className="doctor-encounter-group-body">
                    {isSectionVisible('diagnoses') && (
                      <EncounterSectionCard
                        isListLoading={diagnosesQuery.isLoading}
                        hasListError={diagnosesQuery.isError}
                        listErrorText="Không thể tải danh sách chẩn đoán."
                        onListRetry={() => void diagnosesQuery.refetch()}
                        isListEmpty={(diagnosesQuery.data ?? []).length === 0}
                        emptyText="Chưa có chẩn đoán nào."
                        listLabel="Danh sách chẩn đoán"
                        listChildren={(diagnosesQuery.data ?? []).map((item) => (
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
                      >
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
                                placeholder="Nhập mã ICD-10..."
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
                              placeholder="Nhập tên chẩn đoán..."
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
                      </EncounterSectionCard>
                    )}

                    {isSectionVisible('notes') && (
                      <EncounterSectionCard
                        id="enc-section-notes"
                        isListLoading={notesQuery.isLoading}
                        hasListError={notesQuery.isError}
                        listErrorText="Không thể tải danh sách ghi chú."
                        onListRetry={() => void notesQuery.refetch()}
                        isListEmpty={(notesQuery.data ?? []).length === 0}
                        emptyText="Chưa có ghi chú nào."
                        listLabel="Danh sách ghi chú"
                        listChildren={(notesQuery.data ?? []).map((item) => (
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
                      >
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
                          <FormField
                            id="note-content"
                            label="Nhận xét chuyên môn & Ghi chú (Notes)"
                          >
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
                      </EncounterSectionCard>
                    )}
                  </div>
                </section>
              )}
              </div>

              <div className="doctor-encounter-footer">
                <Button
                  type="button"
                  variant="outline"
                  onClick={handleSaveDraft}
                  disabled={isAnySavePending}
                >
                  Lưu nháp
                </Button>
                <Button
                  type="button"
                  onClick={() => void handleSaveAll()}
                  disabled={isAnySavePending}
                >
                  Lưu thông tin khám
                </Button>
              </div>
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
