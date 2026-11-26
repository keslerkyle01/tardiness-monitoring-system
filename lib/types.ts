export type AttendanceStatus = "on_time" | "late";

export type AttendanceRow = {
  id: string;
  student_id: string;
  attendance_date: string;
  recorded_at: string;
  applied_cutoff: string;
  status: AttendanceStatus;
  is_excused: boolean;
  excuse_reason: string | null;
  excused_by: string | null;
  excused_at: string | null;
  voided_at: string | null;
  voided_by: string | null;
  void_reason: string | null;
};

export type StudentSummary = {
  id: string;
  school_id: string;
  first_name: string;
  last_name: string;
};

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