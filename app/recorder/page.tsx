import { Suspense } from "react";
import { AttendanceRecorder } from "@/components/attendance-recorder";
import { RecorderTodayList } from "@/components/recorder-today-list";
import { WorkspaceShell } from "@/components/workspace-shell";
import { requireRole } from "@/lib/auth";

export default function RecorderPage() {
  return (
    <Suspense
      fallback={<p className="text-sm text-zinc-500">Loading workspace…</p>}
    >
      <RecorderWorkspace />
    </Suspense>
  );
}

async function RecorderWorkspace() {
  const { fullName } = await requireRole("recorder");

  return (
    <WorkspaceShell title="Recorder Workspace" roleLabel="Recorder" fullName={fullName}>
      <h2 className="text-base font-semibold">Record attendance</h2>
      <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
        Look up a student by school ID, then record a live arrival or encode a
        past arrival manually. The 06:30 PHT cutoff decides on-time vs late.
      </p>
      <AttendanceRecorder />
      <RecorderTodayList />
    </WorkspaceShell>
  );
}
