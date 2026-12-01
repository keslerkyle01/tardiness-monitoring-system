import { Suspense } from "react";
import { connection } from "next/server";
import { DashboardTabs } from "@/components/dashboard-tabs";
import { WorkspaceShell } from "@/components/workspace-shell";
import { requireResearcher } from "@/lib/auth";

export default function DashboardPage() {
  return (
    <Suspense
      fallback={<p className="text-sm text-slate-500">Loading workspace…</p>}
    >
      <DashboardWorkspace />
    </Suspense>
  );
}

async function DashboardWorkspace() {
  await connection();
  const { fullName, role } = await requireResearcher();

  return (
    <WorkspaceShell
      title="Tardiness Monitoring"
      roleLabel={`Researcher · ${role}`}
      fullName={fullName}
    >
      <DashboardTabs role={role} />
    </WorkspaceShell>
  );
}
