import { expect, test, type Page } from "@playwright/test";
import {
  ADMIN_EMAIL,
  PASSWORD,
  addDays,
  apiClient,
  phtToday,
  recentSchoolDays,
} from "./helpers";
import type { SupabaseClient } from "@supabase/supabase-js";

// One suite = one dedicated E2E student + section; everything is cleaned up
// in afterAll so the live project is left as it was found.
const suffix = Date.now().toString(36).toUpperCase();
const sectionName = `E2E${suffix.slice(-4)}`;
const firstName = "E2E";
const lastName = `Student${suffix.slice(-4)}`;

let sectionId: string | null = null;
let studentId: string | null = null;
let supabase: SupabaseClient | null = null;

async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(ADMIN_EMAIL);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/dashboard/);
  await expect(page.getByRole("tablist")).toBeVisible();
}

test.afterAll(async () => {
  if (!supabase) return;

  if (studentId) {
    const { data: rows } = await supabase
      .from("attendance")
      .select("id")
      .eq("student_id", studentId)
      .is("voided_at", null);
    for (const row of rows ?? []) {
      await supabase.rpc("void_arrival", {
        p_attendance_id: row.id,
      });
    }

    await supabase.rpc("refresh_alerts");

    const { data: alerts } = await supabase
      .from("tardiness_alerts")
      .select("id")
      .eq("student_id", studentId)
      .neq("status", "resolved");
    for (const alert of alerts ?? []) {
      await supabase.rpc("review_alert_action", {
        p_alert_id: alert.id,
        p_action: "resolve",
        p_notes: "E2E cleanup resolve",
      });
    }

    await supabase
      .from("students")
      .update({ is_active: false })
      .eq("id", studentId);
  }

  if (sectionId) {
    await supabase
      .from("sections")
      .update({ is_active: false })
      .eq("id", sectionId);
  }
});

test("unauthenticated visitors are redirected to /login", async ({ page }) => {
  for (const path of ["/dashboard", "/", "/admin", "/recorder"]) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/login/);
  }
});

