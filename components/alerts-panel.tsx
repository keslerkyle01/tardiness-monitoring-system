"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { createClient } from "@/lib/supabase/client";
import type { AlertRule, TardinessAlertRow } from "@/lib/types";
import { formatPhtTime } from "@/lib/types";

type AlertsPanelProps = {
  role: string;
};

type Settings = {
  late_threshold_count: number;
  trend_window_weeks: number;
};

type Notice = { kind: "ok" | "error"; text: string } | null;

type AlertData = {
  alerts: TardinessAlertRow[];
  rules: AlertRule[];
  settings: Settings | null;
  error: string | null;
};

const ALERT_FIELDS =
  "id, student_id, section_id, rule_id, status, late_count, period_start, period_end, created_at, reviewed_by, reviewed_at, resolution_notes, students(school_id, first_name, last_name), sections(grade_level, section_name), alert_rules(rule_name)";

const RULE_FIELDS =
  "id, rule_name, rule_type, late_threshold, trend_window_weeks, is_active";

function isResolved(status: string): boolean {
  return /resolv|closed|dismiss/i.test(status);
}

async function fetchAlerts(): Promise<AlertData> {
  const supabase = createClient();
  const [alertsResult, rulesResult, settingsResult] = await Promise.all([
    supabase
      .from("tardiness_alerts")
      .select(ALERT_FIELDS)
      .order("created_at", { ascending: false }),
    supabase.from("alert_rules").select(RULE_FIELDS).order("rule_name"),
    supabase
      .from("system_settings")
      .select("late_threshold_count, trend_window_weeks")
      .eq("id", 1)
      .maybeSingle(),
  ]);

  if (alertsResult.error) {
    return { alerts: [], rules: [], settings: null, error: alertsResult.error.message };
  }
  if (rulesResult.error) {
    return { alerts: [], rules: [], settings: null, error: rulesResult.error.message };
  }

  return {
    alerts: (alertsResult.data ?? []) as unknown as TardinessAlertRow[],
    rules: (rulesResult.data ?? []) as AlertRule[],
    settings: (settingsResult.data as Settings | null) ?? null,
    error: null,
  };
}

