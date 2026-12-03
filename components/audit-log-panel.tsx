"use client";

import { useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import type { AuditLogRow } from "@/lib/types";
import { formatPhtTime } from "@/lib/types";

const PAGE_SIZE = 25;

const ENTITY_OPTIONS = [
  "",
  "attendance",
  "students",
  "sections",
  "student_enrollments",
  "system_settings",
  "alert_rules",
  "tardiness_alerts",
  "profiles",
  "calendar_exceptions",
];

const ACTION_OPTIONS = ["", "INSERT", "UPDATE", "DELETE"];

async function fetchPage(
  page: number,
  entityType: string,
  action: string,
): Promise<{ rows: AuditLogRow[]; count: number | null; error: string | null }> {
  const supabase = createClient();
  let query = supabase
    .from("audit_logs")
    .select(
      "id, entity_type, entity_id, action, old_values, new_values, reason, performed_by, performed_at, profiles!audit_logs_performed_by_fkey(full_name)",
      { count: "exact" },
    )
    .order("performed_at", { ascending: false })
    .order("id", { ascending: false })
    .range(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE - 1);

  if (entityType) query = query.eq("entity_type", entityType);
  if (action) query = query.eq("action", action);

  const { data, count, error } = await query;

  if (error) return { rows: [], count: null, error: error.message };
  return {
    rows: (data ?? []) as unknown as AuditLogRow[],
    count: count ?? 0,
    error: null,
  };
}

function describeChange(row: AuditLogRow): string {
  if (row.action === "INSERT" && row.new_values) {
    return summarize(row.new_values);
  }
  if (row.action === "DELETE" && row.old_values) {
    return summarize(row.old_values);
  }
  if (row.old_values && row.new_values) {
    const oldKeys = Object.keys(row.old_values);
    const newKeys = Object.keys(row.new_values);
    const keys = [...new Set([...oldKeys, ...newKeys])].filter(
      (key) =>
        JSON.stringify(row.old_values?.[key]) !==
        JSON.stringify(row.new_values?.[key]),
    );
    if (keys.length === 0) return "No field changes";
    return keys
      .slice(0, 6)
      .map((key) => {
        const before = formatValue(row.old_values?.[key]);
        const after = formatValue(row.new_values?.[key]);
        return `${key}: ${before} → ${after}`;
      })
      .join("; ");
  }
  return "—";
}

function formatValue(value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (typeof value === "string") return value === "" ? '""' : value;
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

function summarize(values: Record<string, unknown>): string {
  const keys = Object.keys(values).slice(0, 6);
  if (keys.length === 0) return "—";
  return keys.map((key) => `${key}: ${formatValue(values[key])}`).join("; ");
}

export function AuditLogPanel() {
  const [rows, setRows] = useState<AuditLogRow[]>([]);
  const [count, setCount] = useState(0);
  const [page, setPage] = useState(0);
  const [entityType, setEntityType] = useState("");
  const [action, setAction] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const pageCount = Math.max(1, Math.ceil(count / PAGE_SIZE));

  useEffect(() => {
    let active = true;

    fetchPage(page, entityType, action).then((result) => {
      if (!active) return;
      setLoading(false);
      if (result.error) {
        setError(result.error);
        setRows([]);
        return;
      }
      setError(null);
      setRows(result.rows);
      setCount(result.count ?? 0);
    });

    return () => {
      active = false;
    };
  }, [page, entityType, action, reloadKey]);

  const summary = useMemo(() => {
    const actions = new Set(rows.map((row) => row.action));
    return `${rows.length} of ${count} entries · ${[...actions].join(", ") || "no actions"}`;
  }, [rows, count]);

  if (error) {
    return (
      <p className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700">
        {error}
      </p>
    );
  }

  return (
    <div>
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-sm">
          Table
          <select
            value={entityType}
            onChange={(e) => {
              setLoading(true);
              setEntityType(e.target.value);
              setPage(0);
            }}
            className="mt-1 block rounded-xl border border-slate-300 bg-white/90 px-3.5 py-2.5 text-sm shadow-sm outline-none transition placeholder:text-slate-400 focus:border-blue-600 focus:ring-4 focus:ring-blue-500/15"
          >
            {ENTITY_OPTIONS.map((value) => (
              <option key={value || "all"} value={value}>
                {value || "All tables"}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm">
          Action
          <select
            value={action}
            onChange={(e) => {
              setLoading(true);
              setAction(e.target.value);
              setPage(0);
            }}
            className="mt-1 block rounded-xl border border-slate-300 bg-white/90 px-3.5 py-2.5 text-sm shadow-sm outline-none transition placeholder:text-slate-400 focus:border-blue-600 focus:ring-4 focus:ring-blue-500/15"
          >
            {ACTION_OPTIONS.map((value) => (
              <option key={value || "all"} value={value}>
                {value || "All actions"}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          onClick={() => {
            setLoading(true);
            setPage(0);
            setReloadKey((key) => key + 1);
          }}
          className="rounded-xl border border-slate-300 bg-white/90 px-4 py-2.5 text-sm font-semibold text-slate-700 shadow-sm transition-colors hover:bg-white"
        >
          Reload
        </button>
      </div>

      <p className="mt-3 text-xs text-slate-500">{summary}</p>

      <div className="mt-3 overflow-x-auto rounded-2xl border border-white/70 bg-white/95 shadow-[0_12px_40px_-16px_rgba(30,64,175,0.35)]">
        <table className="w-full text-sm">
          <thead className="bg-gradient-to-r from-slate-50 to-blue-50/60 text-left text-xs uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-4 py-3 font-medium">When (PHT)</th>
              <th className="px-4 py-3 font-medium">By</th>
              <th className="px-4 py-3 font-medium">Table</th>
              <th className="px-4 py-3 font-medium">Action</th>
              <th className="px-4 py-3 font-medium">Changes</th>
              <th className="px-4 py-3 font-medium">Reason</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr
                key={row.id}
                className="border-t border-slate-200/70 align-top transition-colors hover:bg-blue-50/30"
              >
                <td className="px-4 py-3 tabular-nums whitespace-nowrap">
                  {formatPhtTime(row.performed_at)}
                </td>
                <td className="px-4 py-3 whitespace-nowrap">
                  {row.profiles?.full_name ?? (
                    <span className="text-slate-500">system</span>
                  )}
                </td>
                <td className="px-4 py-3 font-mono text-xs">
                  {row.entity_type}
                </td>
                <td className="px-4 py-3">
                  <span
                    className={
                      row.action === "DELETE"
                        ? "rounded-full border border-red-200 bg-red-50 px-2.5 py-0.5 text-xs font-medium text-red-700"
                        : row.action === "INSERT"
                          ? "rounded-full border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-xs font-medium text-blue-700"
                          : "rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-700"
                    }
                  >
                    {row.action.toLowerCase()}
                  </span>
                </td>
                <td className="px-4 py-3 text-xs text-slate-600">
                  {describeChange(row)}
                </td>
                <td className="px-4 py-3 text-xs text-slate-600">
                  {row.reason ?? "—"}
                </td>
              </tr>
            ))}
            {!loading && rows.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-6 text-center text-slate-500">
                  No audit entries match the filters.
                </td>
              </tr>
            )}
            {loading && (
              <tr>
                <td colSpan={6} className="px-4 py-6 text-center text-slate-500">
                  Loading…
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="mt-3 flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => {
            setLoading(true);
            setPage((current) => Math.max(0, current - 1));
          }}
          disabled={page === 0 || loading}
          className="rounded-lg border border-slate-300 bg-white/90 px-3 py-1.5 text-sm font-semibold text-slate-700 shadow-sm transition-colors hover:bg-white disabled:opacity-50"
        >
          Previous
        </button>
        <span className="text-xs text-slate-500">
          Page {page + 1} of {pageCount}
        </span>
        <button
          type="button"
          onClick={() => {
            setLoading(true);
            setPage((current) => Math.min(pageCount - 1, current + 1));
          }}
          disabled={page >= pageCount - 1 || loading}
          className="rounded-lg border border-slate-300 bg-white/90 px-3 py-1.5 text-sm font-semibold text-slate-700 shadow-sm transition-colors hover:bg-white disabled:opacity-50"
        >
          Next
        </button>
      </div>
    </div>
  );
}
