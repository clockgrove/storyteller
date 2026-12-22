import { admit, COOKIE } from "../../../lib/access.ts";

export async function POST(request: Request) {
  const form = await request.formData();
  const cookie = admit(String(form.get("code") ?? ""));
  const headers = new Headers({ location: cookie ? "/" : "/?wrong=1", "cache-control": "no-store" });
  if (cookie) {
    const secure = request.headers.get("x-forwarded-proto") === "https" ? "; Secure" : "";
    headers.set("set-cookie", `${COOKIE}=${cookie}; Path=/; Max-Age=7776000; HttpOnly; SameSite=Lax${secure}`);
  }
  return new Response(null, { status: 303, headers });
}
