// Same-day arrival tests — hit the LIVE Supabase project directly.
//
// Run AFTER applying migrations 20261128000011–20261128000014.
//
//   node test-sameday.mjs
//
// Configuration (process.env wins, then .env.local):
//   SUPABASE_URL / NEXT_PUBLIC_SUPABASE_URL
//   SUPABASE_ANON_KEY / NEXT_PUBLIC_SUPABASE_ANON_KEY
//   TEST_PASSWORD    (default test123)
//   ADMIN_EMAIL      (default admin@test.com)
//   RESEARCHER_EMAIL (default recorder@test.com)
//
// Uses a dedicated QA-* student; every row created here is voided and the
// student deactivated at the end of the run.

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

async function main() {
  console.log("--- LOGGING IN ---");
  const researcher = await loginAs(RESEARCHER_EMAIL);
  const admin = await loginAs(ADMIN_EMAIL);
  console.log("researcher + admin authenticated.");

  const today = todayPht();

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

  function recentSchoolDay(exclude = []) {
    let cursor = addDays(today, -1);
    for (let i = 0; i < 60; i++) {
      if (isSchoolDay(cursor) && !exclude.includes(cursor)) return cursor;
      cursor = addDays(cursor, -1);
    }
    return null;
  }

  // -------------------------------------------------------------------------
  // Setup: dedicated QA student with an active enrollment
  // -------------------------------------------------------------------------

  const suffix = Date.now().toString(36).toUpperCase();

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
        section_name: `QA ${suffix}`,
        school_year: "2026-2026",
        is_active: true,
      })
      .select("id")
      .single();
    if (createErr) throw new Error(`Section create failed: ${createErr.message}`);
    sectionId = created.id;
  }

  const schoolId = `QA-SAMEDAY-${suffix}`;
  const { data: student, error: studentErr } = await researcher
    .from("students")
    .insert({
      school_id: schoolId,
      first_name: "QA",
      last_name: "SAMEDAY",
      is_active: true,
    })
    .select("id, school_id")
    .single();
  if (studentErr) throw new Error(`Student create failed: ${studentErr.message}`);

  const { error: enrollErr } = await researcher
    .from("student_enrollments")
    .insert({
      student_id: student.id,
      section_id: sectionId,
      start_date: addDays(today, -60),
      is_active: true,
    });
  if (enrollErr) throw new Error(`Enrollment failed: ${enrollErr.message}`);
  console.log(`QA student: ${schoolId}`);

  const createdAttendanceIds = [];

  // -------------------------------------------------------------------------
  // Same-day record → correct → void (researcher, same day only)
  // -------------------------------------------------------------------------

  console.log("\n=== SAME-DAY RECORD / CORRECT / VOID ===");

  if (!isSchoolDay(today)) {
    logSkip("Same-day record", `${today} is not a school day`);
  } else {
    const { data: liveRecord, error: liveErr } = await researcher.rpc(
      "record_arrival",
      { p_school_id: schoolId },
    );
    if (liveRecord?.id) createdAttendanceIds.push(liveRecord.id);
    logResult(
      "Researcher records a live arrival today",
      Boolean(liveRecord?.id),
      liveErr?.message,
    );

    if (liveRecord?.id) {
      // Correct within the same day must succeed for researchers.
      let res = await researcher.rpc("correct_arrival", {
        p_attendance_id: liveRecord.id,
        p_new_recorded_at: `${today}T00:00:01+08:00`,
        p_reason: "QA same-day correction",
      });
      logResult(
        "Researcher corrects a same-day record",
        !res.error && res.data?.attendance_date === today,
        res.error?.message,
      );
      if (!res.error) {
        logResult(
          "Corrected time before 06:00 is on_time",
          res.data?.status === "on_time",
          `status=${res.data?.status}`,
        );
      }

      // Voiding the same-day record must succeed for researchers.
      res = await researcher.rpc("void_arrival", {
        p_attendance_id: liveRecord.id,
        p_reason: "QA same-day void",
      });
      logResult(
        "Researcher voids the same-day record",
        !res.error && Boolean(res.data?.voided_at),
        res.error?.message,
      );

      res = await researcher.rpc("void_arrival", {
        p_attendance_id: liveRecord.id,
        p_reason: "QA double void",
      });
      logResult(
        "Double void of the same record rejected",
        Boolean(res.error),
        res.error?.message,
      );
    }
  }

  // -------------------------------------------------------------------------
  // F4: a researcher cannot correct a past record to today (which would then
  // let them void it, bypassing the admin-only past-day void rule).
  // -------------------------------------------------------------------------

  console.log("\n=== PAST-DAY CORRECTION BLOCK (F4) ===");

  const pastDay = recentSchoolDay();
  if (!pastDay) {
    logSkip("F4 past-day correction", "no school day found in the last 60 days");
  } else {
    const { data: pastRecord, error: pastErr } = await researcher.rpc(
      "record_manual_arrival",
      {
        p_school_id: schoolId,
        p_recorded_at: `${pastDay}T06:45:00+08:00`,
        p_reason: "QA past-day record",
      },
    );
    if (pastRecord?.id) createdAttendanceIds.push(pastRecord.id);
    logResult(
      "Researcher back-dates an arrival",
      Boolean(pastRecord?.id),
      pastErr?.message,
    );

    if (pastRecord?.id) {
      const res = await researcher.rpc("correct_arrival", {
        p_attendance_id: pastRecord.id,
        p_new_recorded_at: `${today}T00:00:02+08:00`,
        p_reason: "QA move past record to today",
      });
      logResult(
        "F4: moving a past record to today is rejected",
        Boolean(res.error),
        res.error?.message,
      );
    }
  }

  // -------------------------------------------------------------------------
  // Cleanup
  // -------------------------------------------------------------------------

  console.log("\n=== CLEANUP ===");
  let voided = 0;
  for (const id of createdAttendanceIds) {
    const { error } = await admin.rpc("void_arrival", {
      p_attendance_id: id,
      p_reason: "QA cleanup void",
    });
    if (!error) voided += 1;
  }
  console.log(`Voided ${voided}/${createdAttendanceIds.length} QA rows.`);

  await researcher
    .from("students")
    .update({ is_active: false })
    .eq("id", student.id);
  console.log("Deactivated the QA student.");

  console.log(
    `\n--- SUMMARY: ${passed} passed, ${failed} failed, ${skipped} skipped ---`,
  );
  if (failed > 0) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
