"use client";

import { useEffect, useMemo, useState } from "react";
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

function BarChart({ data }: { data: { label: string; value: number }[] }) {
  const max = Math.max(1, ...data.map((item) => item.value));

  if (data.length === 0) {
    return <p className="py-10 text-center text-sm text-slate-500">No data.</p>;
  }

  return (
    <div className="flex h-44 items-end gap-1 overflow-hidden">
      {data.map((item, index) => (
        <div
          key={`${item.label}-${index}`}
          className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1"
        >
          <span className="text-[10px] tabular-nums text-slate-500">
            {item.value > 0 ? item.value : ""}
          </span>
          <div
            className="w-full rounded-t bg-blue-700"
            style={{
              height: `${(item.value / max) * 120}px`,
              minHeight: item.value > 0 ? 2 : 0,
            }}
          />
          <span className="w-full truncate text-center text-[10px] text-slate-500">
            {item.label}
          </span>
        </div>
      ))}
    </div>
  );
}

function StatCard({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-white shadow-sm p-5">
      <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
        {label}
      </p>
      <p className="mt-2 text-3xl font-bold tabular-nums tracking-tight text-slate-900">
        {value}
      </p>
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
    scopedStudents[0]?.id || "";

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
    return <p className="text-sm text-slate-500">Loading analytics…</p>;
  }

  if (error) {
    return (
      <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
        {error}
      </p>
    );
  }

  return (
    <div>
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-sm">
          Period
          <select
            value={period}
            onChange={(e) => setPeriod(e.target.value as Period)}
            className="mt-1 block rounded-lg border border-slate-300 bg-white px-3 py-2 outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100"
          >
            <option value="all">All time</option>
            <option value="month">This month</option>
            <option value="week">This week</option>
          </select>
        </label>
        <label className="text-sm">
          Grade level
          <select
            value={gradeFilter}
            onChange={(e) => setGradeFilter(e.target.value)}
            className="mt-1 block rounded-lg border border-slate-300 bg-white px-3 py-2 outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100"
          >
            <option value="">All grades</option>
            {gradeOptions.map((grade) => (
              <option key={grade} value={grade}>
                {grade}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm">
          Section
          <select
            value={sectionFilter}
            onChange={(e) => setSectionFilter(e.target.value)}
            className="mt-1 block rounded-lg border border-slate-300 bg-white px-3 py-2 outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100"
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

      <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Total late records" value={totalLate} />
        <StatCard label="Students monitored" value={scopedStudents.length} />
        <StatCard label="Total minutes late" value={formatMinutes(totalMinutes)} />
        <StatCard label="Students flagged" value={flagged.length} />
      </div>

      <div className="mt-6 rounded-lg border border-slate-200 bg-white shadow-sm p-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-slate-900">Late arrivals</h3>
            <p className="mt-1 text-xs text-slate-500">{arrivalDescription}</p>
          </div>
          <label className="text-sm">
            View
            <select
              value={arrivalView}
              onChange={(e) => setArrivalView(e.target.value as ArrivalView)}
              className="mt-1 block rounded-lg border border-slate-300 bg-white px-3 py-2 outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100"
            >
              <option value="daily">Per day</option>
              <option value="weekly">Weekly</option>
              <option value="monthly">Monthly</option>
            </select>
          </label>
        </div>
        <div className="mt-4">
          <BarChart data={arrivalData} />
        </div>
      </div>

      <div className="mt-6 rounded-lg border border-slate-200 bg-white shadow-sm p-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-slate-900">Student weekly trend</h3>
            <p className="mt-1 text-xs text-slate-500">
              Consecutive-week late arrivals for one student
            </p>
          </div>
          <label className="text-sm">
            Student
            <select
              value={trendStudentId}
              onChange={(e) => setSelectedTrendId(e.target.value)}
              className="mt-1 block rounded-lg border border-slate-300 bg-white px-3 py-2 outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100"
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
        </div>
        <div className="mt-4">
          <BarChart data={studentTrendData} />
        </div>
      </div>

      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="overflow-hidden rounded-lg border border-slate-200 bg-white shadow-sm">
          <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
            <h3 className="text-base font-semibold text-slate-900">Most frequent (selected period)</h3>
            <span className="text-xs text-slate-500">Top 10</span>
          </div>
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-4 py-3 font-medium">Student</th>
                <th className="px-4 py-3 font-medium">Late</th>
                <th className="px-4 py-3 font-medium">Total</th>
                <th className="px-4 py-3 font-medium">Average</th>
              </tr>
            </thead>
            <tbody>
              {periodStats.slice(0, 10).map((stat) => (
                <tr
                  key={stat.student.id}
                  className="border-t border-slate-200"
                >
                  <td className="px-4 py-3">
                    {formatStudentLastFirst(stat.student)}
                  </td>
                  <td className="px-4 py-3 tabular-nums">{stat.lateCount}</td>
                  <td className="px-4 py-3 tabular-nums">
                    {formatMinutes(stat.totalMinutes)}
                  </td>
                  <td className="px-4 py-3 tabular-nums">
                    {formatMinutes(stat.totalMinutes / stat.lateCount)}
                  </td>
                </tr>
              ))}
              {periodStats.length === 0 && (
                <tr>
                  <td colSpan={4} className="px-4 py-6 text-center text-slate-500">
                    No late records for this period.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="overflow-hidden rounded-lg border border-slate-200 bg-white shadow-sm">
          <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
            <h3 className="text-base font-semibold text-slate-900">By section (selected period)</h3>
            <span className="text-xs text-slate-500">All sections</span>
          </div>
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-4 py-3 font-medium">Section</th>
                <th className="px-4 py-3 font-medium">Students</th>
                <th className="px-4 py-3 font-medium">Late</th>
                <th className="px-4 py-3 font-medium">Total</th>
              </tr>
            </thead>
            <tbody>
              {sectionSummary.map((section) => (
                <tr
                  key={section.label}
                  className="border-t border-slate-200"
                >
                  <td className="px-4 py-3">{section.label}</td>
                  <td className="px-4 py-3 tabular-nums">
                    {section.students}
                  </td>
                  <td className="px-4 py-3 tabular-nums">
                    {section.lateCount}
                  </td>
                  <td className="px-4 py-3 tabular-nums">
                    {formatMinutes(section.totalMinutes)}
                  </td>
                </tr>
              ))}
              {sectionSummary.length === 0 && (
                <tr>
                  <td colSpan={4} className="px-4 py-6 text-center text-slate-500">
                    No sections match the filters.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}