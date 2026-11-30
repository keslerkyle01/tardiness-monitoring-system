import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

// Playwright compiles specs to CJS (no "type": "module"), so __dirname works.
const repoRoot = join(__dirname, "..");

function loadEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  try {
    const text = readFileSync(join(repoRoot, ".env.local"), "utf8");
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
      env[match[1]] = value;
    }
  } catch {
    // No .env.local — process.env only.
  }
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) env[key] = value;
  }
  return env;
}

const env = loadEnv();

export const SUPABASE_URL =
  env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL || "";
export const SUPABASE_ANON_KEY =
  env.SUPABASE_ANON_KEY || env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "";
export const ADMIN_EMAIL = env.ADMIN_EMAIL || "admin@test.com";
export const PASSWORD = env.TEST_PASSWORD || "test123";

export function requireEnv() {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
    throw new Error(
      "Missing SUPABASE_URL / SUPABASE_ANON_KEY (or NEXT_PUBLIC_* variants).",
    );
  }
}

export async function apiClient(email = ADMIN_EMAIL): Promise<SupabaseClient> {
  requireEnv();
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

export function phtToday(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Manila" });
}

function parseDay(day: string): number {
  const [y, m, d] = day.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
}

function formatDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export function addDays(day: string, n: number): string {
  return formatDay(parseDay(day) + n * 86_400_000);
}

export async function recentSchoolDays(
  client: SupabaseClient,
  count: number,
): Promise<string[]> {
  const { data, error } = await client
    .from("calendar_exceptions")
    .select("exception_date, is_school_day");
  if (error) throw new Error(`Calendar load failed: ${error.message}`);
  const calendar = new Map(
    (data ?? []).map((row) => [row.exception_date, row.is_school_day]),
  );

  const isSchoolDay = (day: string): boolean => {
    const exception = calendar.get(day);
    if (exception !== undefined) return exception;
    const dow = new Date(parseDay(day)).getUTCDay();
    return dow >= 1 && dow <= 5;
  };

  const days: string[] = [];
  let cursor = addDays(phtToday(), -1);
  while (days.length < count) {
    if (isSchoolDay(cursor)) days.push(cursor);
    cursor = addDays(cursor, -1);
  }
  return days;
}
