import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { ADMIN_AUTH_ENABLED } from "@/lib/admin/auth-toggle";
import { isAdminRequest } from "@/lib/admin/auth";

/**
 * حماية مركزية لكل مسارات لوحة الإدارة.
 * مسارات الدخول/الجلسة/الخروج مستثناة حتى يتمكن الزائر من تسجيل الدخول.
 */

const PUBLIC_PATHS = new Set([
  "/api/admin/login",
  "/api/admin/session",
  "/api/admin/logout",
]);

export function proxy(request: NextRequest) {
  /* تعطيل مؤقت بطلب المستخدم — انظر src/lib/admin/auth-toggle.ts
     لإعادة التفعيل بسطر واحد دون لمس منطق المصادقة أدناه. */
  if (!ADMIN_AUTH_ENABLED) return NextResponse.next();

  if (PUBLIC_PATHS.has(request.nextUrl.pathname)) return NextResponse.next();

  if (!isAdminRequest(request)) {
    return NextResponse.json(
      { ok: false, error: "admin_auth_required" },
      { status: 401 },
    );
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/api/admin/:path*"],
};
