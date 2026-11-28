import { NextResponse } from "next/server";
import { db } from "@/lib/db";

/** GET /api — liveness plus a real database round-trip. */
export async function GET() {
  try {
    await db.$queryRaw`SELECT 1`;
    return NextResponse.json({
      ok: true,
      service: "glancewire",
      database: "ok",
      time: new Date().toISOString(),
    });
  } catch {
    return NextResponse.json(
      { ok: false, service: "glancewire", database: "unavailable" },
      { status: 503 },
    );
  }
}
