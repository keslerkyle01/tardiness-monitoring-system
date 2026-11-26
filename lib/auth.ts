import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

export type Role = "admin" | "recorder" | "adviser" | "student";

export type SessionProfile = {
  userId: string;
  role: Role;
  fullName: string | null;
};

export async function getCurrentProfile(): Promise<SessionProfile> {
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login");
  }

  const { data: profile } = await supabase
    .from("profiles")
    .select("role, full_name, is_active")
    .eq("id", user.id)
    .single();

  if (!profile || !profile.is_active) {
    await supabase.auth.signOut();
    redirect("/login?error=inactive");
  }

  return {
    userId: user.id,
    role: profile.role as Role,
    fullName: profile.full_name,
  };
}

export async function requireRole(role: Role): Promise<SessionProfile> {
  const profile = await getCurrentProfile();

  if (profile.role !== role) {
    redirect("/");
  }

  return profile;
}
