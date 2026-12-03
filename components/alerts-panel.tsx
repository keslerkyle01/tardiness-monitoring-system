"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { createClient } from "@/lib/supabase/client";
import type { AlertRule, TardinessAlertRow } from "@/lib/types";
import { formatPhtTime, formatStudentName } from "@/lib/types";
import { LoadingState } from "@/components/loading-state";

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
  "id, student_id, section_id, rule_id, status, late_count, period_start, period_end, created_at, reviewed_by, reviewed_at, resolution_notes, students(first_name, last_name), sections(grade_level, section_name), alert_rules(rule_name)";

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

    setBusy(false);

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
    return <LoadingState label="Loading alerts…" />;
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
      <form
        onSubmit={saveSettings}
        className="rounded-2xl border border-white/70 bg-white/95 shadow-[0_12px_40px_-16px_rgba(30,64,175,0.35)] p-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-slate-900">Alert settings</h3>
            <p className="mt-1 text-xs text-slate-500">
              Thresholds are stored in <span className="font-mono">alert_rules</span>{" "}
              and alerts in <span className="font-mono">tardiness_alerts</span>.
              Saving re-evaluates them; Refresh re-runs the evaluation manually.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void refreshAlerts()}
            disabled={busy}
            className="rounded-lg border border-slate-300 bg-white/90 px-3 py-1.5 text-xs font-semibold text-slate-700 shadow-sm transition-colors hover:bg-white disabled:opacity-50"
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
              className="mt-1 w-full rounded-xl border border-slate-300 bg-white/90 px-3.5 py-2.5 text-sm shadow-sm outline-none transition placeholder:text-slate-400 focus:border-blue-600 focus:ring-4 focus:ring-blue-500/15 disabled:opacity-60"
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
              className="mt-1 w-full rounded-xl border border-slate-300 bg-white/90 px-3.5 py-2.5 text-sm shadow-sm outline-none transition placeholder:text-slate-400 focus:border-blue-600 focus:ring-4 focus:ring-blue-500/15 disabled:opacity-60"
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
            className="mt-3 rounded-xl bg-gradient-to-r from-blue-700 to-blue-600 px-4 py-2.5 text-sm font-semibold text-white shadow-md shadow-blue-700/20 transition hover:from-blue-800 hover:to-blue-700 disabled:opacity-50"
          >
            {busy ? "Saving…" : "Save settings"}
          </button>
        ) : (
          <p className="mt-3 text-xs text-slate-500">
            Only administrators can change alert settings.
          </p>
        )}

        {notice && (
          <p
            role="status"
            className={`mt-3 rounded-xl px-3.5 py-2.5 text-sm ${
              notice.kind === "ok"
                ? "border border-blue-200 bg-blue-50 text-blue-700"
                : "border border-red-200 bg-red-50 text-red-700"
            }`}
          >
            {notice.text}
          </p>
        )}
      </form>

      <div className="mt-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h3 className="text-base font-semibold text-slate-900">
            Persisted alerts ({visibleAlerts.length})
          </h3>
          <p className="mt-1 text-xs text-slate-500">
            {activeCount} unresolved · threshold {threshold} late arrivals all-time,
            or increasing over {trendWindow} consecutive weeks.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={gradeFilter}
            onChange={(e) => setGradeFilter(e.target.value)}
            className="rounded-xl border border-slate-300 bg-white/90 px-3 py-1.5 text-sm shadow-sm outline-none transition focus:border-blue-600 focus:ring-4 focus:ring-blue-500/15"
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
            className="rounded-xl border border-slate-300 bg-white/90 px-3 py-1.5 text-sm shadow-sm outline-none transition focus:border-blue-600 focus:ring-4 focus:ring-blue-500/15"
          >
            <option value="">All sections</option>
            {sectionOptions.map((section) => (
              <option key={section} value={section}>
                {section}
              </option>
            ))}
          </select>
          <label className="flex items-center gap-2 text-xs text-slate-600">
            <input
              type="checkbox"
              checked={showResolved}
              onChange={(e) => setShowResolved(e.target.checked)}
            />
            Show resolved
          </label>
        </div>
      </div>

      <div className="mt-3 overflow-x-auto rounded-2xl border border-white/70 bg-white/95 shadow-[0_12px_40px_-16px_rgba(30,64,175,0.35)]">
        <table className="w-full text-sm">
          <thead className="bg-gradient-to-r from-slate-50 to-blue-50/60 text-left text-xs uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-4 py-3 font-medium">Student</th>
              <th className="px-4 py-3 font-medium">Grade / Section</th>
              <th className="px-4 py-3 font-medium">Rule</th>
              <th className="px-4 py-3 font-medium">Late count</th>
              <th className="px-4 py-3 font-medium">Period</th>
              <th className="px-4 py-3 font-medium">Status</th>
              <th className="px-4 py-3 font-medium">Recorded</th>
              <th className="px-4 py-3 font-medium">Actions</th>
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
                  className="border-t border-slate-200/70 align-top transition-colors hover:bg-blue-50/30"
                >
                  <td className="px-4 py-3">
                    {row.students
                      ? formatStudentName(row.students)
                      : "Unknown student"}
                  </td>
                  <td className="px-4 py-3">
                    {[row.sections?.grade_level, row.sections?.section_name]
                      .filter(Boolean)
                      .join(" · ") || "—"}
                  </td>
                  <td className="px-4 py-3">{row.alert_rules?.rule_name ?? "—"}</td>
                  <td className="px-4 py-3 tabular-nums">{row.late_count}</td>
                  <td className="px-4 py-3 tabular-nums">
                    {periodStart} → {periodEnd}
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={
                        resolved
                          ? "rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-xs font-medium text-slate-600"
                          : acknowledged
                            ? "rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-700"
                            : "rounded-full border border-red-200 bg-red-50 px-2.5 py-0.5 text-xs font-medium text-red-700"
                      }
                    >
                      {row.status}
                    </span>
                  </td>
                  <td className="px-4 py-3 tabular-nums">
                    {formatPhtTime(row.created_at)}
                  </td>
                  <td className="px-4 py-3">
                    {resolved ? (
                      <span className="text-xs text-slate-500">
                        {row.resolution_notes ?? "Resolved"}
                      </span>
                    ) : (
                      <div className="flex flex-wrap gap-1">
                        <button
                          type="button"
                          onClick={() => void reviewAlert(row, "acknowledge")}
                          disabled={reviewingId === row.id}
                          className="rounded-lg border border-slate-300 bg-white/90 px-2.5 py-1 text-xs font-semibold text-slate-700 transition-colors hover:bg-white disabled:opacity-50"
                        >
                          Acknowledge
                        </button>
                        <button
                          type="button"
                          onClick={() => void reviewAlert(row, "resolve")}
                          disabled={reviewingId === row.id}
                          className="rounded-lg bg-gradient-to-r from-blue-700 to-blue-600 px-2.5 py-1 text-xs font-semibold text-white shadow-sm transition hover:from-blue-800 hover:to-blue-700 disabled:opacity-50"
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
                <td colSpan={8} className="px-4 py-6 text-center text-slate-500">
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
