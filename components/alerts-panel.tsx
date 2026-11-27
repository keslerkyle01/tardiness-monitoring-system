"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { createClient } from "@/lib/supabase/client";
import type { FlaggedStudentRow } from "@/lib/types";
import { formatMinutes } from "@/lib/types";

type AlertsPanelProps = {
  role: string;
};

type Settings = {
  threshold_count: number;
  trend_window_weeks: number;
};

type Notice = { kind: "ok" | "error"; text: string } | null;

const SELECT_FIELDS =
  "student_id, school_id, first_name, last_name, current_grade_level, current_section, late_count, total_minutes_late, avg_minutes_late, last_late_date, threshold_reached, increasing_trend, alert_reason";

async function fetchAlerts(): Promise<{
  rows: FlaggedStudentRow[];
  settings: Settings | null;
  error: string | null;
}> {
  const supabase = createClient();
  const [flaggedResult, settingsResult] = await Promise.all([
    supabase
      .from("v_flagged_students")
      .select(SELECT_FIELDS)
      .order("late_count", { ascending: false }),
    supabase
      .from("alert_settings")
      .select("threshold_count, trend_window_weeks")
      .eq("id", true)
      .maybeSingle(),
  ]);

  if (flaggedResult.error) {
    return { rows: [], settings: null, error: flaggedResult.error.message };
  }

  return {
    rows: (flaggedResult.data ?? []) as FlaggedStudentRow[],
    settings: (settingsResult.data as Settings | null) ?? null,
    error: null,
  };
}

