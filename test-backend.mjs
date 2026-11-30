// Backend integration tests — hit the LIVE Supabase project directly.
//
// Run AFTER applying migrations 20261128000011–20261128000014 in the
// Supabase SQL editor (they cover the F1–F7 regression cases).
//
//   node test-backend.mjs
//
// Configuration (process.env wins, then .env.local):
//   SUPABASE_URL / NEXT_PUBLIC_SUPABASE_URL
//   SUPABASE_ANON_KEY / NEXT_PUBLIC_SUPABASE_ANON_KEY
//   TEST_PASSWORD   (default test123)
//   ADMIN_EMAIL     (default admin@test.com)
//   RESEARCHER_EMAIL (default recorder@test.com)
//
// Uses dedicated QA-* students only; resolve/void flows are never run
// against real student data. Every attendance row created here is voided
// and every QA student deactivated at the end of the run.

import { createClient } from "@supabase/supabase-js";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const scriptDir = dirname(fileURLToPath(import.meta.url));

function loadEnv() {
  const env = { ...process.env };
  try {
    const text = readFileSync(join(scriptDir, ".env.local"), "utf8");
    for (const line of text.split(/\r?\n/)) {
      const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
      if (!match) continue;
      let value = match[2];
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }
      if (!(match[1] in env)) env[match[1]] = value;
    }
  } catch {
    // No .env.local — process.env only.
  }
  return env;
}

const env = loadEnv();
const SUPABASE_URL = env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL;
const SUPABASE_ANON_KEY =
  env.SUPABASE_ANON_KEY || env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const PASSWORD = env.TEST_PASSWORD || "test123";
const ADMIN_EMAIL = env.ADMIN_EMAIL || "admin@test.com";
const RESEARCHER_EMAIL = env.RESEARCHER_EMAIL || "recorder@test.com";

if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
  console.error(
    "Missing SUPABASE_URL / SUPABASE_ANON_KEY (or NEXT_PUBLIC_* variants).",
  );
  process.exit(1);
}

let passed = 0;
let failed = 0;
let skipped = 0;

function logResult(testName, ok, detail = "") {
  if (ok) passed += 1;
  else failed += 1;
  console.log(`${ok ? "✅ PASS" : "❌ FAIL"} | ${testName}${detail ? ` -> ${detail}` : ""}`);
}

function logSkip(testName, reason) {
  skipped += 1;
  console.log(`⏭️ SKIP | ${testName} -> ${reason}`);
}

function logSection(title) {
  console.log(`\n=== ${title} ===`);
}

async function loginAs(email) {
  const client = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { error } = await client.auth.signInWithPassword({
    email,
    password: PASSWORD,
  });
  if (error) throw new Error(`Login failed for ${email}: ${error.message}`);
  return client;
}

// ---------------------------------------------------------------------------
// PHT date helpers (UTC math keeps this dependency-free)
// ---------------------------------------------------------------------------

function parseDay(day) {
  const [y, m, d] = day.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
}

function formatDay(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}

function addDays(day, n) {
  return formatDay(parseDay(day) + n * 86_400_000);
}

function todayPht() {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Manila" });
}

const RUN_SUFFIX = Date.now().toString(36).toUpperCase();

