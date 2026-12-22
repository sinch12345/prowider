import { timingSafeEqual } from "crypto";

/** True only if the request carries the correct x-admin-key header. */
export function isAdmin(req: Request): boolean {
  const expected = process.env.TEST_TOOLS_KEY;
  if (!expected) return false; // no key configured: nobody gets in
  const given = Buffer.from(req.headers.get("x-admin-key") ?? "");
  const want = Buffer.from(expected);
  return given.length === want.length && timingSafeEqual(given, want);
}