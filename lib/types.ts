export const OFFICIAL_TIME_IN = "06:00";

export type AttendanceStatus = "on_time" | "late";

export type AttendanceRow = {
  id: string;
  student_id: string;
  attendance_date: string;
  recorded_at: string;
  applied_cutoff: string;
  status: AttendanceStatus;
  minutes_late: number | null;
  is_excused: boolean;
  excuse_reason: string | null;
  excused_by: string | null;
  excused_at: string | null;
  voided_at: string | null;
  voided_by: string | null;
};

export type StudentSummary = {
  id: string;
  first_name: string;
  middle_name?: string | null;
  last_name: string;
};

export type StudentRecord = {
  id: string;
  first_name: string;
  middle_name: string | null;
  last_name: string;
  is_active: boolean;
};

export type StudentSearchResult = {
  student_id: string;
  first_name: string;
  middle_name: string | null;
  last_name: string;
  grade_level: string | null;
  section_name: string | null;
};

export type StudentWithSection = StudentRecord & {
  section_id: string | null;
  grade_level: string | null;
  section_name: string | null;
};

export type SectionRecord = {
  id: string;
  grade_level: string;
  section_name: string;
  school_year: string;
  is_active: boolean;
};

export type EnrollmentRecord = {
  id: string;
  student_id: string;
  section_id: string;
  start_date: string;
  end_date: string | null;
  is_active: boolean;
  sections?:
    | {
        grade_level: string;
        section_name: string;
        school_year: string;
      }[]
    | {
        grade_level: string;
        section_name: string;
        school_year: string;
      }
    | null;
};

export type StudentTardinessRow = {
  student_id: string;
  first_name: string;
  last_name: string;
  current_grade_level: string | null;
  current_section: string | null;
  late_count: number;
  late_count_nonexcused: number;
  total_minutes_late: number;
  total_minutes_nonexcused: number;
  avg_minutes_late: number;
  last_late_date: string | null;
};

export type SectionTardinessRow = {
  grade_level: string;
  section_name: string;
  school_year: string | null;
  student_count: number;
  late_count: number;
  total_minutes_late: number;
};

export type DailyLateCountRow = {
  attendance_date: string;
  late_count: number;
  total_minutes_late: number;
};

export type WeeklyTrendRow = {
  student_id: string;
  first_name: string;
  last_name: string;
  section_id: string | null;
  grade_level: string | null;
  section_name: string | null;
  week_start: string;
  late_count: number;
  total_minutes_late: number;
};

export type FlaggedStudentRow = StudentTardinessRow & {
  threshold_reached: boolean;
  increasing_trend: boolean;
  alert_reason: "threshold" | "trend" | "threshold_and_trend";
};

export type DashboardTotals = {
  total_late_records: number;
  students_monitored: number;
  total_minutes_late: number;
  students_flagged: number;
};

export type AlertRule = {
  id: string;
  rule_name: string;
  rule_type: string | null;
  late_threshold: number | null;
  trend_window_weeks: number | null;
  is_active: boolean;
};

export type TardinessAlertRow = {
  id: string;
  student_id: string;
  section_id: string | null;
  rule_id: string;
  status: string;
  late_count: number;
  period_start: string | null;
  period_end: string | null;
  created_at: string;
  reviewed_by: string | null;
  reviewed_at: string | null;
  resolution_notes: string | null;
  students:
    | {
        first_name: string;
        last_name: string;
      }
    | null;
  sections:
    | {
        grade_level: string;
        section_name: string;
      }
    | null;
  alert_rules:
    | {
        rule_name: string;
      }
    | null;
};

export type AuditLogRow = {
  id: string;
  entity_type: string;
  entity_id: string;
  action: string;
  old_values: Record<string, unknown> | null;
  new_values: Record<string, unknown> | null;
  reason: string | null;
  performed_by: string | null;
  performed_at: string;
  profiles: { full_name: string | null } | null;
};

export function middleInitialOf(value: string | null | undefined): string {
  const trimmed = value?.trim();
  if (!trimmed) return "";
  return trimmed.charAt(0).toUpperCase();
}

export function formatMiddleInitial(value: string | null | undefined): string {
  const initial = middleInitialOf(value);
  return initial ? `${initial}.` : "";
}

export function formatStudentName(student: {
  first_name: string;
  middle_name?: string | null;
  last_name: string;
}): string {
  return [
    student.first_name,
    formatMiddleInitial(student.middle_name),
    student.last_name,
  ]
    .filter(Boolean)
    .join(" ");
}

export function formatStudentLastFirst(student: {
  first_name: string;
  last_name: string;
}): string {
  return [student.last_name, student.first_name].filter(Boolean).join(", ");
}

export function formatPhtTime(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("en-PH", {
    timeZone: "Asia/Manila",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}

export function todayPht(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Manila" });
}

export function nowLocalInputValue(): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(new Date());
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "00";
  return `${get("year")}-${get("month")}-${get("day")}T${get("hour")}:${get("minute")}`;
}

// Converts any ISO timestamp to a `datetime-local` value in PHT (+08:00).
// PostgREST returns timestamptz in UTC, so slicing the raw string would
// prefill a control with the wrong (UTC) time.
export function phtInputValue(iso: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(new Date(iso));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "00";
  return `${get("year")}-${get("month")}-${get("day")}T${get("hour")}:${get("minute")}`;
}

export function computeMinutesLate(
  recordedAt: string,
  attendanceDate: string,
): number {
  const timeIn = new Date(`${attendanceDate}T${OFFICIAL_TIME_IN}:00+08:00`);
  const diffMs = new Date(recordedAt).getTime() - timeIn.getTime();
  if (Number.isNaN(diffMs)) return 0;
  return Math.max(0, Math.floor(diffMs / 60000));
}

export function formatMinutes(total: number): string {
  const safe = Math.max(0, Math.round(total));
  const hours = Math.floor(safe / 60);
  const minutes = safe % 60;
  return hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m`;
}