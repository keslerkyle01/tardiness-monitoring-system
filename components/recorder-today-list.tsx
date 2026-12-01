"use client";

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { StatusBadge } from "@/components/status-badge";
import type { AttendanceRow } from "@/lib/types";
import { formatMinutes, formatPhtTime, phtInputValue, todayPht } from "@/lib/types";

type Row = AttendanceRow & {
  students: { school_id: string; first_name: string; last_name: string } | null;
};

const SELECT_FIELDS =
  "id, student_id, attendance_date, recorded_at, applied_cutoff, status, minutes_late, is_excused, excuse_reason, excused_by, excused_at, voided_at, voided_by, void_reason, students(school_id, first_name, last_name)";

async function fetchToday(): Promise<{ rows: Row[]; error: string | null }> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("attendance")
    .select(SELECT_FIELDS)
    .eq("attendance_date", todayPht())
    .order("recorded_at", { ascending: true });

  if (error) return { rows: [], error: error.message };
  return { rows: (data ?? []) as unknown as Row[], error: null };
}

export function RecorderTodayList() {
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [correctId, setCorrectId] = useState<string | null>(null);
  const [correctValue, setCorrectValue] = useState("");
  const [correctReason, setCorrectReason] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    fetchToday().then((result) => {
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
  }, []);

  async function reload() {
    setLoading(true);
    const result = await fetchToday();
    setLoading(false);
    if (result.error) {
      setNotice({ kind: "error", text: result.error });
      setRows([]);
      return;
    }
    setRows(result.rows);
  }

  async function voidRow(row: Row) {
    setBusy(true);
    setNotice(null);
    const supabase = createClient();
    const { error } = await supabase.rpc("void_arrival", {
      p_attendance_id: row.id,
      p_reason: "Voided by recorder (same-day)",
    });
    setBusy(false);
    setConfirmId(null);
    if (error) {
      setNotice({ kind: "error", text: error.message });
      return;
    }
    setNotice({
      kind: "ok",
      text: `Voided ${row.students?.school_id ?? "arrival"} — record kept for history.`,
    });
    await reload();
  }

  function openCorrect(row: Row) {
    setCorrectId(row.id);
    setCorrectValue(phtInputValue(row.recorded_at));
    setCorrectReason("");
    setConfirmId(null);
    setNotice(null);
  }

  async function submitCorrect(row: Row) {
    if (!correctValue) return;
    setBusy(true);
    setNotice(null);

    const supabase = createClient();
    const { data, error } = await supabase.rpc("correct_arrival", {
      p_attendance_id: row.id,
      p_new_recorded_at: `${correctValue}:00+08:00`,
      p_reason: correctReason.trim() || "Same-day arrival correction",
    });

    setBusy(false);
    setCorrectId(null);
    if (error) {
      setNotice({ kind: "error", text: error.message });
      return;
    }
    setNotice({
      kind: "ok",
      text: `Corrected ${row.students?.school_id ?? "arrival"} — status is now ${data?.status ?? "updated"}.`,
    });
    await reload();
  }

  return (
    <div className="mt-8">
      <div className="flex items-center justify-between">
        <h3 className="text-base font-semibold text-slate-900">Today&apos;s arrivals ({todayPht()})</h3>
        <button
          type="button"
          onClick={() => void reload()}
          className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium transition-colors hover:bg-slate-50"
        >
          Refresh
        </button>
      </div>

      {notice && (
        <p
          role="status"
          className={`mt-3 rounded-lg px-3 py-2 text-sm ${
            notice.kind === "ok"
              ? "border border-blue-200 bg-blue-50 text-blue-700"
              : "border border-red-200 bg-red-50 text-red-700"
          }`}
        >
          {notice.text}
        </p>
      )}

      <div className="mt-3 overflow-x-auto rounded-lg border border-slate-200 bg-white shadow-sm">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-4 py-3 font-medium">School ID</th>
              <th className="px-4 py-3 font-medium">Student</th>
              <th className="px-4 py-3 font-medium">Arrival (PHT)</th>
              <th className="px-4 py-3 font-medium">Status</th>
              <th className="px-4 py-3 font-medium">Minutes late</th>
              <th className="px-4 py-3 font-medium">Actions</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr
                key={row.id}
                className="border-t border-slate-200 align-top"
              >
                <td className="px-4 py-3 font-mono">
                  {row.students?.school_id ?? "—"}
                </td>
                <td className="px-4 py-3">
                  {row.students
                    ? `${row.students.first_name} ${row.students.last_name}`
                    : "—"}
                </td>
                <td className="px-4 py-3 tabular-nums">
                  {formatPhtTime(row.recorded_at)}
                </td>
                <td className="px-4 py-3">
                  <StatusBadge status={row.status} />
                </td>
                <td className="px-4 py-3 tabular-nums">
                  {row.minutes_late && row.minutes_late > 0
                    ? formatMinutes(row.minutes_late)
                    : "—"}
                </td>
                <td className="px-4 py-3">
                  {row.voided_at ? (
                    <span className="text-xs text-slate-500">
                      Voided: {row.void_reason ?? ""}
                    </span>
                  ) : correctId === row.id ? (
                    <div className="flex flex-col gap-1">
                      <input
                        type="datetime-local"
                        value={correctValue}
                        onChange={(e) => setCorrectValue(e.target.value)}
                        disabled={busy}
                        className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100"
                      />
                      <input
                        value={correctReason}
                        onChange={(e) => setCorrectReason(e.target.value)}
                        placeholder="Reason (required by policy)"
                        disabled={busy}
                        className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100"
                      />
                      <div className="flex gap-1">
                        <button
                          type="button"
                          onClick={() => void submitCorrect(row)}
                          disabled={busy || !correctValue}
                          className="rounded-lg bg-blue-700 px-2.5 py-1 text-xs font-medium text-white disabled:opacity-50"
                        >
                          {busy ? "Saving…" : "Save"}
                        </button>
                        <button
                          type="button"
                          onClick={() => setCorrectId(null)}
                          disabled={busy}
                          className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-medium"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : confirmId === row.id ? (
                    <div className="flex gap-1">
                      <button
                        type="button"
                        onClick={() => void voidRow(row)}
                        disabled={busy}
                        className="rounded-lg bg-red-600 px-2.5 py-1 text-xs font-medium text-white disabled:opacity-50"
                      >
                        Confirm
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmId(null)}
                        className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-medium"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <div className="flex gap-1">
                      <button
                        type="button"
                        onClick={() => openCorrect(row)}
                        className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-medium transition-colors hover:bg-slate-50"
                      >
                        Correct
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmId(row.id);
                          setCorrectId(null);
                          setNotice(null);
                        }}
                        className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-medium transition-colors hover:bg-slate-50"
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
                <td colSpan={6} className="px-4 py-6 text-center text-slate-500">
                  No arrivals recorded today yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}