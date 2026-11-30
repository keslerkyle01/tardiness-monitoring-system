import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

const RESEARCHER_ROLES = new Set(["admin", "researcher"]);
const HOME = "/dashboard";
const LEGACY_ROUTES = new Set(["/admin", "/recorder", "/adviser", "/student"]);

export async function proxy(request: NextRequest) {
  let response = NextResponse.next({ request });

  const supabaseUrl =
    process.env.NEXT_PUBLIC_SUPABASE_URL ?? process.env.SUPABASE_URL;
  const supabaseKey =
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??
    process.env.SUPABASE_ANON_KEY ??
    process.env.SUPABASE_PUBLISHABLE_KEY;
  const supabase = createServerClient(
    supabaseUrl!,
    supabaseKey!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          response = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options)
          );
        },
      },
    }
  );

  const {
    data: { user },
  } = await supabase.auth.getUser();
  const pathname = request.nextUrl.pathname;

  // Redirect unauthenticated users to /login
  if (!user && pathname !== "/login") {
    return NextResponse.redirect(new URL("/login", request.url));
  }

  if (user) {
    const needsProfile =
      pathname === "/login" ||
      pathname === "/" ||
      pathname === HOME ||
      LEGACY_ROUTES.has(pathname);

    if (needsProfile) {
      const { data: profile } = await supabase
        .from("profiles")
        .select("role, is_active")
        .eq("id", user.id)
        .single();

      if (!profile || !profile.is_active || !RESEARCHER_ROLES.has(profile.role)) {
        await supabase.auth.signOut();
        return NextResponse.redirect(new URL("/login?error=inactive", request.url));
      }

      // Authenticated researchers land on the dashboard, including from old routes.
      if (
        pathname === "/login" ||
        pathname === "/" ||
        LEGACY_ROUTES.has(pathname)
      ) {
        return NextResponse.redirect(new URL(HOME, request.url));
      }
    }
  }

  return response;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
