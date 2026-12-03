"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { createClient } from "@/lib/supabase/client";
import {
  addDays,
  addMonths,
  monthStart,
  periodRange,
  shortDate,
  weekStart,
  type Period,
} from "@/lib/period";
import type {
  EnrollmentRecord,
  SectionRecord,
  StudentRecord,
  StudentWithSection,
} from "@/lib/types";
import { formatMinutes, formatStudentLastFirst, todayPht } from "@/lib/types";

type AttendanceLite = {
  student_id: string;
  attendance_date: string;
  minutes_late: number | null;
  is_excused: boolean;
  voided_at: string | null;
  section_id: string | null;
};

type StudentStat = {
  student: StudentWithSection;
  lateCount: number;
  totalMinutes: number;
};

type ArrivalView = "daily" | "weekly" | "monthly";

const SELECT_CLASS =
  "mt-1.5 block w-full rounded-xl border border-slate-200 bg-white/90 px-3 py-2 text-sm text-slate-800 shadow-sm outline-none transition focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20";

const PANEL_CLASS =
  "overflow-hidden rounded-2xl border border-white/70 bg-white/85 shadow-xl shadow-blue-950/5";

function ChartShell({ children }: { children: ReactNode }) {
  return (
    <div className="relative mt-4 rounded-xl border border-slate-200/70 bg-gradient-to-b from-slate-50/80 to-white/40 p-3">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-3 bottom-6 top-6 flex flex-col justify-between"
      >
        {[0, 1, 2, 3].map((line) => (
          <span
            key={line}
            className="border-t border-dashed border-slate-200/80"
          />
        ))}
      </div>
      <div className="relative">{children}</div>
    </div>
  );
}

function BarChart({ data }: { data: { label: string; value: number }[] }) {
  const max = Math.max(1, ...data.map((item) => item.value));
  const peak = Math.max(...data.map((item) => item.value), 0);

  if (data.length === 0) {
    return (
      <div className="flex h-44 flex-col items-center justify-center gap-2 text-center">
        <span className="flex h-10 w-10 items-center justify-center rounded-full bg-blue-50 text-blue-600">
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            className="h-5 w-5"
          >
            <path d="M4 19V5M4 19h16" />
            <path d="M8 19v-5M12.5 19v-8M17 19v-3" />
          </svg>
        </span>
        <p className="text-sm text-slate-500">No data for this view.</p>
      </div>
    );
  }

  return (
    <div className="flex h-44 items-end gap-1.5">
      {data.map((item, index) => {
        const isPeak = item.value > 0 && item.value === peak;
        return (
          <div
            key={`${item.label}-${index}`}
            className="group flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1"
            title={`${item.label}: ${item.value} late`}
          >
            <span
              className={`text-[10px] font-semibold tabular-nums ${
                isPeak ? "text-red-600" : "text-slate-500"
              }`}
            >
              {item.value > 0 ? item.value : ""}
            </span>
            <div
              className={`w-full rounded-t-md transition-all duration-200 group-hover:brightness-110 ${
                isPeak
                  ? "bg-gradient-to-t from-red-600 via-red-500 to-rose-400 shadow-sm shadow-red-500/30"
                  : "bg-gradient-to-t from-blue-700 via-blue-600 to-sky-400 shadow-sm shadow-blue-900/20"
              }`}
              style={{
                height: `${(item.value / max) * 112}px`,
                minHeight: item.value > 0 ? 3 : 0,
              }}
            />
            <span className="w-full truncate text-center text-[10px] text-slate-500">
              {item.label}
            </span>
          </div>
        );
      })}
    </div>
  );
}

type StatTone = "blue" | "red" | "slate" | "sky";

const STAT_TONES: Record<StatTone, { bar: string; icon: string }> = {
  blue: { bar: "from-blue-700 to-sky-400", icon: "bg-blue-50 text-blue-700" },
  red: { bar: "from-red-600 to-rose-400", icon: "bg-red-50 text-red-600" },
  sky: { bar: "from-sky-500 to-cyan-300", icon: "bg-sky-50 text-sky-700" },
  slate: {
    bar: "from-slate-500 to-slate-300",
    icon: "bg-slate-100 text-slate-600",
  },
};

