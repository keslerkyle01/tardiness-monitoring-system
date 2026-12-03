"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { createClient } from "@/lib/supabase/client";
import { StudentImport } from "@/components/student-import";
import { addDays } from "@/lib/period";
import type {
  EnrollmentRecord,
  SectionRecord,
  StudentRecord,
} from "@/lib/types";
import { formatStudentName, middleInitialOf, todayPht } from "@/lib/types";

type Notice = { kind: "ok" | "error"; text: string } | null;

type StudentDraft = {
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

type StatusFilter = "active" | "inactive" | "all";

type EnrollmentWithStudent = EnrollmentRecord & {
  students: StudentRecord | StudentRecord[] | null;
};

const EMPTY_STUDENT: StudentDraft = {
  first_name: "",
  middle_name: "",
  last_name: "",
  section_id: "",
};

const INPUT_CLASS =
  "mt-1 w-full rounded-xl border border-slate-300 bg-white/90 px-3.5 py-2.5 text-sm shadow-sm outline-none transition placeholder:text-slate-400 focus:border-blue-600 focus:ring-4 focus:ring-blue-500/15  ";

async function fetchSections(): Promise<{
  sections: SectionRecord[];
  error: string | null;
}> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("sections")
    .select("id, grade_level, section_name, school_year, is_active")
    .order("grade_level")
    .order("section_name");

  if (error) return { sections: [], error: error.message };
  return { sections: (data ?? []) as SectionRecord[], error: null };
}

