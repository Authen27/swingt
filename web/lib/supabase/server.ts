import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";

export async function createClient() {
  const cookieStore = await cookies();
  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll: () => cookieStore.getAll(),
        setAll: (list) => {
          try {
            list.forEach(({ name, value, options }) => cookieStore.set(name, value, options));
          } catch {
            // Called from a Server Component: the proxy (proxy.ts) refreshes the session instead.
          }
        },
      },
    },
  );
}

/** Returns the signed-in owner, or null for anyone else. */
export async function getOwner() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  const email = data.user?.email?.toLowerCase();
  const owner = process.env.OWNER_EMAIL?.toLowerCase();
  if (!email || !owner || email !== owner) return null;
  return { supabase, user: data.user! };
}