function StatCard({
  label,
  value,
  hint,
  tone,
  icon,
}: {
  label: string;
  value: string | number;
  hint: string;
  tone: StatTone;
  icon: ReactNode;
}) {
  const palette = STAT_TONES[tone];
  return (
    <div className="relative overflow-hidden rounded-2xl border border-white/70 bg-white/85 p-5 shadow-lg shadow-blue-950/5 transition-transform duration-200 hover:-translate-y-0.5">
      <span
        aria-hidden="true"
        className={`absolute inset-x-0 top-0 h-1 bg-gradient-to-r ${palette.bar}`}
      />
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            {label}
          </p>
          <p className="mt-2 text-3xl font-bold tabular-nums tracking-tight text-slate-900">
            {value}
          </p>
          <p className="mt-1 truncate text-xs text-slate-500">{hint}</p>
        </div>
        <span
          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${palette.icon}`}
        >
          {icon}
        </span>
      </div>
    </div>
  );
}

function Panel({
  title,
  subtitle,
  aside,
  children,
}: {
  title: string;
  subtitle?: string;
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className={`${PANEL_CLASS} mt-6`}>
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-slate-200/70 px-5 py-4">
        <div className="min-w-0">
          <h3 className="text-base font-semibold tracking-tight text-slate-900">
            {title}
          </h3>
          {subtitle && (
            <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p>
          )}
        </div>
        {aside}
      </div>
      {children}
    </section>
  );
}

function Legend({ items }: { items: { color: string; label: string }[] }) {
  return (
    <div className="flex items-center gap-3 text-[11px] text-slate-500">
      {items.map((item) => (
        <span key={item.label} className="flex items-center gap-1.5">
          <span className={`h-2 w-2 rounded-full ${item.color}`} />
          {item.label}
        </span>
      ))}
    </div>
  );
}

function sectionLabel(section: SectionRecord | undefined): string {
  if (!section) return "Unassigned";
  return `${section.grade_level} · ${section.section_name}`;
}

function monthLabel(month: string): string {
  return new Date(`${month}T00:00:00Z`).toLocaleDateString("en-PH", {
    month: "short",
    year: "2-digit",
    timeZone: "UTC",
  });
}

export function AnalyticsDashboard() {
  const [students, setStudents] = useState<StudentRecord[]>([]);
  const [sections, setSections] = useState<SectionRecord[]>([]);
  const [enrollments, setEnrollments] = useState<EnrollmentRecord[]>([]);
  const [attendance, setAttendance] = useState<AttendanceLite[]>([]);
  const [threshold, setThreshold] = useState(5);
  const [trendWindow, setTrendWindow] = useState(3);
  const [thresholdRuleActive, setThresholdRuleActive] = useState(true);
  const [trendRuleActive, setTrendRuleActive] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [period, setPeriod] = useState<Period>("all");
  const [gradeFilter, setGradeFilter] = useState("");
  const [sectionFilter, setSectionFilter] = useState("");
  const [arrivalView, setArrivalView] = useState<ArrivalView>("daily");
  const [selectedTrendId, setSelectedTrendId] = useState("");

  const today = todayPht();

  useEffect(() => {
    let active = true;

    async function load() {
      const supabase = createClient();
      const [studentsResult, sectionsResult, enrollmentsResult, attendanceResult, settingsResult, rulesResult] =
        await Promise.all([
          supabase
            .from("students")
            .select("id, first_name, middle_name, last_name, is_active")
            .order("last_name")
            .order("first_name"),
          supabase
            .from("sections")
            .select("id, grade_level, section_name, school_year, is_active")
            .order("grade_level")
            .order("section_name"),
          supabase
            .from("student_enrollments")
            .select("id, student_id, section_id, start_date, end_date, is_active"),
          supabase
            .from("attendance")
            .select(
              "student_id, attendance_date, minutes_late, is_excused, voided_at, section_id",
            ),
          supabase
            .from("system_settings")
            .select("late_threshold_count, trend_window_weeks")
            .eq("id", 1)
            .maybeSingle(),
          supabase
            .from("alert_rules")
            .select("rule_type, late_threshold, trend_window_weeks, is_active")
            .order("rule_name"),
        ]);

      if (!active) return;

      if (studentsResult.error) {
        setError(studentsResult.error.message);
        setLoading(false);
        return;
      }
      if (attendanceResult.error) {
        setError(attendanceResult.error.message);
        setLoading(false);
        return;
      }
      if (rulesResult.error) {
        setError(rulesResult.error.message);
        setLoading(false);
        return;
      }

      setStudents((studentsResult.data ?? []) as StudentRecord[]);
      setSections((sectionsResult.data ?? []) as SectionRecord[]);
      setEnrollments((enrollmentsResult.data ?? []) as EnrollmentRecord[]);
      setAttendance((attendanceResult.data ?? []) as AttendanceLite[]);

      // alert_rules is the source of truth; system_settings is only the
      // fallback when a rule's value is missing (same as evaluate_alerts()).
      if (settingsResult.data) {
        setThreshold(settingsResult.data.late_threshold_count);
        setTrendWindow(settingsResult.data.trend_window_weeks);
      }
      const rules = (rulesResult.data ?? []) as {
        rule_type: string | null;
        late_threshold: number | null;
        trend_window_weeks: number | null;
        is_active: boolean;
      }[];
      const thresholdRule = rules.find(
        (rule) => rule.rule_type === "threshold" && rule.is_active,
      );
      const trendRule = rules.find(
        (rule) => rule.rule_type === "trend" && rule.is_active,
      );
      if (thresholdRule?.late_threshold != null) {
        setThreshold(thresholdRule.late_threshold);
      }
      if (trendRule?.trend_window_weeks != null) {
        setTrendWindow(trendRule.trend_window_weeks);
      }
      if (rules.length > 0) {
        setThresholdRuleActive(Boolean(thresholdRule));
        setTrendRuleActive(Boolean(trendRule));
      }

      setLoading(false);
    }

    void load();
    return () => {
      active = false;
    };
  }, []);

  const sectionById = useMemo(() => {
    const map = new Map<string, SectionRecord>();
    for (const section of sections) map.set(section.id, section);
    return map;
  }, [sections]);

  const currentSectionByStudent = useMemo(() => {
    const map = new Map<string, SectionRecord>();
    const sorted = [...enrollments].sort((a, b) =>
      b.start_date.localeCompare(a.start_date),
    );

    for (const enrollment of sorted) {
      if (map.has(enrollment.student_id)) continue;
      if (!enrollment.is_active) continue;
      if (enrollment.start_date > today) continue;
      if (enrollment.end_date !== null && enrollment.end_date < today) continue;

      const section = sectionById.get(enrollment.section_id);
      if (section) map.set(enrollment.student_id, section);
    }

    return map;
  }, [enrollments, sectionById, today]);

  const gradeOptions = useMemo(
    () =>
      [
        ...new Set(
          sections
            .filter((section) => section.is_active)
            .map((section) => section.grade_level),
        ),
      ].sort() as string[],
    [sections],
  );

  const sectionOptions = useMemo(
    () =>
      [
        ...new Set(
          sections
            .filter((section) => section.is_active)
            .map((section) => section.section_name),
        ),
      ].sort() as string[],
    [sections],
  );

  const scopedStudents = useMemo<StudentWithSection[]>(() => {
    return students
      .filter((student) => student.is_active)
      .map((student) => {
        const section = currentSectionByStudent.get(student.id);
        return {
          ...student,
          section_id: section?.id ?? null,
          grade_level: section?.grade_level ?? null,
          section_name: section?.section_name ?? null,
        };
      })
      .filter(
        (student) =>
          (gradeFilter === "" || student.grade_level === gradeFilter) &&
          (sectionFilter === "" || student.section_name === sectionFilter),
      );
  }, [students, currentSectionByStudent, gradeFilter, sectionFilter]);

  const studentById = useMemo(() => {
    const map = new Map<string, StudentWithSection>();
    for (const student of scopedStudents) map.set(student.id, student);
    return map;
  }, [scopedStudents]);

  const range = useMemo(() => periodRange(period, today), [period, today]);

  const lateRows = useMemo(
    () =>
      attendance.filter(
        (row) =>
          row.voided_at === null &&
          (row.minutes_late ?? 0) > 0 &&
          studentById.has(row.student_id),
      ),
    [attendance, studentById],
  );

  const alertRows = useMemo(
    () => lateRows.filter((row) => !row.is_excused),
    [lateRows],
  );

  const periodLate = useMemo(
    () =>
      range
        ? lateRows.filter(
            (row) =>
              row.attendance_date >= range.start &&
              row.attendance_date <= range.end,
          )
        : lateRows,
    [lateRows, range],
  );

  const periodStats = useMemo(() => {
    const map = new Map<string, { lateCount: number; totalMinutes: number }>();
    for (const row of periodLate) {
      const current = map.get(row.student_id) ?? {
        lateCount: 0,
        totalMinutes: 0,
      };
      current.lateCount += 1;
      current.totalMinutes += row.minutes_late ?? 0;
      map.set(row.student_id, current);
    }

    const result: StudentStat[] = [];
    for (const [studentId, stat] of map) {
      const student = studentById.get(studentId);
      if (student) result.push({ student, ...stat });
    }

    return result.sort(
      (a, b) => b.lateCount - a.lateCount || b.totalMinutes - a.totalMinutes,
    );
  }, [periodLate, studentById]);

  const allTimeStats = useMemo(() => {
    const map = new Map<string, { lateCount: number; totalMinutes: number }>();
    for (const row of alertRows) {
      const current = map.get(row.student_id) ?? {
        lateCount: 0,
        totalMinutes: 0,
      };
      current.lateCount += 1;
      current.totalMinutes += row.minutes_late ?? 0;
      map.set(row.student_id, current);
    }
    return map;
  }, [alertRows]);

  const weeklyByStudent = useMemo(() => {
    const map = new Map<string, Map<string, number>>();
    for (const row of lateRows) {
      const week = weekStart(row.attendance_date);
      const perStudent = map.get(row.student_id) ?? new Map<string, number>();
      perStudent.set(week, (perStudent.get(week) ?? 0) + 1);
      map.set(row.student_id, perStudent);
    }
    return map;
  }, [lateRows]);

  const weeklyAlertByStudent = useMemo(() => {
    const map = new Map<string, Map<string, number>>();
    for (const row of alertRows) {
      const week = weekStart(row.attendance_date);
      const perStudent = map.get(row.student_id) ?? new Map<string, number>();
      perStudent.set(week, (perStudent.get(week) ?? 0) + 1);
      map.set(row.student_id, perStudent);
    }
    return map;
  }, [alertRows]);

  const flagged = useMemo(() => {
    const result: {
      student: StudentWithSection;
      lateCount: number;
      totalMinutes: number;
      thresholdReached: boolean;
      increasing: boolean;
    }[] = [];

    // Zero-filled window of the last `trendWindow` Monday–Sunday weeks ending
    // with the current week — the same series _is_increasing_trend() receives
    // in evaluate_alerts(): strictly increasing for every adjacent pair and a
    // non-zero current week. Weeks without lates count as zero.
    const currentWeek = weekStart(today);
    const windowWeeks: string[] = [];
    for (let offset = trendWindow - 1; offset >= 0; offset--) {
      windowWeeks.push(addDays(currentWeek, -offset * 7));
    }

    for (const student of scopedStudents) {
      const stat = allTimeStats.get(student.id);
      if (!stat) continue;

      const weeks = weeklyAlertByStudent.get(student.id);
      const series = windowWeeks.map((week) => weeks?.get(week) ?? 0);

      let increasing = series.length >= 2 && series[series.length - 1] > 0;
      if (increasing) {
        for (let index = 1; index < series.length; index++) {
          if (series[index] <= series[index - 1]) {
            increasing = false;
            break;
          }
        }
      }

      const thresholdReached =
        thresholdRuleActive && stat.lateCount >= threshold;
      const trendFlagged = trendRuleActive && increasing;
      if (thresholdReached || trendFlagged) {
        result.push({
          student,
          lateCount: stat.lateCount,
          totalMinutes: stat.totalMinutes,
          thresholdReached,
          increasing: trendFlagged,
        });
      }
    }

    return result.sort((a, b) => b.lateCount - a.lateCount);
  }, [
    scopedStudents,
    allTimeStats,
    weeklyAlertByStudent,
    threshold,
    trendWindow,
    thresholdRuleActive,
    trendRuleActive,
    today,
  ]);

  const dailyData = useMemo(() => {
    const counts = new Map<string, number>();
    for (const row of periodLate) {
      counts.set(
        row.attendance_date,
        (counts.get(row.attendance_date) ?? 0) + 1,
      );
    }

    let dates = [...counts.keys()].sort();

    if (period === "week" && range) {
      dates = Array.from({ length: 7 }, (_, index) =>
        addDays(range.start, index),
      );
    } else if (period === "all") {
      dates = dates.slice(-21);
    }

    return dates.map((date) => ({
      label: shortDate(date),
      value: counts.get(date) ?? 0,
    }));
  }, [periodLate, period, range]);

  const weeklyData = useMemo(() => {
    const currentWeek = weekStart(today);
    const weeks = Array.from({ length: 8 }, (_, index) =>
      addDays(currentWeek, -7 * (7 - index)),
    );

    const counts = new Map<string, number>();
    for (const row of lateRows) {
      const week = weekStart(row.attendance_date);
      counts.set(week, (counts.get(week) ?? 0) + 1);
    }

    return weeks.map((week) => ({
      label: shortDate(week),
      value: counts.get(week) ?? 0,
    }));
  }, [lateRows, today]);

  const monthlyData = useMemo(() => {
    const currentMonth = monthStart(today);
    const months = Array.from({ length: 8 }, (_, index) =>
      addMonths(currentMonth, index - 7),
    );

    const counts = new Map<string, number>();
    for (const row of lateRows) {
      const month = monthStart(row.attendance_date);
      counts.set(month, (counts.get(month) ?? 0) + 1);
    }

    return months.map((month) => ({
      label: monthLabel(month),
      value: counts.get(month) ?? 0,
    }));
  }, [lateRows, today]);

  const trendStudentId =
    selectedTrendId ||
    periodStats[0]?.student.id ||
    scopedStudents[0]?.id ||
    "";

  const studentTrendData = useMemo(() => {
    const currentWeek = weekStart(today);
    const weeks = Array.from({ length: 8 }, (_, index) =>
      addDays(currentWeek, -7 * (7 - index)),
    );
    const perStudent = weeklyByStudent.get(trendStudentId);
    return weeks.map((week) => ({
      label: shortDate(week),
      value: perStudent?.get(week) ?? 0,
    }));
  }, [weeklyByStudent, trendStudentId, today]);

  const sectionSummary = useMemo(() => {
    const map = new Map<
      string,
      { label: string; lateCount: number; totalMinutes: number; students: number }
    >();

    for (const section of sections) {
      if (!section.is_active) continue;
      const label = sectionLabel(section);
      const current = map.get(label) ?? {
        label,
        lateCount: 0,
        totalMinutes: 0,
        students: 0,
      };
      current.students += scopedStudents.filter(
        (student) => student.section_id === section.id,
      ).length;
      map.set(label, current);
    }

    for (const row of periodLate) {
      const section = row.section_id
        ? sectionById.get(row.section_id)
        : undefined;
      const label = sectionLabel(section);
      const current = map.get(label);
      if (!current) continue;
      current.lateCount += 1;
      current.totalMinutes += row.minutes_late ?? 0;
    }

    return [...map.values()].sort((a, b) => b.lateCount - a.lateCount);
  }, [sections, scopedStudents, periodLate, sectionById]);

  const totalLate = periodLate.length;
  const totalMinutes = periodLate.reduce(
    (sum, row) => sum + (row.minutes_late ?? 0),
    0,
  );
  const averageMinutes = totalLate > 0 ? totalMinutes / totalLate : 0;

  const arrivalData =
    arrivalView === "daily"
      ? dailyData
      : arrivalView === "weekly"
        ? weeklyData
        : monthlyData;

  const arrivalDescription =
    arrivalView === "daily"
      ? `${
          period === "week"
            ? "Current week (PHT)"
            : period === "month"
              ? "Current month (PHT)"
              : "Last 21 days with records"
        } · average ${formatMinutes(averageMinutes)} per late arrival`
      : arrivalView === "weekly"
        ? "Last 8 weeks across the selected grade/section"
        : "Last 8 months across the selected grade/section";

  if (loading) {
    return (
      <div className="flex items-center gap-3 rounded-2xl border border-white/70 bg-white/80 px-5 py-4 text-sm text-slate-600 shadow-lg shadow-blue-950/5">
        <span className="h-4 w-4 animate-spin rounded-full border-2 border-blue-200 border-t-blue-700" />
        Loading analytics…
      </div>
    );
  }

  if (error) {
    return (
      <p className="rounded-2xl border border-red-200 bg-red-50/90 px-4 py-3 text-sm text-red-700 shadow-lg shadow-red-950/5">
        {error}
      </p>
    );
  }

  return (
    <div>
      <div className="rounded-2xl border border-white/70 bg-white/80 p-4 shadow-lg shadow-blue-950/5">
        <div className="flex flex-wrap items-end gap-3">
          <div className="mr-auto flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-blue-700 to-sky-500 text-white shadow-sm">
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.75"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
                className="h-4 w-4"
              >
                <path d="M4 19V5M4 19h16" />
                <path d="M8 19v-6M12.5 19V8M17 19v-9" />
              </svg>
            </span>
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Filters
              </p>
              <p className="text-sm font-medium text-slate-800">
                Refine the view
              </p>
            </div>
          </div>

          <label className="text-xs font-medium text-slate-600">
            Period
            <select
              value={period}
              onChange={(e) => setPeriod(e.target.value as Period)}
              className={SELECT_CLASS}
            >
              <option value="all">All time</option>
              <option value="month">This month</option>
              <option value="week">This week</option>
            </select>
          </label>
          <label className="text-xs font-medium text-slate-600">
            Grade level
            <select
              value={gradeFilter}
              onChange={(e) => setGradeFilter(e.target.value)}
              className={SELECT_CLASS}
            >
              <option value="">All grades</option>
              {gradeOptions.map((grade) => (
                <option key={grade} value={grade}>
                  {grade}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs font-medium text-slate-600">
            Section
            <select
              value={sectionFilter}
              onChange={(e) => setSectionFilter(e.target.value)}
              className={SELECT_CLASS}
            >
              <option value="">All sections</option>
              {sectionOptions.map((section) => (
                <option key={section} value={section}>
                  {section}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Late records"
          value={totalLate}
          hint="Selected period"
          tone="blue"
          icon={
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              className="h-4 w-4"
            >
              <circle cx="12" cy="12" r="8.5" />
              <path d="M12 7.5V12l3 1.8" />
            </svg>
          }
        />
        <StatCard
          label="Students monitored"
          value={scopedStudents.length}
          hint="Matching the filters"
          tone="sky"
          icon={
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              className="h-4 w-4"
            >
              <circle cx="9" cy="8" r="3.25" />
              <path d="M3.5 19a5.5 5.5 0 0 1 11 0" />
              <path d="M16 5.5a3.25 3.25 0 0 1 0 6M17.5 19a5.5 5.5 0 0 0-2-4.3" />
            </svg>
          }
        />
        <StatCard
          label="Minutes late"
          value={formatMinutes(totalMinutes)}
          hint={`Avg. ${formatMinutes(averageMinutes)} per arrival`}
          tone="slate"
          icon={
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              className="h-4 w-4"
            >
              <path d="M5 4h14M5 20h14" />
              <path d="M7 4v3l5 5 5-5V4M7 20v-3l5-5 5 5v3" />
            </svg>
          }
        />
        <StatCard
          label="Students flagged"
          value={flagged.length}
          hint={
            thresholdRuleActive || trendRuleActive
              ? "Against active alert rules"
              : "No active alert rules"
          }
          tone="red"
          icon={
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              className="h-4 w-4"
            >
              <path d="M12 3.5 21 19.5H3z" />
              <path d="M12 9.5v4M12 16.5h.01" />
            </svg>
          }
        />
      </div>

      <Panel
        title="Late arrivals"
        subtitle={arrivalDescription}
        aside={
          <label className="text-xs font-medium text-slate-600">
            View
            <select
              value={arrivalView}
              onChange={(e) => setArrivalView(e.target.value as ArrivalView)}
              className={SELECT_CLASS}
            >
              <option value="daily">Per day</option>
              <option value="weekly">Weekly</option>
              <option value="monthly">Monthly</option>
            </select>
          </label>
        }
      >
        <div className="px-5 pb-5 pt-1">
          <ChartShell>
            <BarChart data={arrivalData} />
          </ChartShell>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <Legend
              items={[
                { color: "bg-blue-600", label: "Late arrivals" },
                { color: "bg-red-500", label: "Peak in view" },
              ]}
            />
            <span className="text-[11px] text-slate-500">
              Minutes measured against the 06:00 PHT time-in
            </span>
          </div>
        </div>
      </Panel>

      <Panel
        title="Student weekly trend"
        subtitle="Consecutive-week late arrivals for one student"
        aside={
          <label className="text-xs font-medium text-slate-600">
            Student
            <select
              value={trendStudentId}
              onChange={(e) => setSelectedTrendId(e.target.value)}
              className={SELECT_CLASS}
            >
              {scopedStudents.length === 0 && (
                <option value="">No students</option>
              )}
              {scopedStudents.map((student) => (
                <option key={student.id} value={student.id}>
                  {formatStudentLastFirst(student)}
                </option>
              ))}
            </select>
          </label>
        }
      >
        <div className="px-5 pb-5 pt-1">
          <ChartShell>
            <BarChart data={studentTrendData} />
          </ChartShell>
          <div className="mt-3">
            <Legend
              items={[
                { color: "bg-blue-600", label: "Late arrivals" },
                { color: "bg-red-500", label: "Worst week" },
              ]}
            />
          </div>
        </div>
      </Panel>

      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section className={PANEL_CLASS}>
          <div className="flex items-center justify-between gap-3 border-b border-slate-200/70 px-5 py-4">
            <div>
              <h3 className="text-base font-semibold tracking-tight text-slate-900">
                Most frequent
              </h3>
              <p className="mt-0.5 text-xs text-slate-500">Selected period</p>
            </div>
            <span className="rounded-full border border-blue-200 bg-blue-50 px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wide text-blue-700">
              Top 10
            </span>
          </div>
          <table className="w-full text-sm">
            <thead className="bg-blue-50/60 text-left text-[11px] uppercase tracking-wider text-blue-900/60">
              <tr>
                <th className="px-5 py-3 font-semibold">Student</th>
                <th className="px-5 py-3 font-semibold">Late</th>
                <th className="px-5 py-3 font-semibold">Total</th>
                <th className="px-5 py-3 font-semibold">Average</th>
              </tr>
            </thead>
            <tbody>
              {periodStats.slice(0, 10).map((stat) => (
                <tr
                  key={stat.student.id}
                  className="border-t border-slate-200/60 transition-colors hover:bg-blue-50/50"
                >
                  <td className="px-5 py-3 font-medium text-slate-800">
                    {formatStudentLastFirst(stat.student)}
                  </td>
                  <td className="px-5 py-3 tabular-nums">
                    <span className="inline-flex min-w-7 justify-center rounded-full bg-red-50 px-2 py-0.5 text-xs font-semibold text-red-700">
                      {stat.lateCount}
                    </span>
                  </td>
                  <td className="px-5 py-3 tabular-nums text-slate-700">
                    {formatMinutes(stat.totalMinutes)}
                  </td>
                  <td className="px-5 py-3 tabular-nums text-slate-700">
                    {formatMinutes(stat.totalMinutes / stat.lateCount)}
                  </td>
                </tr>
              ))}
              {periodStats.length === 0 && (
                <tr>
                  <td
                    colSpan={4}
                    className="px-5 py-8 text-center text-slate-500"
                  >
                    No late records for this period.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </section>

        <section className={PANEL_CLASS}>
          <div className="flex items-center justify-between gap-3 border-b border-slate-200/70 px-5 py-4">
            <div>
              <h3 className="text-base font-semibold tracking-tight text-slate-900">
                By section
              </h3>
              <p className="mt-0.5 text-xs text-slate-500">Selected period</p>
            </div>
            <span className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wide text-slate-600">
              All sections
            </span>
          </div>
          <table className="w-full text-sm">
            <thead className="bg-blue-50/60 text-left text-[11px] uppercase tracking-wider text-blue-900/60">
              <tr>
                <th className="px-5 py-3 font-semibold">Section</th>
                <th className="px-5 py-3 font-semibold">Students</th>
                <th className="px-5 py-3 font-semibold">Late</th>
                <th className="px-5 py-3 font-semibold">Total</th>
              </tr>
            </thead>
            <tbody>
              {sectionSummary.map((section) => (
                <tr
                  key={section.label}
                  className="border-t border-slate-200/60 transition-colors hover:bg-blue-50/50"
                >
                  <td className="px-5 py-3 font-medium text-slate-800">
                    {section.label}
                  </td>
                  <td className="px-5 py-3 tabular-nums text-slate-700">
                    {section.students}
                  </td>
                  <td className="px-5 py-3 tabular-nums">
                    <span className="inline-flex min-w-7 justify-center rounded-full bg-red-50 px-2 py-0.5 text-xs font-semibold text-red-700">
                      {section.lateCount}
                    </span>
                  </td>
                  <td className="px-5 py-3 tabular-nums text-slate-700">
                    {formatMinutes(section.totalMinutes)}
                  </td>
                </tr>
              ))}
              {sectionSummary.length === 0 && (
                <tr>
                  <td
                    colSpan={4}
                    className="px-5 py-8 text-center text-slate-500"
                  >
                    No sections match the filters.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </section>
      </div>
    </div>
  );
}