test("researcher flow: login, add student, record, analytics, review, export", async ({
  page,
}) => {
  test.setTimeout(180_000);

  supabase = await apiClient();

  // --- login ------------------------------------------------------------
  await login(page);
  await expect(page.getByRole("tab", { name: "Records" })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Audit log" })).toBeVisible();

  // --- add a section + register the student -----------------------------
  await page.getByRole("tab", { name: "Students" }).click();
  await expect(page.getByText("Loading sections…")).toBeHidden();

  const sectionForm = page.locator("form").filter({ hasText: "Add a section" });
  await sectionForm.getByLabel("Grade level").fill("E2E Grade");
  await sectionForm.getByLabel("Section").fill(sectionName);
  await sectionForm.getByRole("button", { name: "Add section" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Section added" }),
  ).toBeVisible();

  const { data: section, error: sectionError } = await supabase
    .from("sections")
    .select("id")
    .eq("section_name", sectionName)
    .single();
  expect(sectionError).toBeNull();
  sectionId = section!.id;

  const studentForm = page
    .locator("form")
    .filter({ hasText: "Register a student" });
  await studentForm.getByLabel("First name").fill(firstName);
  await studentForm.getByLabel("Last name").fill(lastName);
  await studentForm.getByLabel("Section").selectOption(sectionId);
  await studentForm.getByRole("button", { name: "Register student" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: `Registered ${firstName}` }),
  ).toBeVisible();

  const { data: student, error: studentError } = await supabase
    .from("students")
    .select("id")
    .eq("first_name", firstName)
    .eq("last_name", lastName)
    .single();
  expect(studentError).toBeNull();
  studentId = student!.id;

  // The UI enrolls from today; backdate so past arrivals are valid, then
  // backfill enough lates to open a threshold alert for THIS student only.
  const { data: enrollment } = await supabase
    .from("student_enrollments")
    .select("id")
    .eq("student_id", studentId)
    .eq("is_active", true)
    .single();
  expect(enrollment).not.toBeNull();
  await supabase
    .from("student_enrollments")
    .update({ start_date: addDays(phtToday(), -60) })
    .eq("id", enrollment!.id);

  const { data: rules } = await supabase
    .from("alert_rules")
    .select("rule_name, rule_type, late_threshold, is_active");
  const thresholdRule = (rules ?? []).find(
    (rule) => rule.rule_type === "threshold" && rule.is_active,
  );

  if (thresholdRule) {
    const threshold = Math.max(1, thresholdRule.late_threshold ?? 3);
    const days = await recentSchoolDays(supabase, threshold);
    for (const day of days) {
      await supabase.rpc("record_manual_arrival", {
        p_student_id: studentId,
        p_recorded_at: `${day}T06:20:00+08:00`,
      });
    }
    await supabase.rpc("refresh_alerts");
  }

  // --- record an arrival (Daily entry) ----------------------------------
  await page.getByRole("tab", { name: "Daily entry" }).click();
  const lookupForm = page.locator("form").filter({ hasText: "Find student" });
  await lookupForm.getByLabel("Student name").fill(`${lastName}, ${firstName}`);
  await lookupForm.getByRole("button", { name: "Search" }).click();
  await lookupForm
    .getByRole("button", { name: new RegExp(`${lastName}, ${firstName}`) })
    .click();
  await expect(lookupForm.getByText(`${lastName}, ${firstName}`).first()).toBeVisible();

  await page.getByRole("button", { name: "Record arrival now" }).click();
  const recordStatus = lookupForm.getByRole("status");
  await expect(recordStatus).toBeVisible();
  const recordText = (await recordStatus.textContent()) ?? "";
  if (!recordText.includes("not a school day")) {
    expect(recordText).toContain("Arrival recorded");
  }

  // --- analytics --------------------------------------------------------
  await page.getByRole("tab", { name: "Analytics" }).click();
  await expect(page.getByText("Loading analytics…")).toBeHidden();
  await expect(
    page.getByRole("heading", { name: "Analytics", exact: true }),
  ).toBeVisible();

  // --- review our own alert --------------------------------------------
  await page.getByRole("tab", { name: "Alerts" }).click();
  await expect(page.getByText("Loading alerts…")).toBeHidden();
  await expect(page.getByText("Persisted alerts")).toBeVisible();

  if (thresholdRule) {
    const alertRow = page
      .getByRole("row")
      .filter({ hasText: lastName })
      .filter({ hasText: thresholdRule.rule_name });
    await expect(alertRow).toBeVisible();
    await alertRow.getByRole("button", { name: "Acknowledge" }).click();
    await expect(
      alertRow.getByText(/acknowledged|reviewed|in_review|reviewing/i),
    ).toBeVisible();
  }

  // --- export -----------------------------------------------------------
  await page.getByRole("tab", { name: "Reports" }).click();
  await expect(page.getByText("Loading report data…")).toBeHidden();

  const excelButton = page.getByRole("button", { name: "Download Excel" });
  await expect(excelButton).toBeEnabled();
  const excelDownload = page.waitForEvent("download");
  await excelButton.click();
  expect((await excelDownload).suggestedFilename()).toMatch(/\.xlsx$/);

  const pdfButton = page.getByRole("button", { name: "Download PDF" });
  await expect(pdfButton).toBeEnabled();
  const pdfDownload = page.waitForEvent("download");
  await pdfButton.click();
  expect((await pdfDownload).suggestedFilename()).toMatch(/\.pdf$/);

  // --- audit log (admin only) ------------------------------------------
  await page.getByRole("tab", { name: "Audit log" }).click();
  await expect(page.getByText(/of \d+ entries/)).toBeVisible();
  await expect(
    page.getByRole("row").filter({ hasText: "students" }).first(),
  ).toBeVisible();
});