async function fetchFilteredStudents(
  sections: SectionRecord[],
  grade: string,
  sectionId: string,
  status: StatusFilter,
): Promise<{
  students: StudentRecord[];
  enrollments: EnrollmentRecord[];
  error: string | null;
}> {
  const sectionIds = sectionId
    ? [sectionId]
    : sections
        .filter((section) => section.is_active && section.grade_level === grade)
        .map((section) => section.id);

  if (sectionIds.length === 0) {
    return { students: [], enrollments: [], error: null };
  }

  const supabase = createClient();
  let query = supabase
    .from("student_enrollments")
    .select(
      "id, student_id, section_id, start_date, end_date, is_active, sections(grade_level, section_name, school_year), students(id, first_name, middle_name, last_name, is_active)",
    )
    .in("section_id", sectionIds)
    .order("start_date", { ascending: false });

  if (status === "active") query = query.eq("is_active", true);
  if (status === "inactive") query = query.eq("is_active", false);

  const { data, error } = await query;

  if (error) return { students: [], enrollments: [], error: error.message };

  const rows = (data ?? []) as unknown as EnrollmentWithStudent[];
  const studentsById = new Map<string, StudentRecord>();
  const enrollments: EnrollmentRecord[] = [];

  for (const row of rows) {
    const student = Array.isArray(row.students)
      ? row.students[0]
      : row.students;
    if (!student) continue;
    if (status === "active" && !student.is_active) continue;
    if (status === "inactive" && student.is_active) continue;

    if (!studentsById.has(student.id)) studentsById.set(student.id, student);
    enrollments.push(row);
  }

  const students = [...studentsById.values()].sort((a, b) =>
    `${a.last_name} ${a.first_name}`.localeCompare(
      `${b.last_name} ${b.first_name}`,
    ),
  );

  return { students, enrollments, error: null };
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

function latestEnrollmentOf(
  enrollments: EnrollmentRecord[],
  studentId: string,
): EnrollmentRecord | null {
  return (
    enrollments
      .filter((enrollment) => enrollment.student_id === studentId)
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

  const [sections, setSections] = useState<SectionRecord[]>([]);
  const [students, setStudents] = useState<StudentRecord[]>([]);
  const [enrollments, setEnrollments] = useState<EnrollmentRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingStudents, setLoadingStudents] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const [busy, setBusy] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);

  const [gradeFilter, setGradeFilter] = useState("");
  const [sectionFilter, setSectionFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("active");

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
    fetchSections().then((result) => {
      if (!active) return;
      setLoading(false);
      if (result.error) {
        setNotice({ kind: "error", text: result.error });
        return;
      }
      setSections(result.sections);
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

  const gradeOptions = useMemo(
    () =>
      [...new Set(activeSections.map((section) => section.grade_level))].sort(
        (a, b) => a.localeCompare(b),
      ),
    [activeSections],
  );

  const sectionOptions = useMemo(
    () =>
      activeSections.filter(
        (section) => !gradeFilter || section.grade_level === gradeFilter,
      ),
    [activeSections, gradeFilter],
  );

  const hasFilter = Boolean(gradeFilter || sectionFilter);

  useEffect(() => {
    if (!hasFilter) return;

    let active = true;
    fetchFilteredStudents(
      sections,
      gradeFilter,
      sectionFilter,
      statusFilter,
    ).then((result) => {
      if (!active) return;
      setLoadingStudents(false);
      if (result.error) {
        setNotice({ kind: "error", text: result.error });
        setStudents([]);
        setEnrollments([]);
        return;
      }
      setStudents(result.students);
      setEnrollments(result.enrollments);
    });

    return () => {
      active = false;
    };
  }, [hasFilter, sections, gradeFilter, sectionFilter, statusFilter, refreshKey]);

  async function reload() {
    setLoading(true);
    const result = await fetchSections();
    setLoading(false);
    if (result.error) {
      setNotice({ kind: "error", text: result.error });
      return;
    }
    setSections(result.sections);
    setRefreshKey((value) => value + 1);
  }

  function updateForm(field: keyof StudentDraft, value: string) {
    setForm((current) => ({ ...current, [field]: value }));
  }

  function updateDraft(field: keyof StudentDraft, value: string) {
    setDraft((current) => ({ ...current, [field]: value }));
  }

  function beginStudentLoad() {
    setLoadingStudents(true);
    setStudents([]);
    setEnrollments([]);
  }

  function changeGrade(value: string) {
    beginStudentLoad();
    setGradeFilter(value);
    const nextSections = activeSections.filter(
      (section) => !value || section.grade_level === value,
    );
    if (
      sectionFilter &&
      !nextSections.some((section) => section.id === sectionFilter)
    ) {
      setSectionFilter("");
    }
  }

  function changeSection(value: string) {
    beginStudentLoad();
    setSectionFilter(value);
  }

  function changeStatus(value: StatusFilter) {
    beginStudentLoad();
    setStatusFilter(value);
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

    if (!form.section_id) {
      setNotice({
        kind: "error",
        text: "Select a section before registering a student.",
      });
      return;
    }

    setBusy(true);
    setNotice(null);

    const supabase = createClient();
    const { data: created, error } = await supabase
      .from("students")
      .insert({
        first_name: form.first_name.trim(),
        middle_name: middleInitialOf(form.middle_name) || null,
        last_name: form.last_name.trim(),
      })
      .select("id")
      .single();

    if (error) {
      setBusy(false);
      setNotice({ kind: "error", text: error.message });
      return;
    }

    const name = formatStudentName({
      first_name: form.first_name.trim(),
      middle_name: middleInitialOf(form.middle_name),
      last_name: form.last_name.trim(),
    });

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

    const section = sectionById.get(form.section_id);
    if (section) {
      beginStudentLoad();
      setStatusFilter("active");
      setGradeFilter(section.grade_level);
      setSectionFilter(section.id);
    }

    setNotice({
      kind: "ok",
      text: `Registered ${name}.`,
    });
    setForm(EMPTY_STUDENT);
    await reload();
  }

  function startEdit(student: StudentRecord) {
    const current =
      currentEnrollmentOf(enrollments, student.id, today) ??
      latestEnrollmentOf(enrollments, student.id);
    setEditingId(student.id);
    setDraft({
      first_name: student.first_name,
      middle_name: middleInitialOf(student.middle_name),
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
        first_name: draft.first_name.trim(),
        middle_name: middleInitialOf(draft.middle_name) || null,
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

    const latest = student.is_active
      ? null
      : latestEnrollmentOf(enrollments, student.id);

    if (student.is_active) {
      await supabase
        .from("student_enrollments")
        .update({ is_active: false, end_date: today })
        .eq("student_id", student.id)
        .eq("is_active", true);
    } else if (latest) {
      await supabase
        .from("student_enrollments")
        .update({ is_active: true, end_date: null, start_date: today })
        .eq("id", latest.id);
    }

    setBusy(false);
    setNotice({
      kind: "ok",
      text: student.is_active
        ? `${formatStudentName(student)} deactivated.`
        : latest
          ? `${formatStudentName(student)} reactivated.`
          : `${formatStudentName(student)} reactivated. Assign a section via Edit.`,
    });
    await reload();
  }

  if (loading) {
    return <p className="text-sm text-slate-500">Loading sections…</p>;
  }

  return (
    <div>
      <form
        onSubmit={addSection}
        className="rounded-2xl border border-white/70 bg-white/95 shadow-[0_12px_40px_-16px_rgba(30,64,175,0.35)] p-5"
      >
        <h3 className="text-base font-semibold text-slate-900">Add a section</h3>
        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <label className="text-sm">
            Grade Level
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
            School Year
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
          className="mt-3 rounded-xl border border-slate-300 bg-white/90 px-4 py-2.5 text-sm font-semibold text-slate-700 shadow-sm transition-colors hover:bg-white disabled:opacity-50"
        >
          {busy ? "Saving…" : "Add section"}
        </button>
      </form>

      <form
        onSubmit={addStudent}
        className="mt-6 rounded-2xl border border-white/70 bg-white/95 shadow-[0_12px_40px_-16px_rgba(30,64,175,0.35)] p-5"
      >
        <h3 className="text-base font-semibold text-slate-900">Register a Student</h3>
        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <label className="text-sm">
            First Name
            <input
              value={form.first_name}
              onChange={(e) => updateForm("first_name", e.target.value)}
              required
              className={INPUT_CLASS}
            />
          </label>
          <label className="text-sm">
            Middle Initial
            <input
              value={form.middle_name}
              onChange={(e) =>
                updateForm("middle_name", middleInitialOf(e.target.value))
              }
              placeholder="e.g. D"
              maxLength={1}
              className={INPUT_CLASS}
            />
          </label>
          <label className="text-sm">
            Last Name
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
              required
              className={INPUT_CLASS}
            >
              <option value="" disabled>
                Select a section
              </option>
              {activeSections.map((section) => (
                <option key={section.id} value={section.id}>
                  {sectionLabel(section)}
                </option>
              ))}
            </select>
          </label>
        </div>
        <p className="mt-2 text-xs text-slate-500">
          {activeSections.length === 0
            ? "Add a section before registering a student."
            : "A section is required so the student appears in the filtered list."}
        </p>
        <button
          type="submit"
          disabled={
            busy ||
            form.first_name.trim().length === 0 ||
            form.last_name.trim().length === 0 ||
            form.section_id.length === 0
          }
          className="mt-3 rounded-xl bg-gradient-to-r from-blue-700 to-blue-600 px-4 py-2.5 text-sm font-semibold text-white shadow-md shadow-blue-700/20 transition hover:from-blue-800 hover:to-blue-700 disabled:opacity-50"
        >
          {busy ? "Saving…" : "Register student"}
        </button>
      </form>

      {notice && (
        <p
          role="status"
          className={`mt-4 rounded-xl px-3.5 py-2.5 text-sm ${
            notice.kind === "ok"
              ? "border border-blue-200 bg-blue-50 text-blue-700"
              : "border border-red-200 bg-red-50 text-red-700"
          }`}
        >
          {notice.text}
        </p>
      )}

      <StudentImport
        sections={sections}
        onImported={() => setRefreshKey((value) => value + 1)}
      />

      <div className="mt-6 rounded-2xl border border-white/70 bg-white/95 shadow-[0_12px_40px_-16px_rgba(30,64,175,0.35)] p-5">
        <h3 className="text-base font-semibold text-slate-900">Find Students</h3>
        <p className="mt-1 text-xs text-slate-500">
          Choose a grade or section to load only its students.
        </p>
        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <label className="text-sm">
            Grade Level
            <select
              value={gradeFilter}
              onChange={(e) => changeGrade(e.target.value)}
              className={INPUT_CLASS}
            >
              <option value="">All grades</option>
              {gradeOptions.map((grade) => (
                <option key={grade} value={grade}>
                  {grade}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm">
            Section
            <select
              value={sectionFilter}
              onChange={(e) => changeSection(e.target.value)}
              className={INPUT_CLASS}
            >
              <option value="">All sections</option>
              {sectionOptions.map((section) => (
                <option key={section.id} value={section.id}>
                  {section.grade_level} · {section.section_name}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm">
            Status
            <select
              value={statusFilter}
              onChange={(e) => changeStatus(e.target.value as StatusFilter)}
              className={INPUT_CLASS}
            >
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
              <option value="all">All</option>
            </select>
          </label>
        </div>
      </div>

      {hasFilter ? (
        <>
          <div className="mt-6 flex items-center justify-between">
            <h3 className="text-base font-semibold text-slate-900">
              Students ({students.length})
            </h3>
            <button
              type="button"
              onClick={() => void reload()}
              className="rounded-lg border border-slate-300 bg-white/90 px-3 py-1.5 text-xs font-semibold text-slate-700 shadow-sm transition-colors hover:bg-white"
            >
              Refresh
            </button>
          </div>

          <div className="mt-3 overflow-x-auto rounded-2xl border border-white/70 bg-white/95 shadow-[0_12px_40px_-16px_rgba(30,64,175,0.35)]">
            <table className="w-full text-sm">
              <thead className="bg-gradient-to-r from-slate-50 to-blue-50/60 text-left text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-4 py-3 font-medium">Name</th>
                  <th className="px-4 py-3 font-medium">Grade / Section</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium">Actions</th>
                </tr>
              </thead>
              <tbody>
                {students.map((student) => {
                  const editing = editingId === student.id;
                  const current =
                    currentEnrollmentOf(enrollments, student.id, today) ??
                    latestEnrollmentOf(enrollments, student.id);
                  const currentSection = current
                    ? sectionById.get(current.section_id)
                    : undefined;

                  return (
                    <tr
                      key={student.id}
                      className="border-t border-slate-200/70 align-top transition-colors hover:bg-blue-50/30"
                    >
                      <td className="px-4 py-3">
                        {editing ? (
                          <div className="flex flex-col gap-1">
                            <input
                              value={draft.first_name}
                              onChange={(e) =>
                                updateDraft("first_name", e.target.value)
                              }
                              placeholder="First name"
                              className="w-full rounded-lg border border-slate-300 bg-white/90 px-2 py-1 text-sm outline-none transition focus:border-blue-600 focus:ring-2 focus:ring-blue-500/15"
                            />
                            <input
                              value={draft.middle_name}
                              onChange={(e) =>
                                updateDraft(
                                  "middle_name",
                                  middleInitialOf(e.target.value),
                                )
                              }
                              placeholder="Middle initial"
                              maxLength={1}
                              className="w-full rounded-lg border border-slate-300 bg-white/90 px-2 py-1 text-sm outline-none transition focus:border-blue-600 focus:ring-2 focus:ring-blue-500/15"
                            />
                            <input
                              value={draft.last_name}
                              onChange={(e) =>
                                updateDraft("last_name", e.target.value)
                              }
                              placeholder="Last name"
                              className="w-full rounded-lg border border-slate-300 bg-white/90 px-2 py-1 text-sm outline-none transition focus:border-blue-600 focus:ring-2 focus:ring-blue-500/15"
                            />
                          </div>
                        ) : (
                          formatStudentName(student)
                        )}
                      </td>
                      <td className="px-4 py-3">
                        {editing ? (
                          <select
                            value={draft.section_id}
                            onChange={(e) =>
                              updateDraft("section_id", e.target.value)
                            }
                            className="w-full rounded-lg border border-slate-300 bg-white/90 px-2 py-1 text-sm outline-none transition focus:border-blue-600 focus:ring-2 focus:ring-blue-500/15"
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
                      <td className="px-4 py-3">
                        <span
                          className={
                            student.is_active
                              ? "rounded-full border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-xs font-medium text-blue-700"
                              : "rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-xs font-medium text-slate-600"
                          }
                        >
                          {student.is_active ? "Active" : "Inactive"}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        {editing ? (
                          <div className="flex gap-1">
                            <button
                              type="button"
                              onClick={() => void saveEdit(student.id)}
                              disabled={busy}
                              className="rounded-lg bg-blue-700 px-2.5 py-1 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-blue-800 disabled:opacity-50"
                            >
                              Save
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingId(null)}
                              className="rounded-lg border border-slate-300 bg-white/90 px-2.5 py-1 text-xs font-semibold text-slate-700 transition-colors hover:bg-white"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <div className="flex gap-1">
                            <button
                              type="button"
                              onClick={() => startEdit(student)}
                              className="rounded-lg border border-slate-300 bg-white/90 px-2.5 py-1 text-xs font-semibold text-slate-700 transition-colors hover:border-blue-200 hover:bg-blue-50 hover:text-blue-700"
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => void toggleActive(student)}
                              disabled={busy}
                              className="rounded-lg border border-slate-300 bg-white/90 px-2.5 py-1 text-xs font-semibold text-slate-700 transition-colors hover:border-blue-200 hover:bg-blue-50 hover:text-blue-700 disabled:opacity-50"
                            >
                              {student.is_active ? "Deactivate" : "Reactivate"}
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {!loadingStudents && students.length === 0 && (
                  <tr>
                    <td colSpan={4} className="px-4 py-6 text-center text-slate-500">
                      No students match this filter.
                    </td>
                  </tr>
                )}
                {loadingStudents && (
                  <tr>
                    <td colSpan={4} className="px-4 py-6 text-center text-slate-500">
                      Loading students…
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <p className="mt-6 rounded-2xl border border-white/70 bg-white/95 px-4 py-10 text-center text-sm text-slate-500 shadow-[0_12px_40px_-16px_rgba(30,64,175,0.35)]">
          Select a grade level or section to view students.
        </p>
      )}
    </div>
  );
}
