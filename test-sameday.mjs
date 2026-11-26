import { createClient } from "@supabase/supabase-js";

const SUPABASE_URL = "https://dinilwkmdberuofvtvog.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_cIBwfLZlmic5-e2z2_ZW-w_jomIBS3-";
const PASSWORD = "test123"; // Update if accounts have different passwords

function logResult(testName, passed, detail = "") {
  const icon = passed ? "✅ PASS" : "❌ FAIL";
  console.log(`${icon} | ${testName}${detail ? ` -> ${detail}` : ""}`);
}

async function runSameDayTest() {
  console.log("=== STEP 3: SAME-DAY RECORD & VOID ===");

  const recorder = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { error: loginErr } = await recorder.auth.signInWithPassword({
    email: "recorder@test.com",
    password: PASSWORD,
  });
  if (loginErr) throw new Error(`Login failed: ${loginErr.message}`);

  // 1. Recorder logs a live arrival using server NOW()
  const { data: liveRecord, error: liveErr } = await recorder.rpc(
    "record_arrival",
    {
      p_school_id: "TEST-001",
    },
  );
  logResult(
    "Recorder records live arrival today",
    Boolean(liveRecord?.id),
    liveErr?.message,
  );

  // 2. Recorder voids that same-day record (must succeed)
  if (liveRecord?.id) {
    const { data: voidedRecord, error: voidErr } = await recorder.rpc(
      "void_arrival",
      {
        p_attendance_id: liveRecord.id,
        p_reason: "Test same-day void by recorder",
      },
    );
    logResult(
      "Recorder voids same-day arrival",
      Boolean(voidedRecord?.voided_at),
      voidErr?.message,
    );
  }
}

runSameDayTest().catch(console.error);
