import { requireAuth } from "@/lib/serverAuth";
import { NextRequest, NextResponse } from "next/server";
import fs from "fs";
import path from "path";

const MIME_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".pdf": "application/pdf",
};

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireAuth([
      "SUPER_ADMIN",
      "SCHOOL_ADMIN",
      "PRINCIPAL",
      "HR_MANAGER",
      "TEACHER",
      "PARENT",
      "STUDENT",
      "LIBRARIAN",
      "TRANSPORT_MANAGER",
      "ACCOUNTANT",
    ]);

    const key = req.nextUrl.searchParams.get("key");
    if (!key) {
      return NextResponse.json({ error: "Missing key" }, { status: 400 });
    }

    const normalizedKey = key.replace(/\\/g, "/").replace(/^\/+/, "");
    if (ctx.role !== "SUPER_ADMIN") {
      if (!ctx.schoolId || !normalizedKey.startsWith(`${ctx.schoolId}/`)) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
    }

    const uploadBase = path.resolve(process.cwd(), "public", "uploads");
    const sanitizedKey = key
      .split(/[\/\\]/)
      .map((segment) => segment.replace(/[^a-zA-Z0-9.\-_]/g, "_"))
      .filter((segment) => segment !== "." && segment !== "..")
      .join(path.sep);

    const resolvedPath = path.resolve(uploadBase, sanitizedKey);
    if (!resolvedPath.startsWith(uploadBase) || resolvedPath === uploadBase) {
      return NextResponse.json({ error: "Invalid file path" }, { status: 400 });
    }

    if (!fs.existsSync(resolvedPath)) {
      return NextResponse.json({ error: "File not found" }, { status: 404 });
    }

    const ext = path.extname(resolvedPath).toLowerCase();
    const contentType = MIME_TYPES[ext] || "application/octet-stream";
    const fileBuffer = await fs.promises.readFile(resolvedPath);

    return new NextResponse(fileBuffer, {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Cache-Control": "private, max-age=300",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error: any) {
    const msg = error?.message || "Failed to load file";
    const status = msg === "UNAUTHORIZED" ? 401 : msg === "FORBIDDEN" ? 403 : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}