export function AlertsPanel({ role }: AlertsPanelProps) {
  const canEdit = role === "admin";

  const [rows, setRows] = useState<FlaggedStudentRow[]>([]);
  const [threshold, setThreshold] = useState(5);
  const [trendWindow, setTrendWindow] = useState(3);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [busy, setBusy] = useState(false);
  const [gradeFilter, setGradeFilter] = useState("");
  const [sectionFilter, setSectionFilter] = useState("");

  useEffect(() => {
    let active = true;
    fetchAlerts().then((result) => {
      if (!active) return;
      setLoading(false);
      if (result.error) {
        setError(result.error);
        return;
      }
      setRows(result.rows);
      if (result.settings) {
        setThreshold(result.settings.threshold_count);
        setTrendWindow(result.settings.trend_window_weeks);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  async function reload() {
    setLoading(true);
    const result = await fetchAlerts();
    setLoading(false);
    if (result.error) {
      setError(result.error);
      return;
    }
    setError(null);
    setRows(result.rows);
    if (result.settings) {
      setThreshold(result.settings.threshold_count);
      setTrendWindow(result.settings.trend_window_weeks);
    }
  }

  async function saveSettings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canEdit) return;

    setBusy(true);
    setNotice(null);

    const supabase = createClient();
    const { error: updateError } = await supabase
      .from("alert_settings")
      .update({
        threshold_count: threshold,
        trend_window_weeks: trendWindow,
        updated_at: new Date().toISOString(),
      })
      .eq("id", true);

    setBusy(false);
    if (updateError) {
      setNotice({ kind: "error", text: updateError.message });
      return;
    }

    setNotice({ kind: "ok", text: "Alert settings saved." });
    await reload();
  }

  const gradeOptions = useMemo(
    () =>
      [...new Set(rows.map((row) => row.current_grade_level).filter(Boolean))].sort() as string[],
    [rows],
  );

  const sectionOptions = useMemo(
    () =>
      [...new Set(rows.map((row) => row.current_section).filter(Boolean))].sort() as string[],
    [rows],
  );

  const visibleRows = useMemo(
    () =>
      rows.filter(
        (row) =>
          (gradeFilter === "" || row.current_grade_level === gradeFilter) &&
          (sectionFilter === "" || row.current_section === sectionFilter),
      ),
    [rows, gradeFilter, sectionFilter],
  );

  if (loading) {
    return <p className="text-sm text-zinc-500">Loading alerts…</p>;
  }

  if (error) {
    return (
      <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-300">
        {error}
      </p>
    );
  }

  return (
    <div>
      <form
        onSubmit={saveSettings}
        className="rounded-xl border border-black/10 p-5 dark:border-white/10"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold">Alert settings</h3>
            <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
              Flag a student when they reach the late-arrival threshold or show an
              increasing trend across consecutive weeks.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void reload()}
            className="rounded-md border border-black/15 px-3 py-1.5 text-xs font-medium transition-colors hover:bg-black/[.04] dark:border-white/20 dark:hover:bg-white/[.06]"
          >
            Refresh
          </button>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="text-sm">
            Late-arrival threshold
            <input
              type="number"
              min={1}
              value={threshold}
              onChange={(e) => setThreshold(Number(e.target.value))}
              disabled={!canEdit}
              className="mt-1 w-full rounded-md border border-black/15 bg-transparent px-3 py-2 outline-none focus:border-black/40 disabled:opacity-60 dark:border-white/20 dark:focus:border-white/50"
            />
          </label>
          <label className="text-sm">
            Trend window (weeks)
            <input
              type="number"
              min={2}
              value={trendWindow}
              onChange={(e) => setTrendWindow(Number(e.target.value))}
              disabled={!canEdit}
              className="mt-1 w-full rounded-md border border-black/15 bg-transparent px-3 py-2 outline-none focus:border-black/40 disabled:opacity-60 dark:border-white/20 dark:focus:border-white/50"
            />
          </label>
        </div>

        {canEdit ? (
          <button
            type="submit"
            disabled={
              busy ||
              !Number.isFinite(threshold) ||
              threshold < 1 ||
              !Number.isFinite(trendWindow) ||
              trendWindow < 2
            }
            className="mt-3 rounded-md bg-foreground px-4 py-2 text-sm font-medium text-background transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {busy ? "Saving…" : "Save settings"}
          </button>
        ) : (
          <p className="mt-3 text-xs text-zinc-500 dark:text-zinc-400">
            Only administrators can change alert settings.
          </p>
        )}

        {notice && (
          <p
            role="status"
            className={`mt-3 rounded-md px-3 py-2 text-sm ${
              notice.kind === "ok"
                ? "bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300"
                : "bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300"
            }`}
          >
            {notice.text}
          </p>
        )}
      </form>

      <div className="mt-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold">
            Flagged students ({visibleRows.length})
          </h3>
          <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
            Students at or above {threshold} late arrivals, or with an increasing
            trend over {trendWindow} weeks.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <select
            value={gradeFilter}
            onChange={(e) => setGradeFilter(e.target.value)}
            className="rounded-md border border-black/15 bg-transparent px-3 py-1.5 text-sm outline-none focus:border-black/40 dark:border-white/20 dark:focus:border-white/50"
          >
            <option value="">All grades</option>
            {gradeOptions.map((grade) => (
              <option key={grade} value={grade}>
                {grade}
              </option>
            ))}
          </select>
          <select
            value={sectionFilter}
            onChange={(e) => setSectionFilter(e.target.value)}
            className="rounded-md border border-black/15 bg-transparent px-3 py-1.5 text-sm outline-none focus:border-black/40 dark:border-white/20 dark:focus:border-white/50"
          >
            <option value="">All sections</option>
            {sectionOptions.map((section) => (
              <option key={section} value={section}>
                {section}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="mt-3 overflow-x-auto rounded-xl border border-black/10 dark:border-white/10">
        <table className="w-full text-sm">
          <thead className="bg-black/[.04] text-left dark:bg-white/[.05]">
            <tr>
              <th className="px-4 py-2.5 font-medium">Student</th>
              <th className="px-4 py-2.5 font-medium">Grade / Section</th>
              <th className="px-4 py-2.5 font-medium">Late count</th>
              <th className="px-4 py-2.5 font-medium">Total</th>
              <th className="px-4 py-2.5 font-medium">Average</th>
              <th className="px-4 py-2.5 font-medium">Last late</th>
              <th className="px-4 py-2.5 font-medium">Reason</th>
            </tr>
          </thead>
          <tbody>
            {visibleRows.map((row) => (
              <tr
                key={row.student_id}
                className="border-t border-black/10 align-top dark:border-white/10"
              >
                <td className="px-4 py-2.5">
                  <span className="font-mono text-xs text-zinc-500">
                    {row.school_id}
                  </span>{" "}
                  {row.last_name}, {row.first_name}
                </td>
                <td className="px-4 py-2.5">
                  {[row.current_grade_level, row.current_section]
                    .filter(Boolean)
                    .join(" · ") || "—"}
                </td>
                <td className="px-4 py-2.5 tabular-nums">{row.late_count}</td>
                <td className="px-4 py-2.5 tabular-nums">
                  {formatMinutes(row.total_minutes_late)}
                </td>
                <td className="px-4 py-2.5 tabular-nums">
                  {formatMinutes(row.avg_minutes_late)}
                </td>
                <td className="px-4 py-2.5 tabular-nums">
                  {row.last_late_date ?? "—"}
                </td>
                <td className="px-4 py-2.5">
                  <div className="flex flex-wrap gap-1">
                    {row.threshold_reached && (
                      <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
                        Threshold
                      </span>
                    )}
                    {row.increasing_trend && (
                      <span className="rounded-full bg-red-50 px-2 py-0.5 text-xs font-medium text-red-700 dark:bg-red-950/40 dark:text-red-300">
                        Increasing trend
                      </span>
                    )}
                  </div>
                </td>
              </tr>
            ))}
            {visibleRows.length === 0 && (
              <tr>
                <td colSpan={7} className="px-4 py-6 text-center text-zinc-500">
                  No students are flagged for monitoring.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
