"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { createClient } from "@/lib/supabase/client";
import { addDays } from "@/lib/period";
import type {
  EnrollmentRecord,
  SectionRecord,
  StudentRecord,
} from "@/lib/types";
import { todayPht } from "@/lib/types";

type Notice = { kind: "ok" | "error"; text: string } | null;

type StudentDraft = {
  school_id: string;
  first_name: string;
  middle_name: string;
  last_name: string;
  section_id: string;
};

type SectionDraft = {
  grade_level: string;
  section_name: string;
  school_year: string;
};

const EMPTY_STUDENT: StudentDraft = {
  school_id: "",
  first_name: "",
  middle_name: "",
  last_name: "",
  section_id: "",
};

const INPUT_CLASS =
  "mt-1 w-full rounded-md border border-black/15 bg-transparent px-3 py-2 outline-none focus:border-black/40 dark:border-white/20 dark:focus:border-white/50";

const SELECT_FIELDS =
  "id, school_id, first_name, middle_name, last_name, is_active";

async function fetchData(): Promise<{
  students: StudentRecord[];
  sections: SectionRecord[];
  enrollments: EnrollmentRecord[];
  error: string | null;
}> {
  const supabase = createClient();
  const [studentsResult, sectionsResult, enrollmentsResult] = await Promise.all([
    supabase.from("students").select(SELECT_FIELDS).order("school_id"),
    supabase
      .from("sections")
      .select("id, grade_level, section_name, school_year, is_active")
      .order("grade_level")
      .order("section_name"),
    supabase
      .from("student_enrollments")
      .select(
        "id, student_id, section_id, start_date, end_date, is_active, sections(grade_level, section_name, school_year)",
      ),
  ]);

  if (studentsResult.error) {
    return { students: [], sections: [], enrollments: [], error: studentsResult.error.message };
  }
  if (sectionsResult.error) {
    return { students: [], sections: [], enrollments: [], error: sectionsResult.error.message };
  }
  if (enrollmentsResult.error) {
    return { students: [], sections: [], enrollments: [], error: enrollmentsResult.error.message };
  }

  return {
    students: (studentsResult.data ?? []) as StudentRecord[],
    sections: (sectionsResult.data ?? []) as SectionRecord[],
    enrollments: (enrollmentsResult.data ?? []) as EnrollmentRecord[],
    error: null,
  };
}

function currentEnrollmentOf(
  enrollments: EnrollmentRecord[],
  studentId: string,
  today: string,
): EnrollmentRecord | null {
  return (
    enrollments
      .filter(
        (enrollment) =>
          enrollment.student_id === studentId &&
          enrollment.is_active &&
          enrollment.start_date <= today &&
          (enrollment.end_date === null || enrollment.end_date >= today),
      )
      .sort((a, b) => b.start_date.localeCompare(a.start_date))[0] ?? null
  );
}

function sectionLabel(section: SectionRecord | undefined): string {
  if (!section) return "—";
  return `${section.grade_level} · ${section.section_name} (${section.school_year})`;
}

function defaultSchoolYear(today: string): string {
  const [year, month] = today.split("-").map(Number);
  const start = month >= 6 ? year : year - 1;
  return `${start}-${start + 1}`;
}

