import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

const ROLE_HOME: Record<string, string> = {
  admin: "/admin",
  recorder: "/recorder",
  adviser: "/adviser",
  student: "/student",
};

const ROLE_ROUTES: Record<string, string> = {
  "/admin": "admin",
  "/recorder": "recorder",
  "/adviser": "adviser",
  "/student": "student",
};

export async function proxy(request: NextRequest) {
  let response = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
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

  // Optimistic checks: profile needed for role home redirects and role-route gating
  const needsProfile =
    user !== null &&
    (pathname === "/login" ||
      pathname === "/" ||
      ROLE_ROUTES[pathname] !== undefined);

  if (user && needsProfile) {
    const { data: profile } = await supabase
      .from("profiles")
      .select("role, is_active")
      .eq("id", user.id)
      .single();

    if (!profile || !profile.is_active) {
      await supabase.auth.signOut();
      return NextResponse.redirect(new URL("/login?error=inactive", request.url));
    }

    const home = ROLE_HOME[profile.role];
    if (!home) {
      await supabase.auth.signOut();
      return NextResponse.redirect(new URL("/login?error=inactive", request.url));
    }

    // Redirect authenticated users away from /login or / to their role home
    if (pathname === "/login" || pathname === "/") {
      return NextResponse.redirect(new URL(home, request.url));
    }

    // Redirect users visiting a workspace that isn't theirs
    const requiredRole = ROLE_ROUTES[pathname];
    if (requiredRole !== undefined && profile.role !== requiredRole) {
      return NextResponse.redirect(new URL(home, request.url));
    }
  }

  return response;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
