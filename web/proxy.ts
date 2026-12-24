import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

const PUBLIC_PATHS = ["/login"];

export async function proxy(request: NextRequest) {
  // AUTH_DISABLED=1 opens pages without sign-in on this computer only (dev server, e2e). The live site and
  // previews ignore it, so no setting can open them (CLAUDE.md guardrail 3).
  const local = /^localhost(:\d+)?$/.test(request.headers.get("host") ?? "");
  if (local && process.env.AUTH_DISABLED?.trim() === "1") {
    // The mock agent only reads market/demo data, so it stays reachable; other APIs stay closed.
    if (request.nextUrl.pathname.startsWith("/api/") && !request.nextUrl.pathname.startsWith("/api/agent")) {
      return NextResponse.json({ error: "unavailable" }, { status: 503 });
    }
    return NextResponse.next({ request });
  }

  let response = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll: (list) => {
          list.forEach(({ name, value }) => request.cookies.set(name, value));
          response = NextResponse.next({ request });
          list.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
        },
      },
    },
  );

  const { data } = await supabase.auth.getUser();
  const email = data.user?.email?.toLowerCase();
  const owner = process.env.OWNER_EMAIL?.toLowerCase();
  const isOwner = !!email && !!owner && email === owner;
  const path = request.nextUrl.pathname;
  const isPublic = PUBLIC_PATHS.includes(path);

  if (data.user && !isOwner) {
    // Single-user app: any other account is signed out (CLAUDE.md guardrail 3).
    await supabase.auth.signOut();
  }
  if (!isOwner && !isPublic) {
    if (path.startsWith("/api/")) {
      return NextResponse.json({ error: "unauthorized" }, { status: 401 });
    }
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    return NextResponse.redirect(url);
  }
  return response;
}

export const config = {
  // Only build files skip the gate, so no address shows the app to a signed-out visitor.
  matcher: ["/((?!_next/static|_next/image|favicon.ico$).*)"],
};
