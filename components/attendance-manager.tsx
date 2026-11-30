"use client";

import { useEffect, useState, type FormEvent } from "react";
import { createClient } from "@/lib/supabase/client";
import { StatusBadge } from "@/components/status-badge";
import type { AttendanceRow } from "@/lib/types";
import { formatPhtTime, phtInputValue, todayPht } from "@/lib/types";

type Row = AttendanceRow & {
  students: { school_id: string; first_name: string; last_name: string } | null;
};

type Notice = { kind: "ok" | "error"; text: string } | null;
type Panel = { id: string; mode: "correct" | "void" } | null;

const SELECT_FIELDS =
  "id, student_id, attendance_date, recorded_at, applied_cutoff, status, minutes_late, is_excused, excuse_reason, excused_by, excused_at, voided_at, voided_by, void_reason, students(school_id, first_name, last_name)";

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
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<Notice>(null);
  const [panel, setPanel] = useState<Panel>(null);
  const [value, setValue] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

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
    setReason("");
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
            p_reason: reason.trim() || "Corrected arrival time",
          })
        : await supabase.rpc("void_arrival", {
            p_attendance_id: panel.id,
            p_reason: reason.trim() || "Voided arrival",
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

  return (
    <div className="mt-6">
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-sm">
          Attendance date
          <input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className="mt-1 block rounded-md border border-black/15 bg-transparent px-3 py-2 outline-none focus:border-black/40 dark:border-white/20 dark:focus:border-white/50"
          />
        </label>
        <button
          type="button"
          onClick={() => void reload(date)}
          className="rounded-md border border-black/15 px-4 py-2 text-sm font-medium transition-colors hover:bg-black/[.04] dark:border-white/20 dark:hover:bg-white/[.06]"
        >
          Refresh
        </button>
      </div>

      {notice && (
        <p
          role="status"
          className={`mt-4 rounded-md px-3 py-2 text-sm ${
            notice.kind === "ok"
              ? "bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300"
              : "bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300"
          }`}
        >
          {notice.text}
        </p>
      )}

      <div className="mt-4 overflow-x-auto rounded-xl border border-black/10 dark:border-white/10">
        <table className="w-full text-sm">
          <thead className="bg-black/[.04] text-left dark:bg-white/[.05]">
            <tr>
              <th className="px-4 py-2.5 font-medium">School ID</th>
              <th className="px-4 py-2.5 font-medium">Student</th>
              <th className="px-4 py-2.5 font-medium">Arrival (PHT)</th>
              <th className="px-4 py-2.5 font-medium">Status</th>
              <th className="px-4 py-2.5 font-medium">Flags</th>
              <th className="px-4 py-2.5 font-medium">Actions</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr
                key={row.id}
                className="border-t border-black/10 align-top dark:border-white/10"
              >
                <td className="px-4 py-2.5 font-mono">
                  {row.students?.school_id ?? "—"}
                </td>
                <td className="px-4 py-2.5">
                  {row.students
                    ? `${row.students.first_name} ${row.students.last_name}`
                    : "—"}
                </td>
                <td className="px-4 py-2.5 tabular-nums">
                  {formatPhtTime(row.recorded_at)}
                </td>
                <td className="px-4 py-2.5">
                  <StatusBadge status={row.status} />
                </td>
                <td className="px-4 py-2.5 text-xs text-zinc-500 dark:text-zinc-400">
                  {row.voided_at
                    ? `Voided: ${row.void_reason ?? ""}`
                    : row.is_excused
                      ? `Excused: ${row.excuse_reason ?? ""}`
                      : ""}
                </td>
                <td className="px-4 py-2.5">
                  {!row.voided_at && (
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => openPanel(row, "correct")}
                        className="rounded-md border border-black/15 px-2.5 py-1 text-xs font-medium transition-colors hover:bg-black/[.04] dark:border-white/20 dark:hover:bg-white/[.06]"
                      >
                        Correct
                      </button>
                      <button
                        type="button"
                        onClick={() => openPanel(row, "void")}
                        className="rounded-md border border-black/15 px-2.5 py-1 text-xs font-medium transition-colors hover:bg-black/[.04] dark:border-white/20 dark:hover:bg-white/[.06]"
                      >
                        Void
                      </button>
                    </div>
                  )}
                </td>
              </tr>
            ))}
            {!loading && rows.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-6 text-center text-zinc-500">
                  No attendance records for {date}.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {panel && (
        <form
          onSubmit={submit}
          className="mt-4 rounded-xl border border-black/10 p-5 dark:border-white/10"
        >
          <h3 className="text-sm font-semibold">
            {panel.mode === "correct" ? "Correct arrival" : "Void arrival"}
          </h3>
          {panel.mode === "correct" && (
            <label className="mt-3 block text-sm">
              New arrival time (PHT)
              <input
                type="datetime-local"
                value={value}
                onChange={(e) => setValue(e.target.value)}
                className="mt-1 w-full rounded-md border border-black/15 bg-transparent px-3 py-2 outline-none focus:border-black/40 dark:border-white/20 dark:focus:border-white/50"
              />
            </label>
          )}
          <label className="mt-3 block text-sm">
            Reason
            <input
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={
                panel.mode === "correct"
                  ? "e.g. Clock sync correction"
                  : "e.g. Duplicate entry"
              }
              className="mt-1 w-full rounded-md border border-black/15 bg-transparent px-3 py-2 outline-none focus:border-black/40 dark:border-white/20 dark:focus:border-white/50"
            />
          </label>
          <div className="mt-3 flex gap-2">
            <button
              type="submit"
              disabled={busy}
              className="rounded-md bg-foreground px-4 py-2 text-sm font-medium text-background transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              {busy ? "Saving…" : panel.mode === "correct" ? "Save correction" : "Void record"}
            </button>
            <button
              type="button"
              onClick={() => setPanel(null)}
              className="rounded-md border border-black/15 px-4 py-2 text-sm font-medium transition-colors hover:bg-black/[.04] dark:border-white/20 dark:hover:bg-white/[.06]"
            >
              Cancel
            </button>
          </div>
        </form>
      )}
    </div>
  );
}