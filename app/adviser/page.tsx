import { Suspense } from "react";
import { AdviserExcuseList } from "@/components/adviser-excuse-list";
import { WorkspaceShell } from "@/components/workspace-shell";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

export default function AdviserPage() {
  return (
    <Suspense
      fallback={<p className="text-sm text-zinc-500">Loading workspace…</p>}
    >
      <AdviserWorkspace />
    </Suspense>
  );
}

async function AdviserWorkspace() {
  const { fullName } = await requireRole("adviser");
  const supabase = await createClient();

  const [studentsResult, sectionsResult] = await Promise.all([
    supabase
      .from("students")
      .select("school_id, first_name, last_name")
      .eq("is_active", true)
      .order("school_id"),
    supabase
      .from("adviser_sections")
      .select("sections(grade_level, section_name)"),
  ]);

  const students = studentsResult.data ?? [];
  type SectionInfo = { grade_level: string; section_name: string };
  const sectionLabels = (sectionsResult.data ?? [])
    .map((row: { sections: SectionInfo[] | SectionInfo | null }) => {
      const section = Array.isArray(row.sections)
        ? row.sections[0]
        : row.sections;
      return section
        ? `${section.grade_level} - ${section.section_name}`
        : null;
    })
    .filter((label) => Boolean(label));

  return (
    <WorkspaceShell title="Adviser Workspace" roleLabel="Adviser" fullName={fullName}>
      <h2 className="text-base font-semibold">Assigned students</h2>
      <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
        {sectionLabels.length > 0
          ? `Sections: ${sectionLabels.join(", ")}`
          : "No assigned sections."}{" "}
        Excuse and section-scoped views are restricted to these students by RLS.
      </p>
      <div className="mt-4 overflow-hidden rounded-xl border border-black/10 dark:border-white/10">
        <table className="w-full text-sm">
          <thead className="bg-black/[.04] text-left dark:bg-white/[.05]">
            <tr>
              <th className="px-4 py-2.5 font-medium">School ID</th>
              <th className="px-4 py-2.5 font-medium">Name</th>
            </tr>
          </thead>
          <tbody>
            {students.map((student) => (
              <tr
                key={student.school_id}
                className="border-t border-black/10 dark:border-white/10"
              >
                <td className="px-4 py-2.5 font-mono">{student.school_id}</td>
                <td className="px-4 py-2.5">
                  {student.first_name} {student.last_name}
                </td>
              </tr>
            ))}
            {students.length === 0 && (
              <tr>
                <td colSpan={2} className="px-4 py-6 text-center text-zinc-500">
                  No students visible to you.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <h2 className="mt-8 text-base font-semibold">Attendance &amp; excuses</h2>
      <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
        Excusing a late arrival keeps its status as late but marks it excused, so
        tardiness reports can tell the two apart. Only your assigned sections are
        visible.
      </p>
      <AdviserExcuseList />
    </WorkspaceShell>
  );
}
