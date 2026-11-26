import { Suspense } from "react";
import { StatusBadge } from "@/components/status-badge";
import { WorkspaceShell } from "@/components/workspace-shell";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

export default function StudentPage() {
  return (
    <Suspense
      fallback={<p className="text-sm text-zinc-500">Loading workspace…</p>}
    >
      <StudentWorkspace />
    </Suspense>
  );
}

async function StudentWorkspace() {
  const { fullName, userId } = await requireRole("student");
  const supabase = await createClient();

  const [meResult, attendanceResult] = await Promise.all([
    supabase
      .from("students")
      .select("school_id, first_name, last_name")
      .eq("user_id", userId)
      .maybeSingle(),
    supabase
      .from("attendance")
      .select(
        "attendance_date, recorded_at, applied_cutoff, status, is_excused, excuse_reason, voided_at"
      )
      .order("attendance_date", { ascending: false }),
  ]);

  const me = meResult.data;
  const rows = attendanceResult.data ?? [];

  return (
    <WorkspaceShell title="Student Workspace" roleLabel="Student" fullName={fullName}>
      <h2 className="text-base font-semibold">My attendance</h2>
      <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
        {me
          ? `${me.first_name} ${me.last_name} · ${me.school_id}`
          : "No linked student record."}
      </p>
      <div className="mt-4 overflow-hidden rounded-xl border border-black/10 dark:border-white/10">
        <table className="w-full text-sm">
          <thead className="bg-black/[.04] text-left dark:bg-white/[.05]">
            <tr>
              <th className="px-4 py-2.5 font-medium">Date</th>
              <th className="px-4 py-2.5 font-medium">Arrival (PHT)</th>
              <th className="px-4 py-2.5 font-medium">Status</th>
              <th className="px-4 py-2.5 font-medium">Notes</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const arrivalPht = row.recorded_at
                ? new Date(row.recorded_at).toLocaleString("en-PH", {
                    timeZone: "Asia/Manila",
                    month: "short",
                    day: "numeric",
                    hour: "2-digit",
                    minute: "2-digit",
                    hour12: false,
                  })
                : "—";
              return (
                <tr
                  key={`${row.attendance_date}`}
                  className="border-t border-black/10 dark:border-white/10"
                >
                  <td className="px-4 py-2.5">{row.attendance_date}</td>
                  <td className="px-4 py-2.5 tabular-nums">{arrivalPht}</td>
                  <td className="px-4 py-2.5">
                    <StatusBadge status={row.status} />
                  </td>
                  <td className="px-4 py-2.5 text-zinc-500 dark:text-zinc-400">
                    {row.voided_at
                      ? "Voided"
                      : row.is_excused
                        ? `Excused: ${row.excuse_reason ?? ""}`
                        : ""}
                  </td>
                </tr>
              );
            })}
            {rows.length === 0 && (
              <tr>
                <td colSpan={4} className="px-4 py-6 text-center text-zinc-500">
                  No attendance records yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </WorkspaceShell>
  );
}