export function StudentManager() {
  const today = todayPht();

  const [students, setStudents] = useState<StudentRecord[]>([]);
  const [sections, setSections] = useState<SectionRecord[]>([]);
  const [enrollments, setEnrollments] = useState<EnrollmentRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<Notice>(null);
  const [busy, setBusy] = useState(false);

  const [form, setForm] = useState<StudentDraft>(EMPTY_STUDENT);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<StudentDraft>(EMPTY_STUDENT);

  const [sectionForm, setSectionForm] = useState<SectionDraft>({
    grade_level: "",
    section_name: "",
    school_year: defaultSchoolYear(today),
  });

  useEffect(() => {
    let active = true;
    fetchData().then((result) => {
      if (!active) return;
      setLoading(false);
      if (result.error) {
        setNotice({ kind: "error", text: result.error });
        return;
      }
      setStudents(result.students);
      setSections(result.sections);
      setEnrollments(result.enrollments);
    });
    return () => {
      active = false;
    };
  }, []);

  const activeSections = useMemo(
    () => sections.filter((section) => section.is_active),
    [sections],
  );

  const sectionById = useMemo(() => {
    const map = new Map<string, SectionRecord>();
    for (const section of sections) map.set(section.id, section);
    return map;
  }, [sections]);

  async function reload() {
    setLoading(true);
    const result = await fetchData();
    setLoading(false);
    if (result.error) {
      setNotice({ kind: "error", text: result.error });
      return;
    }
    setStudents(result.students);
    setSections(result.sections);
    setEnrollments(result.enrollments);
  }

  function updateForm(field: keyof StudentDraft, value: string) {
    setForm((current) => ({ ...current, [field]: value }));
  }

  function updateDraft(field: keyof StudentDraft, value: string) {
    setDraft((current) => ({ ...current, [field]: value }));
  }

  async function addSection(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setNotice(null);

    const supabase = createClient();
    const { error } = await supabase.from("sections").insert({
      grade_level: sectionForm.grade_level.trim(),
      section_name: sectionForm.section_name.trim().toUpperCase(),
      school_year: sectionForm.school_year.trim(),
      is_active: true,
    });

    setBusy(false);
    if (error) {
      setNotice({ kind: "error", text: error.message });
      return;
    }

    setNotice({ kind: "ok", text: "Section added." });
    setSectionForm({
      grade_level: "",
      section_name: "",
      school_year: sectionForm.school_year,
    });
    await reload();
  }

  async function addStudent(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setNotice(null);

    const supabase = createClient();
    const { data: created, error } = await supabase
      .from("students")
      .insert({
        school_id: form.school_id.trim().toUpperCase(),
        first_name: form.first_name.trim(),
        middle_name: form.middle_name.trim() || null,
        last_name: form.last_name.trim(),
      })
      .select("id")
      .single();

    if (error) {
      setBusy(false);
      setNotice({ kind: "error", text: error.message });
      return;
    }

    if (form.section_id) {
      const { error: enrollmentError } = await supabase
        .from("student_enrollments")
        .insert({
          student_id: created.id,
          section_id: form.section_id,
          start_date: today,
          is_active: true,
        });

      setBusy(false);
      if (enrollmentError) {
        setNotice({
          kind: "error",
          text: `Student created, but enrollment failed: ${enrollmentError.message}`,
        });
        setForm(EMPTY_STUDENT);
        await reload();
        return;
      }
    } else {
      setBusy(false);
    }

    setNotice({
      kind: "ok",
      text: `Registered ${form.first_name} ${form.last_name} (${form.school_id.trim().toUpperCase()}).`,
    });
    setForm(EMPTY_STUDENT);
    await reload();
  }

  function startEdit(student: StudentRecord) {
    const current = currentEnrollmentOf(enrollments, student.id, today);
    setEditingId(student.id);
    setDraft({
      school_id: student.school_id,
      first_name: student.first_name,
      middle_name: student.middle_name ?? "",
      last_name: student.last_name,
      section_id: current?.section_id ?? "",
    });
    setNotice(null);
  }

  async function saveEdit(id: string) {
    setBusy(true);
    setNotice(null);

    const supabase = createClient();
    const { error } = await supabase
      .from("students")
      .update({
        school_id: draft.school_id.trim().toUpperCase(),
        first_name: draft.first_name.trim(),
        middle_name: draft.middle_name.trim() || null,
        last_name: draft.last_name.trim(),
      })
      .eq("id", id);

    if (error) {
      setBusy(false);
      setNotice({ kind: "error", text: error.message });
      return;
    }

    const current = currentEnrollmentOf(enrollments, id, today);
    const sectionChanged = (current?.section_id ?? "") !== draft.section_id;

    if (sectionChanged) {
      if (current) {
        await supabase
          .from("student_enrollments")
          .update({ is_active: false, end_date: addDays(today, -1) })
          .eq("id", current.id);
      }

      if (draft.section_id) {
        await supabase.from("student_enrollments").insert({
          student_id: id,
          section_id: draft.section_id,
          start_date: today,
          is_active: true,
        });
      }
    }

    setBusy(false);
    setEditingId(null);
    setNotice({ kind: "ok", text: "Student updated." });
    await reload();
  }

  async function toggleActive(student: StudentRecord) {
    setBusy(true);
    setNotice(null);

    const supabase = createClient();
    const { error } = await supabase
      .from("students")
      .update({ is_active: !student.is_active })
      .eq("id", student.id);

    if (error) {
      setBusy(false);
      setNotice({ kind: "error", text: error.message });
      return;
    }

    if (student.is_active) {
      await supabase
        .from("student_enrollments")
        .update({ is_active: false, end_date: today })
        .eq("student_id", student.id)
        .eq("is_active", true);
    }

    setBusy(false);
    setNotice({
      kind: "ok",
      text: student.is_active
        ? `${student.school_id} deactivated.`
        : `${student.school_id} reactivated. Assign a section via Edit if needed.`,
    });
    await reload();
  }

  if (loading) {
    return <p className="text-sm text-zinc-500">Loading students…</p>;
  }

  return (
    <div>
      <form
        onSubmit={addSection}
        className="rounded-xl border border-black/10 p-5 dark:border-white/10"
      >
        <h3 className="text-sm font-semibold">Add a section</h3>
        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <label className="text-sm">
            Grade level
            <input
              value={sectionForm.grade_level}
              onChange={(e) =>
                setSectionForm((current) => ({
                  ...current,
                  grade_level: e.target.value,
                }))
              }
              placeholder="e.g. Grade 10"
              required
              className={INPUT_CLASS}
            />
          </label>
          <label className="text-sm">
            Section
            <input
              value={sectionForm.section_name}
              onChange={(e) =>
                setSectionForm((current) => ({
                  ...current,
                  section_name: e.target.value,
                }))
              }
              placeholder="e.g. A"
              required
              className={INPUT_CLASS}
            />
          </label>
          <label className="text-sm">
            School year
            <input
              value={sectionForm.school_year}
              onChange={(e) =>
                setSectionForm((current) => ({
                  ...current,
                  school_year: e.target.value,
                }))
              }
              required
              className={INPUT_CLASS}
            />
          </label>
        </div>
        <button
          type="submit"
          disabled={
            busy ||
            sectionForm.grade_level.trim().length === 0 ||
            sectionForm.section_name.trim().length === 0 ||
            sectionForm.school_year.trim().length === 0
          }
          className="mt-3 rounded-md border border-black/15 px-4 py-2 text-sm font-medium transition-colors hover:bg-black/[.04] disabled:opacity-50 dark:border-white/20 dark:hover:bg-white/[.06]"
        >
          {busy ? "Saving…" : "Add section"}
        </button>
      </form>

      <form
        onSubmit={addStudent}
        className="mt-6 rounded-xl border border-black/10 p-5 dark:border-white/10"
      >
        <h3 className="text-sm font-semibold">Register a student</h3>
        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6">
          <label className="text-sm">
            School ID
            <input
              value={form.school_id}
              onChange={(e) => updateForm("school_id", e.target.value)}
              placeholder="e.g. 2026-0001"
              required
              className={`${INPUT_CLASS} font-mono uppercase`}
            />
          </label>
          <label className="text-sm">
            First name
            <input
              value={form.first_name}
              onChange={(e) => updateForm("first_name", e.target.value)}
              required
              className={INPUT_CLASS}
            />
          </label>
          <label className="text-sm">
            Middle name
            <input
              value={form.middle_name}
              onChange={(e) => updateForm("middle_name", e.target.value)}
              className={INPUT_CLASS}
            />
          </label>
          <label className="text-sm">
            Last name
            <input
              value={form.last_name}
              onChange={(e) => updateForm("last_name", e.target.value)}
              required
              className={INPUT_CLASS}
            />
          </label>
          <label className="text-sm sm:col-span-2">
            Section
            <select
              value={form.section_id}
              onChange={(e) => updateForm("section_id", e.target.value)}
              className={INPUT_CLASS}
            >
              <option value="">No section yet</option>
              {activeSections.map((section) => (
                <option key={section.id} value={section.id}>
                  {sectionLabel(section)}
                </option>
              ))}
            </select>
          </label>
        </div>
        <button
          type="submit"
          disabled={
            busy ||
            form.school_id.trim().length === 0 ||
            form.first_name.trim().length === 0 ||
            form.last_name.trim().length === 0
          }
          className="mt-3 rounded-md bg-foreground px-4 py-2 text-sm font-medium text-background transition-opacity hover:opacity-90 disabled:opacity-50"
        >
          {busy ? "Saving…" : "Register student"}
        </button>
      </form>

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

      <div className="mt-6 flex items-center justify-between">
        <h3 className="text-sm font-semibold">Registered students ({students.length})</h3>
        <button
          type="button"
          onClick={() => void reload()}
          className="rounded-md border border-black/15 px-3 py-1.5 text-xs font-medium transition-colors hover:bg-black/[.04] dark:border-white/20 dark:hover:bg-white/[.06]"
        >
          Refresh
        </button>
      </div>

      <div className="mt-3 overflow-x-auto rounded-xl border border-black/10 dark:border-white/10">
        <table className="w-full text-sm">
          <thead className="bg-black/[.04] text-left dark:bg-white/[.05]">
            <tr>
              <th className="px-4 py-2.5 font-medium">School ID</th>
              <th className="px-4 py-2.5 font-medium">Name</th>
              <th className="px-4 py-2.5 font-medium">Grade / Section</th>
              <th className="px-4 py-2.5 font-medium">Status</th>
              <th className="px-4 py-2.5 font-medium">Actions</th>
            </tr>
          </thead>
          <tbody>
            {students.map((student) => {
              const editing = editingId === student.id;
              const current = currentEnrollmentOf(enrollments, student.id, today);
              const currentSection = current
                ? sectionById.get(current.section_id)
                : undefined;

              return (
                <tr
                  key={student.id}
                  className="border-t border-black/10 align-top dark:border-white/10"
                >
                  <td className="px-4 py-2.5">
                    {editing ? (
                      <input
                        value={draft.school_id}
                        onChange={(e) => updateDraft("school_id", e.target.value)}
                        className="w-full rounded-md border border-black/15 bg-transparent px-2 py-1 font-mono uppercase outline-none focus:border-black/40 dark:border-white/20 dark:focus:border-white/50"
                      />
                    ) : (
                      <span className="font-mono">{student.school_id}</span>
                    )}
                  </td>
                  <td className="px-4 py-2.5">
                    {editing ? (
                      <div className="flex flex-col gap-1">
                        <input
                          value={draft.first_name}
                          onChange={(e) => updateDraft("first_name", e.target.value)}
                          placeholder="First name"
                          className="w-full rounded-md border border-black/15 bg-transparent px-2 py-1 outline-none focus:border-black/40 dark:border-white/20 dark:focus:border-white/50"
                        />
                        <input
                          value={draft.middle_name}
                          onChange={(e) => updateDraft("middle_name", e.target.value)}
                          placeholder="Middle name"
                          className="w-full rounded-md border border-black/15 bg-transparent px-2 py-1 outline-none focus:border-black/40 dark:border-white/20 dark:focus:border-white/50"
                        />
                        <input
                          value={draft.last_name}
                          onChange={(e) => updateDraft("last_name", e.target.value)}
                          placeholder="Last name"
                          className="w-full rounded-md border border-black/15 bg-transparent px-2 py-1 outline-none focus:border-black/40 dark:border-white/20 dark:focus:border-white/50"
                        />
                      </div>
                    ) : (
                      [student.first_name, student.middle_name, student.last_name]
                        .filter(Boolean)
                        .join(" ")
                    )}
                  </td>
                  <td className="px-4 py-2.5">
                    {editing ? (
                      <select
                        value={draft.section_id}
                        onChange={(e) => updateDraft("section_id", e.target.value)}
                        className="w-full rounded-md border border-black/15 bg-transparent px-2 py-1 outline-none focus:border-black/40 dark:border-white/20 dark:focus:border-white/50"
                      >
                        <option value="">No section</option>
                        {activeSections.map((section) => (
                          <option key={section.id} value={section.id}>
                            {sectionLabel(section)}
                          </option>
                        ))}
                      </select>
                    ) : (
                      sectionLabel(currentSection)
                    )}
                  </td>
                  <td className="px-4 py-2.5">
                    <span
                      className={
                        student.is_active
                          ? "rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300"
                          : "rounded-full bg-zinc-100 px-2 py-0.5 text-xs font-medium text-zinc-600 dark:bg-white/10 dark:text-zinc-400"
                      }
                    >
                      {student.is_active ? "Active" : "Inactive"}
                    </span>
                  </td>
                  <td className="px-4 py-2.5">
                    {editing ? (
                      <div className="flex gap-1">
                        <button
                          type="button"
                          onClick={() => void saveEdit(student.id)}
                          disabled={busy}
                          className="rounded-md bg-foreground px-2.5 py-1 text-xs font-medium text-background disabled:opacity-50"
                        >
                          Save
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className="rounded-md border border-black/15 px-2.5 py-1 text-xs font-medium dark:border-white/20"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <div className="flex gap-1">
                        <button
                          type="button"
                          onClick={() => startEdit(student)}
                          className="rounded-md border border-black/15 px-2.5 py-1 text-xs font-medium transition-colors hover:bg-black/[.04] dark:border-white/20 dark:hover:bg-white/[.06]"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => void toggleActive(student)}
                          disabled={busy}
                          className="rounded-md border border-black/15 px-2.5 py-1 text-xs font-medium transition-colors hover:bg-black/[.04] disabled:opacity-50 dark:border-white/20 dark:hover:bg-white/[.06]"
                        >
                          {student.is_active ? "Deactivate" : "Reactivate"}
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
            {students.length === 0 && (
              <tr>
                <td colSpan={5} className="px-4 py-6 text-center text-zinc-500">
                  No students registered yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}