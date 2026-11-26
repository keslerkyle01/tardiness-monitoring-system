import { Suspense } from "react";
import { AttendanceManager } from "@/components/attendance-manager";
import { WorkspaceShell } from "@/components/workspace-shell";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

export default function AdminPage() {
  return (
    <Suspense
      fallback={<p className="text-sm text-zinc-500">Loading workspace…</p>}
    >
      <AdminWorkspace />
    </Suspense>
  );
}

async function AdminWorkspace() {
  const { fullName } = await requireRole("admin");
  const supabase = await createClient();

  const today = new Date().toLocaleDateString("en-CA", {
    timeZone: "Asia/Manila",
  });

  const [students, arrivals, lates] = await Promise.all([
    supabase
      .from("students")
      .select("school_id", { count: "exact", head: true })
      .eq("is_active", true),
    supabase
      .from("attendance")
      .select("id", { count: "exact", head: true })
      .eq("attendance_date", today)
      .is("voided_at", null),
    supabase
      .from("attendance")
      .select("id", { count: "exact", head: true })
      .eq("attendance_date", today)
      .eq("status", "late")
      .is("voided_at", null),
  ]);

  const stats = [
    { label: "Active students", value: students.count ?? 0 },
    { label: `Arrivals today (${today})`, value: arrivals.count ?? 0 },
    { label: "Late today", value: lates.count ?? 0 },
  ];

  return (
    <WorkspaceShell title="Admin Workspace" roleLabel="Administrator" fullName={fullName}>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        {stats.map((stat) => (
          <div
            key={stat.label}
            className="rounded-xl border border-black/10 p-5 dark:border-white/10"
          >
            <p className="text-sm text-zinc-500 dark:text-zinc-400">
              {stat.label}
            </p>
            <p className="mt-2 text-3xl font-semibold tabular-nums">
              {stat.value}
            </p>
          </div>
        ))}
      </div>
      <p className="mt-6 text-sm text-zinc-500 dark:text-zinc-400">
        Full attendance management, audit log viewer, and account administration
        will be built in the attendance-management phase.
      </p>

      <h2 className="mt-8 text-base font-semibold">Attendance management</h2>
      <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
        Review any day&apos;s arrivals, correct an encoded time, or void a record.
        Every change is written to the audit log.
      </p>
      <AttendanceManager />
    </WorkspaceShell>
  );
}
