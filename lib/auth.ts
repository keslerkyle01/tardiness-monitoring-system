import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

export type Role = "admin" | "researcher";

export const RESEARCHER_ROLES: readonly Role[] = ["admin", "researcher"];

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

  const role = profile.role as Role;

  if (!RESEARCHER_ROLES.includes(role)) {
    await supabase.auth.signOut();
    redirect("/login?error=inactive");
  }

  return {
    userId: user.id,
    role,
    fullName: profile.full_name,
  };
}

export async function requireResearcher(): Promise<SessionProfile> {
  return getCurrentProfile();
}