export function AlertsPanel({ role }: AlertsPanelProps) {
  const canEdit = role === "admin";

  const [alerts, setAlerts] = useState<TardinessAlertRow[]>([]);
  const [rules, setRules] = useState<AlertRule[]>([]);
  const [threshold, setThreshold] = useState(3);
  const [trendWindow, setTrendWindow] = useState(3);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [busy, setBusy] = useState(false);
  const [reviewingId, setReviewingId] = useState<string | null>(null);
  const [gradeFilter, setGradeFilter] = useState("");
  const [sectionFilter, setSectionFilter] = useState("");
  const [showResolved, setShowResolved] = useState(false);

  useEffect(() => {
    let active = true;
    fetchAlerts().then((result) => {
      if (!active) return;
      setLoading(false);
      applyResult(result);
    });
    return () => {
      active = false;
    };

    function applyResult(result: AlertData) {
      if (result.error) {
        setError(result.error);
        return;
      }
      setAlerts(result.alerts);
      setRules(result.rules);
      if (result.settings) {
        setThreshold(result.settings.late_threshold_count);
        setTrendWindow(result.settings.trend_window_weeks);
      }
      const thresholdRule = result.rules.find((r) => r.rule_type === "threshold");
      const trendRule = result.rules.find((r) => r.rule_type === "trend");
      if (thresholdRule?.late_threshold != null) {
        setThreshold(thresholdRule.late_threshold);
      }
      if (trendRule?.trend_window_weeks != null) {
        setTrendWindow(trendRule.trend_window_weeks);
      }
    }
  }, []);

  async function load() {
    const result = await fetchAlerts();
    if (result.error) {
      setError(result.error);
      return false;
    }
    setError(null);
    setAlerts(result.alerts);
    setRules(result.rules);
    if (result.settings) {
      setThreshold(result.settings.late_threshold_count);
      setTrendWindow(result.settings.trend_window_weeks);
    }
    const thresholdRule = result.rules.find((r) => r.rule_type === "threshold");
    const trendRule = result.rules.find((r) => r.rule_type === "trend");
    if (thresholdRule?.late_threshold != null) {
      setThreshold(thresholdRule.late_threshold);
    }
    if (trendRule?.trend_window_weeks != null) {
      setTrendWindow(trendRule.trend_window_weeks);
    }
    return true;
  }

  async function reload() {
    setLoading(true);
    await load();
    setLoading(false);
  }

  async function refreshAlerts() {
    setBusy(true);
    setNotice(null);

    const supabase = createClient();
    const { error: refreshError } = await supabase.rpc("refresh_alerts");

    setBusy(false);
    if (refreshError) {
      setNotice({ kind: "error", text: refreshError.message });
      return;
    }

    setNotice({ kind: "ok", text: "Alerts refreshed." });
    await reload();
  }

  async function saveSettings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canEdit) return;

    setBusy(true);
    setNotice(null);

    const supabase = createClient();
    const thresholdRule = rules.find((rule) => rule.rule_type === "threshold");
    const trendRule = rules.find((rule) => rule.rule_type === "trend");

    if (!thresholdRule || !trendRule) {
      setBusy(false);
      setNotice({ kind: "error", text: "Alert rules are missing in the database." });
      return;
    }

    const thresholdResult = await supabase
      .from("alert_rules")
      .update({ late_threshold: threshold })
      .eq("id", thresholdRule.id);
    if (thresholdResult.error) {
      setBusy(false);
      setNotice({ kind: "error", text: thresholdResult.error.message });
      return;
    }

    const trendResult = await supabase
      .from("alert_rules")
      .update({ trend_window_weeks: trendWindow })
      .eq("id", trendRule.id);
    if (trendResult.error) {
      setBusy(false);
      setNotice({ kind: "error", text: trendResult.error.message });
      return;
    }

    const settingsResult = await supabase
      .from("system_settings")
      .update({
        late_threshold_count: threshold,
        trend_window_weeks: trendWindow,
        updated_at: new Date().toISOString(),
      })
      .eq("id", 1);

    setBusy(false);

    if (settingsResult.error) {
      setNotice({ kind: "error", text: settingsResult.error.message });
      return;
    }

    setNotice({ kind: "ok", text: "Alert settings saved and alerts re-evaluated." });
    await reload();
  }

  async function reviewAlert(row: TardinessAlertRow, action: "acknowledge" | "resolve") {
    let notes: string | null = null;

    if (action === "resolve") {
      const input = window.prompt("Resolution notes (optional):");
      if (input === null) return;
      notes = input.trim() || null;
    }

    setReviewingId(row.id);
    setNotice(null);

    const supabase = createClient();
    const { error: reviewError } = await supabase.rpc("review_alert_action", {
      p_alert_id: row.id,
      p_action: action,
      p_notes: notes,
    });

    setReviewingId(null);
    if (reviewError) {
      setNotice({ kind: "error", text: reviewError.message });
      return;
    }

    setNotice({
      kind: "ok",
      text: action === "acknowledge" ? "Alert acknowledged." : "Alert resolved.",
    });
    await load();
  }

  const visibleAlerts = useMemo(
    () =>
      alerts.filter((row) => {
        if (!showResolved && isResolved(row.status)) return false;
        const grade = row.sections?.grade_level ?? "";
        const section = row.sections?.section_name ?? "";
        return (
          (gradeFilter === "" || grade === gradeFilter) &&
          (sectionFilter === "" || section === sectionFilter)
        );
      }),
    [alerts, showResolved, gradeFilter, sectionFilter],
  );

  const activeCount = useMemo(
    () => alerts.filter((row) => !isResolved(row.status)).length,
    [alerts],
  );

  const gradeOptions = useMemo(
    () =>
      [...new Set(alerts.map((row) => row.sections?.grade_level).filter(Boolean))].sort() as string[],
    [alerts],
  );

  const sectionOptions = useMemo(
    () =>
      [...new Set(alerts.map((row) => row.sections?.section_name).filter(Boolean))].sort() as string[],
    [alerts],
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
              Alerts are stored in <span className="font-mono">tardiness_alerts</span>.
              Saving re-evaluates them; Refresh re-runs the evaluation manually.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void refreshAlerts()}
            disabled={busy}
            className="rounded-md border border-black/15 px-3 py-1.5 text-xs font-medium transition-colors hover:bg-black/[.04] disabled:opacity-50 dark:border-white/20 dark:hover:bg-white/[.06]"
          >
            {busy ? "Refreshing…" : "Refresh alerts"}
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
            Persisted alerts ({visibleAlerts.length})
          </h3>
          <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
            {activeCount} unresolved · threshold {threshold} late arrivals all-time,
            or increasing over {trendWindow} consecutive weeks.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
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
          <label className="flex items-center gap-2 text-xs text-zinc-600 dark:text-zinc-300">
            <input
              type="checkbox"
              checked={showResolved}
              onChange={(e) => setShowResolved(e.target.checked)}
            />
            Show resolved
          </label>
        </div>
      </div>

      <div className="mt-3 overflow-x-auto rounded-xl border border-black/10 dark:border-white/10">
        <table className="w-full text-sm">
          <thead className="bg-black/[.04] text-left dark:bg-white/[.05]">
            <tr>
              <th className="px-4 py-2.5 font-medium">Student</th>
              <th className="px-4 py-2.5 font-medium">Grade / Section</th>
              <th className="px-4 py-2.5 font-medium">Rule</th>
              <th className="px-4 py-2.5 font-medium">Late count</th>
              <th className="px-4 py-2.5 font-medium">Period</th>
              <th className="px-4 py-2.5 font-medium">Status</th>
              <th className="px-4 py-2.5 font-medium">Recorded</th>
              <th className="px-4 py-2.5 font-medium">Actions</th>
            </tr>
          </thead>
          <tbody>
            {visibleAlerts.map((row) => {
              const resolved = isResolved(row.status);
              const acknowledged = /acknowledg|review/i.test(row.status);
              const periodStart = row.period_start ?? "—";
              const periodEnd = row.period_end ?? "—";

              return (
                <tr
                  key={row.id}
                  className="border-t border-black/10 align-top dark:border-white/10"
                >
                  <td className="px-4 py-2.5">
                    <span className="font-mono text-xs text-zinc-500">
                      {row.students?.school_id ?? "—"}
                    </span>{" "}
                    {row.students
                      ? `${row.students.last_name}, ${row.students.first_name}`
                      : "Unknown student"}
                  </td>
                  <td className="px-4 py-2.5">
                    {[row.sections?.grade_level, row.sections?.section_name]
                      .filter(Boolean)
                      .join(" · ") || "—"}
                  </td>
                  <td className="px-4 py-2.5">{row.alert_rules?.rule_name ?? "—"}</td>
                  <td className="px-4 py-2.5 tabular-nums">{row.late_count}</td>
                  <td className="px-4 py-2.5 tabular-nums">
                    {periodStart} → {periodEnd}
                  </td>
                  <td className="px-4 py-2.5">
                    <span
                      className={
                        resolved
                          ? "rounded-full bg-zinc-100 px-2 py-0.5 text-xs font-medium text-zinc-600 dark:bg-white/10 dark:text-zinc-400"
                          : acknowledged
                            ? "rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800 dark:bg-amber-950/40 dark:text-amber-300"
                            : "rounded-full bg-red-50 px-2 py-0.5 text-xs font-medium text-red-700 dark:bg-red-950/40 dark:text-red-300"
                      }
                    >
                      {row.status}
                    </span>
                  </td>
                  <td className="px-4 py-2.5 tabular-nums">
                    {formatPhtTime(row.created_at)}
                  </td>
                  <td className="px-4 py-2.5">
                    {resolved ? (
                      <span className="text-xs text-zinc-500">
                        {row.resolution_notes ?? "Resolved"}
                      </span>
                    ) : (
                      <div className="flex flex-wrap gap-1">
                        <button
                          type="button"
                          onClick={() => void reviewAlert(row, "acknowledge")}
                          disabled={reviewingId === row.id}
                          className="rounded-md border border-black/15 px-2.5 py-1 text-xs font-medium transition-colors hover:bg-black/[.04] disabled:opacity-50 dark:border-white/20 dark:hover:bg-white/[.06]"
                        >
                          Acknowledge
                        </button>
                        <button
                          type="button"
                          onClick={() => void reviewAlert(row, "resolve")}
                          disabled={reviewingId === row.id}
                          className="rounded-md bg-foreground px-2.5 py-1 text-xs font-medium text-background transition-opacity hover:opacity-90 disabled:opacity-50"
                        >
                          Resolve
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
            {visibleAlerts.length === 0 && (
              <tr>
                <td colSpan={8} className="px-4 py-6 text-center text-zinc-500">
                  No alerts match the filters.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
