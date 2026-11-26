"use client";

import { useState, type FormEvent } from "react";
import { createClient } from "@/lib/supabase/client";
import type { AttendanceRow, StudentSummary } from "@/lib/types";
import { formatPhtTime, nowLocalInputValue } from "@/lib/types";

type Notice = { kind: "ok" | "error"; text: string } | null;

export function AttendanceRecorder() {
  const [schoolId, setSchoolId] = useState("");
  const [student, setStudent] = useState<StudentSummary | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [busy, setBusy] = useState(false);

  const [manualAt, setManualAt] = useState(nowLocalInputValue());
  const [reason, setReason] = useState("");

  async function lookup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice(null);
    setStudent(null);
    setBusy(true);

    const supabase = createClient();
    const { data, error } = await supabase
      .from("students")
      .select("id, school_id, first_name, last_name")
      .eq("school_id", schoolId.trim().toUpperCase())
      .eq("is_active", true)
      .maybeSingle();

    setBusy(false);

    if (error) {
      setNotice({ kind: "error", text: error.message });
      return;
    }
    if (!data) {
      setNotice({ kind: "error", text: `No active student found for "${schoolId.trim()}".` });
      return;
    }
    setStudent(data as StudentSummary);
  }

  function showResult(data: AttendanceRow | null, error: { message: string } | null, verb: string) {
    if (error) {
      setNotice({ kind: "error", text: error.message });
      return;
    }
    setNotice({
      kind: "ok",
      text: `${verb} — ${data?.status === "on_time" ? "ON TIME" : "LATE"} at ${formatPhtTime(data?.recorded_at ?? null)} (cutoff ${data?.applied_cutoff ?? "06:30"}).`,
    });
  }

  async function recordLive() {
    if (!student) return;
    setBusy(true);
    setNotice(null);
    const supabase = createClient();
    const { data, error } = await supabase.rpc("record_arrival", {
      p_school_id: student.school_id,
    });
    setBusy(false);
    showResult(data as AttendanceRow | null, error, "Arrival recorded");
  }

  async function recordManual(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!student) return;
    setBusy(true);
    setNotice(null);
    const supabase = createClient();
    const { data, error } = await supabase.rpc("record_manual_arrival", {
      p_school_id: student.school_id,
      p_recorded_at: `${manualAt}:00+08:00`,
      p_reason: reason.trim() || "Manual encoding",
    });
    setBusy(false);
    showResult(data as AttendanceRow | null, error, "Manual entry saved");
  }

  return (
    <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-2">
      <form
        onSubmit={lookup}
        className="rounded-xl border border-black/10 p-5 dark:border-white/10"
      >
        <h3 className="text-sm font-semibold">Find student</h3>
        <label className="mt-3 block text-sm">
          School ID
          <input
            value={schoolId}
            onChange={(e) => setSchoolId(e.target.value)}
            placeholder="e.g. TEST-2026-001"
            className="mt-1 w-full rounded-md border border-black/15 bg-transparent px-3 py-2 font-mono uppercase outline-none focus:border-black/40 dark:border-white/20 dark:focus:border-white/50"
          />
        </label>
        <button
          type="submit"
          disabled={busy || schoolId.trim().length === 0}
          className="mt-3 w-full rounded-md bg-foreground py-2 text-sm font-medium text-background transition-opacity hover:opacity-90 disabled:opacity-50"
        >
          {busy ? "Working…" : "Look up"}
        </button>

        {student && (
          <div className="mt-4 rounded-lg bg-black/[.03] p-3 text-sm dark:bg-white/[.05]">
            <p className="font-medium">
              {student.first_name} {student.last_name}
            </p>
            <p className="font-mono text-xs text-zinc-500 dark:text-zinc-400">
              {student.school_id}
            </p>
          </div>
        )}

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
      </form>

      <div className="flex flex-col gap-6">
        <div className="rounded-xl border border-black/10 p-5 dark:border-white/10">
          <h3 className="text-sm font-semibold">Live arrival</h3>
          <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
            Uses the server clock (PHT) and the 06:30 cutoff.
          </p>
          <button
            type="button"
            onClick={recordLive}
            disabled={!student || busy}
            className="mt-3 w-full rounded-md bg-foreground py-2 text-sm font-medium text-background transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            Record arrival now
          </button>
        </div>

        <form
          onSubmit={recordManual}
          className="rounded-xl border border-black/10 p-5 dark:border-white/10"
        >
          <h3 className="text-sm font-semibold">Manual encoding</h3>
          <label className="mt-3 block text-sm">
            Arrival date &amp; time (PHT)
            <input
              type="datetime-local"
              value={manualAt}
              onChange={(e) => setManualAt(e.target.value)}
              className="mt-1 w-full rounded-md border border-black/15 bg-transparent px-3 py-2 outline-none focus:border-black/40 dark:border-white/20 dark:focus:border-white/50"
            />
          </label>
          <label className="mt-3 block text-sm">
            Reason
            <input
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Late arrival encoded from paper log"
              className="mt-1 w-full rounded-md border border-black/15 bg-transparent px-3 py-2 outline-none focus:border-black/40 dark:border-white/20 dark:focus:border-white/50"
            />
          </label>
          <button
            type="submit"
            disabled={!student || busy}
            className="mt-3 w-full rounded-md border border-black/15 py-2 text-sm font-medium transition-colors hover:bg-black/[.04] disabled:opacity-50 dark:border-white/20 dark:hover:bg-white/[.06]"
          >
            Save manual entry
          </button>
        </form>
      </div>
    </div>
  );
}