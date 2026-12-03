"use client";

import { useEffect, useState, type FormEvent } from "react";
import { createClient } from "@/lib/supabase/client";
import { StatusBadge } from "@/components/status-badge";
import type { AttendanceRow, SectionRecord } from "@/lib/types";
import { formatPhtTime, formatStudentName, phtInputValue, todayPht } from "@/lib/types";

type Row = AttendanceRow & {
  section_id: string | null;
  students: {
    first_name: string;
    middle_name: string | null;
    last_name: string;
  } | null;
};

type Notice = { kind: "ok" | "error"; text: string } | null;
type Panel = { id: string; mode: "correct" | "void" } | null;

const SELECT_FIELDS =
  "id, student_id, section_id, attendance_date, recorded_at, applied_cutoff, status, minutes_late, is_excused, excuse_reason, excused_by, excused_at, voided_at, voided_by, students(first_name, middle_name, last_name)";

async function fetchAttendance(day: string): Promise<{ rows: Row[]; error: string | null }> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("attendance")
    .select(SELECT_FIELDS)
    .eq("attendance_date", day)
    .order("recorded_at", { ascending: true });

  if (error) return { rows: [], error: error.message };
  return { rows: (data ?? []) as unknown as Row[], error: null };
}

export function AttendanceManager() {
  const [date, setDate] = useState(todayPht());
  const [rows, setRows] = useState<Row[]>([]);
  const [sections, setSections] = useState<SectionRecord[]>([]);
  const [sectionFilter, setSectionFilter] = useState("");
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<Notice>(null);
  const [panel, setPanel] = useState<Panel>(null);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    const supabase = createClient();
    supabase
      .from("sections")
      .select("id, grade_level, section_name, school_year, is_active")
      .order("grade_level")
      .order("section_name")
      .then(({ data, error }) => {
        if (!active) return;
        if (error) {
          setNotice({ kind: "error", text: error.message });
          return;
        }
        setSections((data ?? []) as SectionRecord[]);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    fetchAttendance(date).then((result) => {
      if (!active) return;
      setLoading(false);
      if (result.error) {
        setNotice({ kind: "error", text: result.error });
        setRows([]);
        return;
      }
      setRows(result.rows);
    });
    return () => {
      active = false;
    };
  }, [date]);

  async function reload(day: string) {
    setLoading(true);
    const result = await fetchAttendance(day);
    setLoading(false);
    if (result.error) {
      setNotice({ kind: "error", text: result.error });
      setRows([]);
      return;
    }
    setRows(result.rows);
  }

  function openPanel(row: Row, mode: "correct" | "void") {
    setPanel({ id: row.id, mode });
    setValue(mode === "correct" ? phtInputValue(row.recorded_at) : "");
    setNotice(null);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!panel) return;
    setBusy(true);
    setNotice(null);

    const supabase = createClient();
    const result =
      panel.mode === "correct"
        ? await supabase.rpc("correct_arrival", {
            p_attendance_id: panel.id,
            p_new_recorded_at: `${value}:00+08:00`,
          })
        : await supabase.rpc("void_arrival", {
            p_attendance_id: panel.id,
          });

    const mode = panel.mode;
    setBusy(false);
    setPanel(null);

    if (result.error) {
      setNotice({ kind: "error", text: result.error.message });
      return;
    }
    setNotice({
      kind: "ok",
      text:
        mode === "correct"
          ? `Corrected — status is now ${result.data?.status ?? "updated"}.`
          : "Arrival voided (kept for history).",
    });
    await reload(date);
  }

  const visibleRows = sectionFilter
    ? rows.filter((row) => row.section_id === sectionFilter)
    : rows;

  return (
    <div className="mt-6">
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-sm">
          Attendance date
          <input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className="mt-1 block rounded-lg border border-slate-300 bg-white px-3 py-2 outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100"
          />
        </label>
        <label className="text-sm">
          Section
          <select
            value={sectionFilter}
            onChange={(e) => setSectionFilter(e.target.value)}
            className="mt-1 block rounded-lg border border-slate-300 bg-white px-3 py-2 outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100"
          >
            <option value="">All sections</option>
            {sections.map((section) => (
              <option key={section.id} value={section.id}>
                {section.grade_level} · {section.section_name}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          onClick={() => void reload(date)}
          className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium transition-colors hover:bg-slate-50"
        >
          Refresh
        </button>
      </div>

      {notice && (
        <p
          role="status"
          className={`mt-4 rounded-lg px-3 py-2 text-sm ${
            notice.kind === "ok"
              ? "border border-blue-200 bg-blue-50 text-blue-700"
              : "border border-red-200 bg-red-50 text-red-700"
          }`}
        >
          {notice.text}
        </p>
      )}

      <div className="mt-4 overflow-x-auto rounded-lg border border-slate-200 bg-white shadow-sm">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-4 py-3 font-medium">Student</th>
              <th className="px-4 py-3 font-medium">Arrival (PHT)</th>
              <th className="px-4 py-3 font-medium">Status</th>
              <th className="px-4 py-3 font-medium">Flags</th>
              <th className="px-4 py-3 font-medium">Actions</th>
            </tr>
          </thead>
          <tbody>
            {visibleRows.map((row) => (
              <tr
                key={row.id}
                className="border-t border-slate-200 align-top"
              >
                <td className="px-4 py-3">
                  {row.students ? formatStudentName(row.students) : "—"}
                </td>
                <td className="px-4 py-3 tabular-nums">
                  {formatPhtTime(row.recorded_at)}
                </td>
                <td className="px-4 py-3">
                  <StatusBadge status={row.status} />
                </td>
                <td className="px-4 py-3 text-xs text-slate-500">
                  {row.voided_at
                    ? "Voided"
                    : row.is_excused
                      ? `Excused: ${row.excuse_reason ?? ""}`
                      : ""}
                </td>
                <td className="px-4 py-3">
                  {!row.voided_at && (
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => openPanel(row, "correct")}
                        className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-medium transition-colors hover:bg-slate-50"
                      >
                        Correct
                      </button>
                      <button
                        type="button"
                        onClick={() => openPanel(row, "void")}
                        className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-medium transition-colors hover:bg-slate-50"
                      >
                        Void
                      </button>
                    </div>
                  )}
                </td>
              </tr>
            ))}
            {!loading && visibleRows.length === 0 && (
              <tr>
                <td colSpan={5} className="px-4 py-6 text-center text-slate-500">
                  {sectionFilter
                    ? `No attendance records for ${date} in the selected section.`
                    : `No attendance records for ${date}.`}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {panel && (
        <form
          onSubmit={submit}
          className="mt-4 rounded-lg border border-slate-200 bg-white shadow-sm p-5"
        >
          <h3 className="text-base font-semibold text-slate-900">
            {panel.mode === "correct" ? "Correct arrival" : "Void arrival"}
          </h3>
          {panel.mode === "correct" && (
            <label className="mt-3 block text-sm">
              New arrival time (PHT)
              <input
                type="datetime-local"
                value={value}
                onChange={(e) => setValue(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100"
              />
            </label>
          )}
          <div className="mt-3 flex gap-2">
            <button
              type="submit"
              disabled={busy}
              className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-800 disabled:opacity-50"
            >
              {busy ? "Saving…" : panel.mode === "correct" ? "Save correction" : "Void record"}
            </button>
            <button
              type="button"
              onClick={() => setPanel(null)}
              className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium transition-colors hover:bg-slate-50"
            >
              Cancel
            </button>
          </div>
        </form>
      )}
    </div>
  );
}