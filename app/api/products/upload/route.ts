import { randomUUID } from "node:crypto";
import { mkdir, open, unlink } from "node:fs/promises";
import path from "node:path";
import { revalidatePath } from "next/cache";
import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/server/auth";
import { hasPermission } from "@/lib/server/authorization";
import { db } from "@/lib/server/db";
import { toActionError } from "@/lib/server/errors";
import { createProductSchema, updateProductSchema } from "@/modules/products/schema";
import { createProduct, updateProduct } from "@/modules/products/service";

export const dynamic = "force-dynamic";

const MAX_FILE_SIZE_BYTES = 2 * 1024 * 1024; // 2 MB
const MAX_REQUEST_BYTES = MAX_FILE_SIZE_BYTES + 16 * 1024;
const UPLOAD_DIR = path.join(process.cwd(), "data", "uploads", "products");

const ALLOWED_MIME_TO_EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
};

function matchesImageSignature(buffer: Buffer, ext: string): boolean {
  if (buffer.length < 12) return false;
  if (ext === "jpg") {
    return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }
  if (ext === "png") {
    return (
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47
    );
  }
  if (ext === "gif") {
    const header = buffer.subarray(0, 6).toString("ascii");
    return header === "GIF87a" || header === "GIF89a";
  }
  if (ext === "webp") {
    return (
      buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
      buffer.subarray(8, 12).toString("ascii") === "WEBP"
    );
  }
  return false;
}

export async function POST(request: NextRequest) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json(
      { ok: false, message: "Authentication required." },
      { status: 401 },
    );
  }

  if (!hasPermission(session.user, "products:manage")) {
    return NextResponse.json(
      { ok: false, message: "You do not have permission to upload product images." },
      { status: 403 },
    );
  }

  let uploaded: { filepath: string; imageUrl: string } | undefined;
  let saved = false;
  try {
    const reader = request.body?.getReader();
    if (!reader) return NextResponse.json({ ok: false, message: "กรุณาเลือกไฟล์รูปภาพ" }, { status: 400 });
    const chunks: Uint8Array[] = [];
    let length = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        length += value.byteLength;
        if (length > MAX_REQUEST_BYTES) {
          await reader.cancel().catch(() => {});
          return NextResponse.json({ ok: false, message: "ขนาดไฟล์รูปภาพต้องไม่เกิน 2 MB" }, { status: 413 });
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    const formData = await new Response(Buffer.concat(chunks, length), {
      headers: { "Content-Type": request.headers.get("content-type") ?? "" },
    }).formData();
    const file = formData.get("file");

    if (!(file instanceof File)) {
      return NextResponse.json(
        { ok: false, message: "Please select an image file." },
        { status: 400 },
      );
    }

    const ext = ALLOWED_MIME_TO_EXT[file.type];
    if (!ext) {
      return NextResponse.json(
        {
          ok: false,
          message: "รองรับเฉพาะไฟล์รูปภาพ JPG, PNG, WebP หรือ GIF เท่านั้น",
        },
        { status: 400 },
      );
    }

    if (file.size <= 0 || file.size > MAX_FILE_SIZE_BYTES) {
      return NextResponse.json(
        { ok: false, message: "ขนาดไฟล์รูปภาพต้องไม่เกิน 2 MB" },
        { status: 400 },
      );
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    if (!matchesImageSignature(buffer, ext)) {
      return NextResponse.json(
        { ok: false, message: "ไฟล์ที่อัปโหลดไม่ใช่รูปภาพที่ถูกต้อง" },
        { status: 400 },
      );
    }

    const mode = formData.get("mode");
    const rawPayload = formData.get("product");
    if (typeof rawPayload !== "string" || (mode !== "create" && mode !== "edit")) {
      return NextResponse.json({ ok: false, message: "ข้อมูลสินค้าไม่ครบถ้วน" }, { status: 400 });
    }
    let payload: unknown;
    try { payload = JSON.parse(rawPayload); } catch {
      return NextResponse.json({ ok: false, message: "ข้อมูลสินค้าไม่ถูกต้อง" }, { status: 400 });
    }
    const create = mode === "create" ? createProductSchema.safeParse(payload) : null;
    const update = mode === "edit" ? updateProductSchema.safeParse(payload) : null;
    const saveProduct = create?.success
      ? (imageUrl: string) => createProduct(db, session.user, { ...create.data, imageUrl })
      : update?.success
        ? (imageUrl: string) => updateProduct(db, session.user, { ...update.data, imageUrl })
        : null;
    if (!saveProduct) {
      return NextResponse.json({ ok: false, message: "กรุณาตรวจสอบรายละเอียดสินค้า" }, { status: 400 });
    }

    const filename = `${randomUUID()}.${ext}`;
    const imageUrl = `/api/products/image/${filename}`;
    await mkdir(UPLOAD_DIR, { recursive: true });
    const filepath = path.join(UPLOAD_DIR, filename);
    const handle = await open(filepath, "wx");
    uploaded = { filepath, imageUrl };
    try {
      await handle.writeFile(buffer);
    } finally {
      await handle.close();
    }
    const product = await saveProduct(imageUrl);
    saved = true;
    revalidatePath("/products");
    revalidatePath("/pos");
    revalidatePath("/dashboard");
    return NextResponse.json({ ok: true, data: product }, { status: mode === "create" ? 201 : 200 });
  } catch (error) {
    const result = toActionError(error);
    return NextResponse.json(result, { status: result.code === "INTERNAL_ERROR" ? 500 : 400 });
  } finally {
    if (uploaded && !saved) {
      const { filepath, imageUrl } = uploaded;
      // If the database is unavailable, retain the file rather than risk a broken product image.
      await db.product.count({ where: { imageUrl } }).then(async count => {
        if (!count) await unlink(filepath);
      }).catch(() => {});
    }
  }
}
