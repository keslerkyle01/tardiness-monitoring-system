import { createClient } from "@supabase/supabase-js";

const SUPABASE_URL = "https://dinilwkmdberuofvtvog.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_cIBwfLZlmic5-e2z2_ZW-w_jomIBS3-";
const PASSWORD = "test123"; // Update if accounts have different passwords

// Helper to create an isolated, authenticated client per role
async function loginAs(email) {
  const client = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await client.auth.signInWithPassword({
    email,
    password: PASSWORD,
  });
  if (error) throw new Error(`Login failed for ${email}: ${error.message}`);
  return { client, user: data.user };
}

function logResult(testName, passed, detail = "") {
  const icon = passed ? "✅ PASS" : "❌ FAIL";
  console.log(`${icon} | ${testName}${detail ? ` -> ${detail}` : ""}`);
}

async function runTests() {
  console.log("--- LOGGING IN TEST ACCOUNTS ---");
  const { client: admin } = await loginAs("admin@test.com");
  const { client: recorder } = await loginAs("recorder@test.com");
  const { client: adviser } = await loginAs("adviser@test.com");
  const { client: student } = await loginAs("student@test.com");
  console.log("All 4 accounts authenticated.\n");

  // =================================================================
  // PHASE 2: ATTENDANCE LOGIC, CUTOFFS & BUSINESS RULES
  // =================================================================
  console.log("=== PHASE 2: ATTENDANCE LOGIC & RPC TESTS ===");

  // 1. Cutoff boundary: Exactly 06:30:00 AM PHT -> ON TIME
  let res = await recorder.rpc("record_manual_arrival", {
    p_school_id: "TEST-001",
    p_recorded_at: "2026-11-23T06:30:00+08:00",
    p_reason: "Test exact cutoff",
  });
  logResult(
    "06:30:00 AM classified as on_time",
    res.data?.status === "on_time",
    res.error?.message,
  );

  // 2. Cutoff boundary: 06:31:00 AM PHT -> LATE
  res = await recorder.rpc("record_manual_arrival", {
    p_school_id: "TEST-001",
    p_recorded_at: "2026-11-24T06:31:00+08:00",
    p_reason: "Test 1 min late",
  });
  const lateRecordId = res.data?.id;
  logResult(
    "06:31:00 AM classified as late",
    res.data?.status === "late",
    res.error?.message,
  );

  // 3. Duplicate attendance on the same day -> Rejected
  res = await recorder.rpc("record_manual_arrival", {
    p_school_id: "TEST-001",
    p_recorded_at: "2026-11-24T07:00:00+08:00",
    p_reason: "Duplicate test",
  });
  logResult(
    "Duplicate attendance same day rejected",
    Boolean(res.error),
    res.error?.message,
  );

  // 4. Nonexistent student -> Rejected
  res = await recorder.rpc("record_manual_arrival", {
    p_school_id: "FAKE-999",
    p_recorded_at: "2026-11-24T06:20:00+08:00",
    p_reason: "Nonexistent student",
  });
  logResult(
    "Nonexistent student rejected",
    Boolean(res.error),
    res.error?.message,
  );

  // 5. Future timestamp -> Rejected
  res = await recorder.rpc("record_manual_arrival", {
    p_school_id: "TEST-002",
    p_recorded_at: "2029-01-01T06:20:00+08:00",
    p_reason: "Future date test",
  });
  logResult(
    "Future timestamp rejected",
    Boolean(res.error),
    res.error?.message,
  );

  // 6. Holiday (2026-11-25) -> Rejected
  res = await recorder.rpc("record_manual_arrival", {
    p_school_id: "TEST-002",
    p_recorded_at: "2026-11-25T06:20:00+08:00",
    p_reason: "Holiday test",
  });
  logResult(
    "Holiday attendance rejected",
    Boolean(res.error),
    res.error?.message,
  );

  // 7. Special Saturday school day (2026-11-21) -> Allowed
  res = await recorder.rpc("record_manual_arrival", {
    p_school_id: "TEST-002",
    p_recorded_at: "2026-11-21T06:15:00+08:00",
    p_reason: "Special Saturday test",
  });
  const satRecordId = res.data?.id;
  logResult(
    "Special Saturday school day allowed",
    res.data?.status === "on_time",
    res.error?.message,
  );

  // 8. Excuse handling: Status must stay 'late' while is_excused becomes true
  res = await adviser.rpc("set_excused", {
    p_attendance_id: lateRecordId,
    p_is_excused: true,
    p_reason: "Medical appointment",
  });
  logResult(
    "Adviser excuses TEST-001 (status remains late)",
    res.data?.is_excused === true && res.data?.status === "late",
    res.error?.message,
  );

  // 9. Admin corrects arrival time (changes 06:31 late -> 06:20 on_time)
  res = await admin.rpc("correct_arrival", {
    p_attendance_id: lateRecordId,
    p_new_recorded_at: "2026-11-24T06:20:00+08:00",
    p_reason: "Clock sync correction",
  });
  logResult(
    "Admin corrects arrival & recalculates to on_time",
    res.data?.status === "on_time",
    res.error?.message,
  );

  // =================================================================
  // PHASE 3: ROLE-BASED ACCESS & RLS SECURITY TESTS
  // =================================================================
  console.log("\n=== PHASE 3: ROLE-BASED ACCESS & RLS TESTS ===");

  // 1. Recorder tries to correct attendance (Admin-only) -> Must fail
  res = await recorder.rpc("correct_arrival", {
    p_attendance_id: satRecordId,
    p_new_recorded_at: "2026-11-21T06:10:00+08:00",
    p_reason: "Unauthorized correction",
  });
  logResult(
    "Recorder blocked from correct_arrival",
    Boolean(res.error),
    res.error?.message,
  );

  // 2. Recorder tries to void a past-day record -> Must fail
  res = await recorder.rpc("void_arrival", {
    p_attendance_id: satRecordId,
    p_reason: "Past day void attempt",
  });
  logResult(
    "Recorder blocked from voiding past-day record",
    Boolean(res.error),
    res.error?.message,
  );

  // 3. Adviser views students -> Should only see Grade 10-A (TEST-001, TEST-002), NOT TEST-003
  const { data: adviserStudents } = await adviser
    .from("students")
    .select("school_id");
  const visibleIds = (adviserStudents || []).map((s) => s.school_id);
  logResult(
    "Adviser only sees assigned section students",
    visibleIds.includes("TEST-001") &&
      visibleIds.includes("TEST-002") &&
      !visibleIds.includes("TEST-003"),
    `Visible: ${visibleIds.join(", ")}`,
  );

  // 4. Adviser tries to excuse a student in Grade 10-B (TEST-003) -> Must fail
  const { data: secBRecord, error: secBErr } = await recorder.rpc(
    "record_manual_arrival",
    {
      p_school_id: "TEST-003",
      p_recorded_at: "2026-11-24T06:45:00+08:00",
      p_reason: "Setup TEST-003 late record",
    },
  );
  if (secBErr) throw new Error(`Setup TEST-003 failed: ${secBErr.message}`);

  res = await adviser.rpc("set_excused", {
    p_attendance_id: secBRecord.id,
    p_is_excused: true,
    p_reason: "Unauthorized section excuse",
  });
  logResult(
    "Adviser blocked from excusing unassigned section",
    Boolean(res.error),
    res.error?.message,
  );

  // 5. Student views attendance -> Should only see own records (TEST-001)
  const { data: studentAtt } = await student
    .from("attendance")
    .select("id, student_id");
  const { data: myProfile } = await student
    .from("students")
    .select("id")
    .single();
  const onlyOwn = (studentAtt || []).every(
    (row) => row.student_id === myProfile.id,
  );
  logResult(
    "Student only sees own attendance records",
    studentAtt.length > 0 && onlyOwn,
    `Rows returned: ${studentAtt.length}`,
  );

  // 6. Student tries to record attendance -> Must fail
  res = await student.rpc("record_arrival", { p_school_id: "TEST-001" });
  logResult(
    "Student blocked from record_arrival",
    Boolean(res.error),
    res.error?.message,
  );

  // 7. Non-admin tries to read audit_logs -> Should return 0 rows due to RLS
  const { data: recorderAudits } = await recorder
    .from("audit_logs")
    .select("id");
  const { data: adminAudits } = await admin.from("audit_logs").select("id");
  logResult(
    "Audit logs hidden from recorder, visible to admin",
    recorderAudits.length === 0 && adminAudits.length > 0,
    `Recorder rows: ${recorderAudits.length}, Admin rows: ${adminAudits.length}`,
  );
}

runTests().catch(console.error);
