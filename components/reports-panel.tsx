"use client";

import { useEffect, useMemo, useState } from "react";
import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import * as XLSX from "xlsx";
import { createClient } from "@/lib/supabase/client";
import {
  addDays,
  periodRange,
  weekStart,
  type Period,
} from "@/lib/period";
import type {
  EnrollmentRecord,
  SectionRecord,
  StudentRecord,
  StudentWithSection,
} from "@/lib/types";
import {
  formatMinutes,
  formatPhtTime,
  formatStudentLastFirst,
  todayPht,
} from "@/lib/types";
import { LoadingState } from "@/components/loading-state";

type Scope = "overall" | "student" | "section";

type AttendanceLite = {
  student_id: string;
  attendance_date: string;
  recorded_at: string;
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

const PERIOD_LABELS: Record<Period, string> = {
  all: "All time",
  month: "This month",
  week: "This week",
};

function lastTableY(doc: jsPDF, fallback: number): number {
  const withTable = doc as unknown as {
    lastAutoTable?: { finalY: number };
  };
  return withTable.lastAutoTable ? withTable.lastAutoTable.finalY + 8 : fallback;
}

function safeFilePart(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

export function ReportsPanel() {
  const [students, setStudents] = useState<StudentRecord[]>([]);
  const [sections, setSections] = useState<SectionRecord[]>([]);
  const [enrollments, setEnrollments] = useState<EnrollmentRecord[]>([]);
  const [attendance, setAttendance] = useState<AttendanceLite[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [scope, setScope] = useState<Scope>("overall");
  const [period, setPeriod] = useState<Period>("all");
  const [studentId, setStudentId] = useState("");
  const [gradeFilter, setGradeFilter] = useState("");
  const [sectionFilter, setSectionFilter] = useState("");

  const today = todayPht();

  useEffect(() => {
    let active = true;

    async function load() {
      const supabase = createClient();
      const [studentsResult, sectionsResult, enrollmentsResult, attendanceResult] =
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
              "student_id, attendance_date, recorded_at, minutes_late, is_excused, voided_at, section_id",
            ),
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

      setStudents((studentsResult.data ?? []) as StudentRecord[]);
      setSections((sectionsResult.data ?? []) as SectionRecord[]);
      setEnrollments((enrollmentsResult.data ?? []) as EnrollmentRecord[]);
      setAttendance((attendanceResult.data ?? []) as AttendanceLite[]);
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

  const allStudentsWithSection = useMemo<StudentWithSection[]>(() => {
    return students.map((student) => {
      const section = currentSectionByStudent.get(student.id);
      return {
        ...student,
        section_id: section?.id ?? null,
        grade_level: section?.grade_level ?? null,
        section_name: section?.section_name ?? null,
      };
    });
  }, [students, currentSectionByStudent]);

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

  const scopedStudents = useMemo(() => {
    if (scope === "student") {
      const selected = allStudentsWithSection.find(
        (student) => student.id === studentId,
      );
      return selected ? [selected] : [];
    }
    return allStudentsWithSection.filter(
      (student) =>
        student.is_active &&
        (gradeFilter === "" || student.grade_level === gradeFilter) &&
        (sectionFilter === "" || student.section_name === sectionFilter),
    );
  }, [scope, allStudentsWithSection, studentId, gradeFilter, sectionFilter]);

  const studentById = useMemo(() => {
    const map = new Map<string, StudentWithSection>();
    for (const student of scopedStudents) map.set(student.id, student);
    return map;
  }, [scopedStudents]);

  const scopedIds = useMemo(
    () => new Set(scopedStudents.map((student) => student.id)),
    [scopedStudents],
  );

  const range = useMemo(() => periodRange(period, today), [period, today]);

  const lateRows = useMemo(
    () =>
      attendance.filter(
        (row) =>
          row.voided_at === null &&
          (row.minutes_late ?? 0) > 0 &&
          scopedIds.has(row.student_id),
      ),
    [attendance, scopedIds],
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

  const studentStats = useMemo(() => {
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
    for (const [id, stat] of map) {
      const student = studentById.get(id);
      if (student) result.push({ student, ...stat });
    }

    return result.sort(
      (a, b) => b.lateCount - a.lateCount || b.totalMinutes - a.totalMinutes,
    );
  }, [periodLate, studentById]);

  const sectionStats = useMemo(() => {
    const map = new Map<
      string,
      { label: string; students: number; lateCount: number; totalMinutes: number }
    >();

    const labelFor = (section: SectionRecord | undefined) =>
      section ? `${section.grade_level} · ${section.section_name}` : "Unassigned";

    for (const section of sections) {
      if (!section.is_active) continue;
      const label = labelFor(section);
      const current = map.get(label) ?? {
        label,
        students: 0,
        lateCount: 0,
        totalMinutes: 0,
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
      const label = labelFor(section);
      const current = map.get(label);
      if (!current) continue;
      current.lateCount += 1;
      current.totalMinutes += row.minutes_late ?? 0;
    }

    return [...map.values()].sort((a, b) => b.lateCount - a.lateCount);
  }, [sections, scopedStudents, periodLate, sectionById]);

  const records = useMemo(
    () =>
      [...periodLate].sort((a, b) =>
        b.attendance_date.localeCompare(a.attendance_date),
      ),
    [periodLate],
  );

  const weekly = useMemo(() => {
    if (scope !== "student" || !studentId) return [];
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
      week,
      count: counts.get(week) ?? 0,
    }));
  }, [scope, studentId, lateRows, today]);

  const selectedStudent = students.find((student) => student.id === studentId);

  const scopeLabel =
    scope === "student"
      ? selectedStudent
        ? `Individual — ${formatStudentLastFirst(selectedStudent)}`
        : "Individual student"
      : scope === "section"
        ? `Section — ${gradeFilter || "All grades"} · ${sectionFilter || "All sections"}`
        : "Overall";

  const periodLabel = PERIOD_LABELS[period];
  const totalLate = periodLate.length;
  const totalMinutes = periodLate.reduce(
    (sum, row) => sum + (row.minutes_late ?? 0),
    0,
  );
  const averageMinutes = totalLate > 0 ? totalMinutes / totalLate : 0;
  const fileBase = `tardiness-${safeFilePart(scope)}-${safeFilePart(periodLabel)}-${today}`;

  function exportExcel() {
    const workbook = XLSX.utils.book_new();

    const summary = [
      { Metric: "Report", Value: scopeLabel },
      { Metric: "Period", Value: periodLabel },
      { Metric: "Generated", Value: today },
      { Metric: "Total late records", Value: totalLate },
      { Metric: "Students monitored", Value: scopedStudents.length },
      { Metric: "Total minutes late", Value: totalMinutes },
      { Metric: "Average minutes late", Value: averageMinutes.toFixed(1) },
    ];
    XLSX.utils.book_append_sheet(
      workbook,
      XLSX.utils.json_to_sheet(summary),
      "Summary",
    );

    if (scope === "student") {
      const recordRows = records.map((row) => ({
        Date: row.attendance_date,
        Arrival: formatPhtTime(row.recorded_at),
        "Minutes late": row.minutes_late ?? 0,
        Excused: row.is_excused ? "Yes" : "No",
      }));
      XLSX.utils.book_append_sheet(
        workbook,
        XLSX.utils.json_to_sheet(recordRows),
        "Late records",
      );

      const weeklyRows = weekly.map((week) => ({
        Week: week.week,
        "Late arrivals": week.count,
      }));
      XLSX.utils.book_append_sheet(
        workbook,
        XLSX.utils.json_to_sheet(weeklyRows),
        "Weekly trend",
      );
    } else {
      const studentRows = studentStats.map((stat) => ({
        Student: formatStudentLastFirst(stat.student),
        Grade: stat.student.grade_level ?? "",
        Section: stat.student.section_name ?? "",
        "Late count": stat.lateCount,
        "Total minutes": stat.totalMinutes,
        "Average minutes": (stat.totalMinutes / stat.lateCount).toFixed(1),
      }));
      XLSX.utils.book_append_sheet(
        workbook,
        XLSX.utils.json_to_sheet(studentRows),
        "Students",
      );

      const sectionRows = sectionStats.map((section) => ({
        Section: section.label,
        Students: section.students,
        "Late count": section.lateCount,
        "Total minutes": section.totalMinutes,
      }));
      XLSX.utils.book_append_sheet(
        workbook,
        XLSX.utils.json_to_sheet(sectionRows),
        "Sections",
      );
    }

    XLSX.writeFile(workbook, `${fileBase}.xlsx`);
  }

  function exportPdf() {
    const doc = new jsPDF();
    doc.setFontSize(14);
    doc.text("Tardiness Monitoring Report", 14, 16);
    doc.setFontSize(10);
    doc.text(scopeLabel, 14, 23);
    doc.text(`${periodLabel} · Generated ${today}`, 14, 29);
    doc.text(
      `Late records: ${totalLate} · Students: ${scopedStudents.length} · Total minutes: ${totalMinutes} · Average: ${averageMinutes.toFixed(1)}`,
      14,
      35,
    );

    if (scope === "student") {
      autoTable(doc, {
        startY: 42,
        head: [["Date", "Arrival (PHT)", "Minutes late", "Excused"]],
        body: records.map((row) => [
          row.attendance_date,
          formatPhtTime(row.recorded_at),
          String(row.minutes_late ?? 0),
          row.is_excused ? "Yes" : "No",
        ]),
      });

      autoTable(doc, {
        startY: lastTableY(doc, 42),
        head: [["Week", "Late arrivals"]],
        body: weekly.map((week) => [week.week, String(week.count)]),
      });
    } else {
      autoTable(doc, {
        startY: 42,
        head: [
          [
            "Student",
            "Grade",
            "Section",
            "Late",
            "Total min",
            "Avg min",
          ],
        ],
        body: studentStats.map((stat) => [
          formatStudentLastFirst(stat.student),
          stat.student.grade_level ?? "",
          stat.student.section_name ?? "",
          String(stat.lateCount),
          String(stat.totalMinutes),
          (stat.totalMinutes / stat.lateCount).toFixed(1),
        ]),
      });

      autoTable(doc, {
        startY: lastTableY(doc, 42),
        head: [["Section", "Students", "Late count", "Total minutes"]],
        body: sectionStats.map((section) => [
          section.label,
          String(section.students),
          String(section.lateCount),
          String(section.totalMinutes),
        ]),
      });
    }

    doc.save(`${fileBase}.pdf`);
  }

  if (loading) {
    return <LoadingState label="Loading report data…" />;
  }

  if (error) {
    return (
      <p className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700">
        {error}
      </p>
    );
  }

  const hasData = scope === "student" ? records.length > 0 : studentStats.length > 0;

  return (
    <div>
      <div className="rounded-2xl border border-white/70 bg-white/95 shadow-[0_12px_40px_-16px_rgba(30,64,175,0.35)] p-5">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="text-sm">
            Report
            <select
              value={scope}
              onChange={(e) => setScope(e.target.value as Scope)}
              className="mt-1 block w-full rounded-xl border border-slate-300 bg-white/90 px-3.5 py-2.5 text-sm shadow-sm outline-none transition placeholder:text-slate-400 focus:border-blue-600 focus:ring-4 focus:ring-blue-500/15"
            >
              <option value="overall">Overall</option>
              <option value="section">By section</option>
              <option value="student">Individual student</option>
            </select>
          </label>

          <label className="text-sm">
            Period
            <select
              value={period}
              onChange={(e) => setPeriod(e.target.value as Period)}
              className="mt-1 block w-full rounded-xl border border-slate-300 bg-white/90 px-3.5 py-2.5 text-sm shadow-sm outline-none transition placeholder:text-slate-400 focus:border-blue-600 focus:ring-4 focus:ring-blue-500/15"
            >
              <option value="all">All time</option>
              <option value="month">This month</option>
              <option value="week">This week</option>
            </select>
          </label>

          {scope === "student" ? (
            <label className="text-sm sm:col-span-2">
              Student
              <select
                value={studentId}
                onChange={(e) => setStudentId(e.target.value)}
                className="mt-1 block w-full rounded-xl border border-slate-300 bg-white/90 px-3.5 py-2.5 text-sm shadow-sm outline-none transition placeholder:text-slate-400 focus:border-blue-600 focus:ring-4 focus:ring-blue-500/15"
              >
                <option value="">Select a student</option>
                {students.map((student) => (
                  <option key={student.id} value={student.id}>
                    {formatStudentLastFirst(student)}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <>
              <label className="text-sm">
                Grade level
                <select
                  value={gradeFilter}
                  onChange={(e) => setGradeFilter(e.target.value)}
                  className="mt-1 block w-full rounded-xl border border-slate-300 bg-white/90 px-3.5 py-2.5 text-sm shadow-sm outline-none transition placeholder:text-slate-400 focus:border-blue-600 focus:ring-4 focus:ring-blue-500/15"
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
                  className="mt-1 block w-full rounded-xl border border-slate-300 bg-white/90 px-3.5 py-2.5 text-sm shadow-sm outline-none transition placeholder:text-slate-400 focus:border-blue-600 focus:ring-4 focus:ring-blue-500/15"
                >
                  <option value="">All sections</option>
                  {sectionOptions.map((section) => (
                    <option key={section} value={section}>
                      {section}
                    </option>
                  ))}
                </select>
              </label>
            </>
          )}
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={exportExcel}
            disabled={!hasData}
            className="rounded-xl bg-gradient-to-r from-blue-700 to-blue-600 px-4 py-2.5 text-sm font-semibold text-white shadow-md shadow-blue-700/20 transition hover:from-blue-800 hover:to-blue-700 disabled:opacity-50"
          >
            Download Excel
          </button>
          <button
            type="button"
            onClick={exportPdf}
            disabled={!hasData}
            className="rounded-xl border border-slate-300 bg-white/90 px-4 py-2.5 text-sm font-semibold text-slate-700 shadow-sm transition-colors hover:bg-white disabled:opacity-50"
          >
            Download PDF
          </button>
          <span className="text-xs text-slate-500">
            {scopeLabel} · {periodLabel}
          </span>
        </div>
      </div>

      <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border border-white/70 bg-white/95 shadow-[0_12px_40px_-16px_rgba(30,64,175,0.35)] p-5">
          <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Late records</p>
          <p className="mt-2 text-2xl font-bold tabular-nums tracking-tight text-slate-900">{totalLate}</p>
        </div>
        <div className="rounded-2xl border border-white/70 bg-white/95 shadow-[0_12px_40px_-16px_rgba(30,64,175,0.35)] p-5">
          <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
            Students monitored
          </p>
          <p className="mt-2 text-2xl font-bold tabular-nums tracking-tight text-slate-900">
            {scopedStudents.length}
          </p>
        </div>
        <div className="rounded-2xl border border-white/70 bg-white/95 shadow-[0_12px_40px_-16px_rgba(30,64,175,0.35)] p-5">
          <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
            Total minutes late
          </p>
          <p className="mt-2 text-2xl font-bold tabular-nums tracking-tight text-slate-900">
            {formatMinutes(totalMinutes)}
          </p>
        </div>
        <div className="rounded-2xl border border-white/70 bg-white/95 shadow-[0_12px_40px_-16px_rgba(30,64,175,0.35)] p-5">
          <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
            Average per late arrival
          </p>
          <p className="mt-2 text-2xl font-bold tabular-nums tracking-tight text-slate-900">
            {formatMinutes(averageMinutes)}
          </p>
        </div>
      </div>

      {scope === "student" ? (
        <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-2">
          <div className="overflow-hidden rounded-2xl border border-white/70 bg-white/95 shadow-[0_12px_40px_-16px_rgba(30,64,175,0.35)]">
            <h3 className="border-b border-slate-200/70 px-4 py-3 text-base font-semibold text-slate-900">
              Late records
            </h3>
            <table className="w-full text-sm">
              <thead className="bg-gradient-to-r from-slate-50 to-blue-50/60 text-left text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-4 py-3 font-medium">Date</th>
                  <th className="px-4 py-3 font-medium">Arrival</th>
                  <th className="px-4 py-3 font-medium">Minutes late</th>
                  <th className="px-4 py-3 font-medium">Excused</th>
                </tr>
              </thead>
              <tbody>
                {records.map((row, index) => (
                  <tr
                    key={`${row.student_id}-${row.attendance_date}-${index}`}
                    className="border-t border-slate-200/70 transition-colors hover:bg-blue-50/30"
                  >
                    <td className="px-4 py-3">{row.attendance_date}</td>
                    <td className="px-4 py-3 tabular-nums">
                      {formatPhtTime(row.recorded_at)}
                    </td>
                    <td className="px-4 py-3 tabular-nums">
                      {formatMinutes(row.minutes_late ?? 0)}
                    </td>
                    <td className="px-4 py-3">
                      {row.is_excused ? "Yes" : "No"}
                    </td>
                  </tr>
                ))}
                {records.length === 0 && (
                  <tr>
                    <td colSpan={4} className="px-4 py-6 text-center text-slate-500">
                      No late records for this student and period.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <div className="overflow-hidden rounded-2xl border border-white/70 bg-white/95 shadow-[0_12px_40px_-16px_rgba(30,64,175,0.35)]">
            <h3 className="border-b border-slate-200/70 px-4 py-3 text-base font-semibold text-slate-900">
              Weekly trend (last 8 weeks)
            </h3>
            <table className="w-full text-sm">
              <thead className="bg-gradient-to-r from-slate-50 to-blue-50/60 text-left text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-4 py-3 font-medium">Week starting</th>
                  <th className="px-4 py-3 font-medium">Late arrivals</th>
                </tr>
              </thead>
              <tbody>
                {weekly.map((week) => (
                  <tr
                    key={week.week}
                    className="border-t border-slate-200/70 transition-colors hover:bg-blue-50/30"
                  >
                    <td className="px-4 py-3 tabular-nums">{week.week}</td>
                    <td className="px-4 py-3 tabular-nums">{week.count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="mt-6 overflow-x-auto rounded-2xl border border-white/70 bg-white/95 shadow-[0_12px_40px_-16px_rgba(30,64,175,0.35)]">
          <table className="w-full text-sm">
            <thead className="bg-gradient-to-r from-slate-50 to-blue-50/60 text-left text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-4 py-3 font-medium">Student</th>
                <th className="px-4 py-3 font-medium">Grade / Section</th>
                <th className="px-4 py-3 font-medium">Late count</th>
                <th className="px-4 py-3 font-medium">Total</th>
                <th className="px-4 py-3 font-medium">Average</th>
              </tr>
            </thead>
            <tbody>
              {studentStats.map((stat) => (
                <tr
                  key={stat.student.id}
                  className="border-t border-slate-200/70 transition-colors hover:bg-blue-50/30"
                >
                  <td className="px-4 py-3">
                    {formatStudentLastFirst(stat.student)}
                  </td>
                  <td className="px-4 py-3">
                    {[stat.student.grade_level, stat.student.section_name]
                      .filter(Boolean)
                      .join(" · ") || "—"}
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
              {studentStats.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-6 text-center text-slate-500">
                    No late records for this selection.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
