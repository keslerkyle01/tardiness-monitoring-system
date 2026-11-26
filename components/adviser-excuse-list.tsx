"use client";

import { useEffect, useState, type FormEvent } from "react";
import { createClient } from "@/lib/supabase/client";
import { StatusBadge } from "@/components/status-badge";
import type { AttendanceRow } from "@/lib/types";
import { formatPhtTime, todayPht } from "@/lib/types";

type Row = AttendanceRow & {
  students: { school_id: string; first_name: string; last_name: string } | null;
};

type Notice = { kind: "ok" | "error"; text: string } | null;

const SELECT_FIELDS =
  "id, student_id, attendance_date, recorded_at, applied_cutoff, status, is_excused, excuse_reason, excused_by, excused_at, voided_at, voided_by, void_reason, students(school_id, first_name, last_name)";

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

export function AdviserExcuseList() {
  const [date, setDate] = useState(todayPht());
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<Notice>(null);
  const [openId, setOpenId] = useState<string | null>(null);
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

  async function excuse(event: FormEvent<HTMLFormElement>, row: Row) {
    event.preventDefault();
    setBusy(true);
    setNotice(null);
    const supabase = createClient();
    const { error } = await supabase.rpc("set_excused", {
      p_attendance_id: row.id,
      p_is_excused: true,
      p_reason: reason.trim() || "Excused by adviser",
    });
    setBusy(false);
    setOpenId(null);
    setReason("");
    if (error) {
      setNotice({ kind: "error", text: error.message });
      return;
    }
    setNotice({
      kind: "ok",
      text: `Excused ${row.students?.school_id ?? "student"} (status stays ${row.status}).`,
    });
    await reload(date);
  }

  async function unexcuse(row: Row) {
    setBusy(true);
    setNotice(null);
    const supabase = createClient();
    const { error } = await supabase.rpc("set_excused", {
      p_attendance_id: row.id,
      p_is_excused: false,
      p_reason: "Excuse removed by adviser",
    });
    setBusy(false);
    if (error) {
      setNotice({ kind: "error", text: error.message });
      return;
    }
    setNotice({ kind: "ok", text: "Excuse removed." });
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
              <th className="px-4 py-2.5 font-medium">Excuse</th>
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
                <td className="px-4 py-2.5">
                  {row.voided_at ? (
                    <span className="text-xs text-zinc-500">Voided</span>
                  ) : row.is_excused ? (
                    <div className="flex flex-col items-start gap-1">
                      <span className="text-xs">Excused: {row.excuse_reason ?? ""}</span>
                      <button
                        type="button"
                        onClick={() => void unexcuse(row)}
                        disabled={busy}
                        className="rounded-md border border-black/15 px-2.5 py-1 text-xs font-medium transition-colors hover:bg-black/[.04] disabled:opacity-50 dark:border-white/20 dark:hover:bg-white/[.06]"
                      >
                        Remove
                      </button>
                    </div>
                  ) : openId === row.id ? (
                    <form
                      onSubmit={(e) => void excuse(e, row)}
                      className="flex flex-col gap-1"
                    >
                      <input
                        value={reason}
                        onChange={(e) => setReason(e.target.value)}
                        placeholder="Reason"
                        className="w-56 rounded-md border border-black/15 bg-transparent px-2 py-1 text-xs outline-none focus:border-black/40 dark:border-white/20 dark:focus:border-white/50"
                      />
                      <div className="flex gap-1">
                        <button
                          type="submit"
                          disabled={busy}
                          className="rounded-md bg-foreground px-2.5 py-1 text-xs font-medium text-background disabled:opacity-50"
                        >
                          Save
                        </button>
                        <button
                          type="button"
                          onClick={() => setOpenId(null)}
                          className="rounded-md border border-black/15 px-2.5 py-1 text-xs font-medium dark:border-white/20"
                        >
                          Cancel
                        </button>
                      </div>
                    </form>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setOpenId(row.id);
                        setReason("");
                        setNotice(null);
                      }}
                      className="rounded-md border border-black/15 px-2.5 py-1 text-xs font-medium transition-colors hover:bg-black/[.04] dark:border-white/20 dark:hover:bg-white/[.06]"
                    >
                      Excuse
                    </button>
                  )}
                </td>
              </tr>
            ))}
            {!loading && rows.length === 0 && (
              <tr>
                <td colSpan={5} className="px-4 py-6 text-center text-zinc-500">
                  No attendance records for {date}.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}