async function main() {
  console.log("--- LOGGING IN TEST ACCOUNTS ---");
  const admin = await loginAs(ADMIN_EMAIL);
  const researcher = await loginAs(RESEARCHER_EMAIL);
  console.log("admin + researcher authenticated.");

  const { data: calRows, error: calError } = await researcher
    .from("calendar_exceptions")
    .select("exception_date, is_school_day");
  if (calError) throw new Error(`Calendar load failed: ${calError.message}`);
  const calendar = new Map(
    (calRows ?? []).map((row) => [row.exception_date, row.is_school_day]),
  );

  function isSchoolDay(day) {
    if (calendar.has(day)) return calendar.get(day);
    const dow = new Date(parseDay(day)).getUTCDay();
    return dow >= 1 && dow <= 5;
  }

  function recentSchoolDays(count) {
    const days = [];
    let cursor = addDays(todayPht(), -1);
    while (days.length < count) {
      if (isSchoolDay(cursor)) days.push(cursor);
      cursor = addDays(cursor, -1);
    }
    return days;
  }

  function findDay(predicate) {
    let cursor = addDays(todayPht(), -1);
    for (let i = 0; i < 60; i++) {
      if (predicate(cursor)) return cursor;
      cursor = addDays(cursor, -1);
    }
    return null;
  }

  const nonSchoolDay = findDay((day) => !isSchoolDay(day));
  const specialSaturday = findDay(
    (day) =>
      new Date(parseDay(day)).getUTCDay() === 6 && isSchoolDay(day) === true,
  );
  // Days reserved for the PAST student (one arrival per student per day).
  const pastStudentDays = recentSchoolDays(6).filter(
    (day) => day !== specialSaturday,
  );

  // -------------------------------------------------------------------------
  // Setup: dedicated QA students, section, enrollments
  // -------------------------------------------------------------------------

  let sectionId = null;
  const { data: sections, error: sectionErr } = await researcher
    .from("sections")
    .select("id")
    .eq("is_active", true)
    .limit(1);
  if (sectionErr) throw new Error(`Section load failed: ${sectionErr.message}`);
  if (sections && sections.length > 0) {
    sectionId = sections[0].id;
  } else {
    const { data: created, error: createErr } = await researcher
      .from("sections")
      .insert({
        grade_level: "TEST",
        section_name: `QA ${RUN_SUFFIX}`,
        school_year: "2026-2026",
        is_active: true,
      })
      .select("id")
      .single();
    if (createErr) throw new Error(`Section create failed: ${createErr.message}`);
    sectionId = created.id;
  }

  const createdAttendanceIds = [];
  const createdStudentIds = [];

  async function createQaStudent(label) {
    const schoolId = `QA-${label}-${RUN_SUFFIX}`;
    const { data: student, error } = await researcher
      .from("students")
      .insert({
        school_id: schoolId,
        first_name: "QA",
        last_name: label,
        is_active: true,
      })
      .select("id, school_id")
      .single();
    if (error) throw new Error(`Student create failed: ${error.message}`);
    createdStudentIds.push(student.id);

    const { error: enrollError } = await researcher
      .from("student_enrollments")
      .insert({
        student_id: student.id,
        section_id: sectionId,
        start_date: addDays(todayPht(), -60),
        is_active: true,
      });
    if (enrollError) {
      throw new Error(`Enrollment create failed: ${enrollError.message}`);
    }
    return student;
  }

  const bound = await createQaStudent("BOUND");
  const alertStudent = await createQaStudent("ALERT");
  const past = await createQaStudent("PAST");
  console.log(
    `QA students: ${bound.school_id}, ${alertStudent.school_id}, ${past.school_id}`,
  );

  async function record(client, schoolId, recordedAt, reason) {
    const { data, error } = await client.rpc("record_manual_arrival", {
      p_school_id: schoolId,
      p_recorded_at: recordedAt,
      p_reason: reason,
    });
    if (data?.id) createdAttendanceIds.push(data.id);
    return { data, error };
  }

  // -------------------------------------------------------------------------
  // 06:00 boundary rules (F8 decision: 06:00:01–06:00:59 stays on time)
  // -------------------------------------------------------------------------

  logSection("06:00 BOUNDARIES");
  const pool = recentSchoolDays(15);
  const boundaryDays = pool.slice(0, 3);

  let res = await record(
    researcher,
    bound.school_id,
    `${boundaryDays[0]}T06:00:00+08:00`,
    "QA boundary 06:00:00",
  );
  logResult(
    "06:00:00 classified as on_time with 0 minutes",
    res.data?.status === "on_time" && res.data?.minutes_late === 0,
    res.error?.message,
  );

  res = await record(
    researcher,
    bound.school_id,
    `${boundaryDays[1]}T06:00:59+08:00`,
    "QA boundary 06:00:59",
  );
  logResult(
    "06:00:59 classified as on_time (flooring decision)",
    res.data?.status === "on_time" && res.data?.minutes_late === 0,
    res.error?.message,
  );

  res = await record(
    researcher,
    bound.school_id,
    `${boundaryDays[2]}T06:01:00+08:00`,
    "QA boundary 06:01:00",
  );
  logResult(
    "06:01:00 classified as late with 1 minute",
    res.data?.status === "late" && res.data?.minutes_late === 1,
    res.error?.message,
  );

  // -------------------------------------------------------------------------
  // Core business rules
  // -------------------------------------------------------------------------

  logSection("BUSINESS RULES");

  res = await record(
    researcher,
    bound.school_id,
    `${boundaryDays[0]}T07:00:00+08:00`,
    "QA duplicate attempt",
  );
  logResult("Duplicate arrival same day rejected", Boolean(res.error), res.error?.message);

  res = await record(
    researcher,
    "QA-NOPE-999",
    `${boundaryDays[0]}T06:20:00+08:00`,
    "QA unknown student",
  );
  logResult("Unknown school_id rejected", Boolean(res.error), res.error?.message);

  res = await record(
    researcher,
    past.school_id,
    "2099-01-01T06:20:00+08:00",
    "QA future timestamp",
  );
  logResult("Future timestamp rejected", Boolean(res.error), res.error?.message);

  if (nonSchoolDay) {
    res = await record(
      researcher,
      past.school_id,
      `${nonSchoolDay}T06:20:00+08:00`,
      "QA non-school day",
    );
    logResult(
      `Non-school day (${nonSchoolDay}) rejected`,
      Boolean(res.error),
      res.error?.message,
    );
  } else {
    logSkip("Non-school day rejection", "no non-school day in the last 60 days");
  }

  if (specialSaturday) {
    res = await record(
      researcher,
      past.school_id,
      `${specialSaturday}T06:15:00+08:00`,
      "QA special Saturday",
    );
    logResult(
      `Special Saturday (${specialSaturday}) allowed`,
      Boolean(res.data?.id),
      res.error?.message,
    );
  } else {
    logSkip("Special Saturday allowed", "no designated Saturday found");
  }

  // -------------------------------------------------------------------------
  // Excuse handling
  // -------------------------------------------------------------------------

  logSection("EXCUSE");
  const { data: lateRows } = await researcher
    .from("attendance")
    .select("id, status, is_excused")
    .eq("student_id", bound.id)
    .eq("status", "late")
    .is("voided_at", null)
    .limit(1);

  if (lateRows && lateRows.length > 0) {
    res = await researcher.rpc("set_excused", {
      p_attendance_id: lateRows[0].id,
      p_is_excused: true,
      p_reason: "QA medical excuse",
    });
    logResult(
      "Researcher excuses a late record (status stays late)",
      res.data?.is_excused === true && res.data?.status === "late",
      res.error?.message,
    );
  } else {
    logSkip("Excuse a late record", "no non-voided late row for QA-BOUND");
  }

  // -------------------------------------------------------------------------
  // Alert regressions F1–F3 (dedicated QA student)
  // -------------------------------------------------------------------------

  logSection("ALERT REGRESSIONS (F1-F3)");

  const { data: rules, error: rulesError } = await researcher
    .from("alert_rules")
    .select("id, rule_name, rule_type, late_threshold, is_active");
  if (rulesError) throw new Error(`Rules load failed: ${rulesError.message}`);

  const thresholdRule = (rules ?? []).find(
    (rule) => rule.rule_type === "threshold" && rule.is_active,
  );
  const trendRule = (rules ?? []).find(
    (rule) => rule.rule_type === "trend" && rule.is_active,
  );

  if (!thresholdRule) {
    logSkip("F1/F2 alert flow", "no active threshold alert rule configured");
  } else {
    const threshold = Math.max(1, thresholdRule.late_threshold ?? 3);
    const flagDays = recentSchoolDays(threshold + 1);

    let flagFailures = 0;
    for (let i = 0; i < threshold; i++) {
      const result = await record(
        researcher,
        alertStudent.school_id,
        `${flagDays[i]}T06:20:00+08:00`,
        `QA flag late ${i + 1}/${threshold}`,
      );
      if (result.error) {
        flagFailures += 1;
        console.log(
          `   ! flag late ${i + 1}/${threshold}: ${result.error.message}`,
        );
      }
    }
    logResult(
      `Recorded ${threshold} lates for the QA alert student`,
      flagFailures === 0,
      flagFailures ? `${flagFailures} failed` : `threshold=${threshold}`,
    );

    res = await researcher.rpc("refresh_alerts");
    logResult("Researcher can refresh alerts", !res.error, res.error?.message);

    const { data: openBefore, error: openErr } = await admin
      .from("tardiness_alerts")
      .select("id, status, late_count")
      .eq("student_id", alertStudent.id)
      .eq("rule_id", thresholdRule.id)
      .neq("status", "resolved");
    logResult(
      "Threshold alert opened for the QA student",
      !openErr && (openBefore ?? []).length === 1,
      openErr?.message ?? `open=${(openBefore ?? []).length}`,
    );

    const openAlertId = openBefore?.[0]?.id;

    if (openAlertId) {
      res = await admin.rpc("review_alert_action", {
        p_alert_id: openAlertId,
        p_action: "resolve",
        p_notes: "QA human resolve",
      });
      logResult(
        "Admin resolves the alert",
        !res.error && res.data?.status === "resolved",
        res.error?.message,
      );

      // F2: acknowledge must not reopen a resolved alert.
      res = await admin.rpc("review_alert_action", {
        p_alert_id: openAlertId,
        p_action: "acknowledge",
        p_notes: "QA acknowledge after resolve",
      });
      logResult(
        "F2: acknowledge on a resolved alert is rejected",
        Boolean(res.error),
        res.error?.message,
      );

      // F1 setup: re-evaluation with unchanged evidence must not re-raise
      // and must not raise unique_student_rule_period.
      res = await researcher.rpc("refresh_alerts");
      const { data: afterRefresh } = await admin
        .from("tardiness_alerts")
        .select("id")
        .eq("student_id", alertStudent.id)
        .eq("rule_id", thresholdRule.id)
        .neq("status", "resolved");
      logResult(
        "Resolved alert stays closed when evidence is unchanged",
        !res.error && (afterRefresh ?? []).length === 0,
        res.error?.message ?? `open=${(afterRefresh ?? []).length}`,
      );

      // F1 core: a later attendance write must not hit
      // unique_student_rule_period (this used to break recording for
      // EVERY student, because evaluation runs in an attendance trigger).
      res = await record(
        researcher,
        alertStudent.school_id,
        `${flagDays[threshold]}T06:20:00+08:00`,
        "QA post-resolve late (F1)",
      );
      logResult(
        "F1: attendance write after resolve succeeds",
        Boolean(res.data?.id),
        res.error?.message,
      );

      const { data: afterLate } = await admin
        .from("tardiness_alerts")
        .select("id")
        .eq("student_id", alertStudent.id)
        .eq("rule_id", thresholdRule.id)
        .neq("status", "resolved");
      logResult(
        "F1: higher count re-opens a fresh alert",
        (afterLate ?? []).length === 1,
        `open=${(afterLate ?? []).length}`,
      );

      // F1 also covers *other* students: a write for a different student
      // must go through while the QA alert state is being re-evaluated.
      res = await record(
        researcher,
        past.school_id,
        `${pastStudentDays[0]}T06:20:00+08:00`,
        "QA other student after resolve (F1)",
      );
      logResult(
        "F1: another student's recording still succeeds",
        Boolean(res.data?.id),
        res.error?.message,
      );
    }
  }

  // F3: deactivating a rule must not make evaluate_alerts() raise.
  logSection("RULE DEACTIVATION (F3)");
  const toggleRule = trendRule ?? thresholdRule;
  if (!toggleRule) {
    logSkip("F3 deactivate a rule", "no alert rules configured");
  } else {
    res = await admin
      .from("alert_rules")
      .update({ is_active: false })
      .eq("id", toggleRule.id)
      .select("id, is_active")
      .single();
    logResult(
      `F3: rule "${toggleRule.rule_name}" deactivated without error`,
      !res.error && res.data?.is_active === false,
      res.error?.message,
    );

    res = await admin
      .from("alert_rules")
      .update({ is_active: true })
      .eq("id", toggleRule.id)
      .select("id, is_active")
      .single();
    logResult(
      `F3: rule "${toggleRule.rule_name}" reactivated without error`,
      !res.error && res.data?.is_active === true,
      res.error?.message,
    );
  }

  // -------------------------------------------------------------------------
  // F4: researcher cannot correct a past record to today and then void it
  // -------------------------------------------------------------------------

  logSection("SAME-DAY CORRECTION RULE (F4)");

  const pastDay = pastStudentDays[1];

  const pastRecord = await record(
    researcher,
    past.school_id,
    `${pastDay}T06:45:00+08:00`,
    "QA past record for F4",
  );
  logResult(
    "Researcher can back-date an arrival",
    Boolean(pastRecord.data?.id),
    pastRecord.error?.message,
  );

  if (pastRecord.data?.id) {
    res = await researcher.rpc("correct_arrival", {
      p_attendance_id: pastRecord.data.id,
      p_new_recorded_at: `${todayPht()}T00:00:01+08:00`,
      p_reason: "QA move past record to today",
    });
    logResult(
      "F4: researcher cannot move a past record to today",
      Boolean(res.error),
      res.error?.message,
    );

    res = await admin.rpc("correct_arrival", {
      p_attendance_id: pastRecord.data.id,
      p_new_recorded_at: `${pastDay}T06:40:00+08:00`,
      p_reason: "QA admin past-day correction",
    });
    logResult(
      "Admin can still correct a past record",
      !res.error && res.data?.status === "late",
      res.error?.message,
    );

    res = await researcher.rpc("void_arrival", {
      p_attendance_id: pastRecord.data.id,
      p_reason: "QA researcher past-day void",
    });
    logResult(
      "Researcher cannot void a past-day record",
      Boolean(res.error),
      res.error?.message,
    );
  }

  // -------------------------------------------------------------------------
  // F5 / F6: revoked internal helpers
  // -------------------------------------------------------------------------

  logSection("REVOKED FUNCTIONS (F5-F6)");

  const anon = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  res = await anon.rpc("_sync_alert", {
    p_student_id: alertStudent.id,
    p_section_id: sectionId,
    p_rule_id: thresholdRule?.id ?? alertStudent.id,
    p_flagged: true,
    p_late_count: 99,
    p_period_start: todayPht(),
    p_period_end: todayPht(),
    p_open_status: "pending",
    p_resolved_status: "resolved",
  });
  logResult("F5: anon cannot call _sync_alert", Boolean(res.error), res.error?.message);

  res = await anon.rpc("refresh_alerts");
  logResult("F5: anon cannot call refresh_alerts", Boolean(res.error), res.error?.message);

  res = await researcher.rpc("_create_attendance", {
    p_school_id: bound.school_id,
    p_recorded_at: `${recentSchoolDays(1)[0]}T06:00:00+08:00`,
    p_reason: "QA direct helper call",
  });
  logResult(
    "F6: researcher cannot call _create_attendance directly",
    Boolean(res.error),
    res.error?.message,
  );

  // -------------------------------------------------------------------------
  // F7: student edits are audited; audit log is admin-only
  // -------------------------------------------------------------------------

  logSection("AUDIT LOG (F7)");

  res = await researcher
    .from("students")
    .update({ middle_name: `QA${RUN_SUFFIX}` })
    .eq("id", alertStudent.id)
    .select("id")
    .single();
  logResult("Researcher edits the QA student", !res.error, res.error?.message);

  const { data: studentAudits, error: auditErr } = await admin
    .from("audit_logs")
    .select("id, action, reason")
    .eq("entity_type", "students")
    .eq("entity_id", alertStudent.id)
    .eq("action", "UPDATE");
  logResult(
    "F7: student UPDATE appears in the audit log",
    !auditErr && (studentAudits ?? []).length > 0,
    auditErr?.message ?? `rows=${(studentAudits ?? []).length}`,
  );

  const { data: researcherAudits } = await researcher
    .from("audit_logs")
    .select("id");
  const { data: adminAudits } = await admin.from("audit_logs").select("id");
  logResult(
    "Audit log hidden from researcher, visible to admin",
    (researcherAudits ?? []).length === 0 && (adminAudits ?? []).length > 0,
    `researcher=${(researcherAudits ?? []).length} admin=${(adminAudits ?? []).length}`,
  );

  // -------------------------------------------------------------------------
  // Cleanup: void QA attendance, close QA alerts, deactivate QA students
  // -------------------------------------------------------------------------

  logSection("CLEANUP");

  let voided = 0;
  for (const id of createdAttendanceIds) {
    const { error } = await admin.rpc("void_arrival", {
      p_attendance_id: id,
      p_reason: "QA cleanup void",
    });
    if (!error) voided += 1;
  }
  console.log(`Voided ${voided}/${createdAttendanceIds.length} QA attendance rows.`);

  await admin.rpc("refresh_alerts");

  const { data: openQaAlerts } = await admin
    .from("tardiness_alerts")
    .select("id")
    .in("student_id", createdStudentIds)
    .neq("status", "resolved");
  for (const alert of openQaAlerts ?? []) {
    await admin.rpc("review_alert_action", {
      p_alert_id: alert.id,
      p_action: "resolve",
      p_notes: "QA cleanup resolve",
    });
  }

  for (const id of createdStudentIds) {
    await researcher.from("students").update({ is_active: false }).eq("id", id);
  }
  console.log(`Deactivated ${createdStudentIds.length} QA students.`);

  console.log(
    `\n--- SUMMARY: ${passed} passed, ${failed} failed, ${skipped} skipped ---`,
  );
  if (failed > 0) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
