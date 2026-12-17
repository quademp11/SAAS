/**
 * Expense attachments: an image or a PDF, stored outside the web root and
 * served only through an authorised route.
 *
 * The type is decided by the bytes, not by the upload name or the browser's
 * content type. The name is sanitised to a plain base name. The file on disk
 * gets a random key, so a URL cannot be guessed. Tenant and permission checks
 * happen before any byte is read back.
 */

import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { withTenant, type Db } from "./db";
import { NotFoundError, ValidationError } from "./errors";
import { safeAttachmentName } from "./expenses";
import type { PermissionContext } from "./rbac";

export const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;
/** Total attachment storage allowed for one business. */
export const MAX_ATTACHMENT_STORAGE_BYTES_PER_BUSINESS = 100 * 1024 * 1024;

/**
 * Virus-scan hook. Runs before an attachment is stored. It is a no-op in this
 * prototype; replace it with a real scanner before public launch. The hook must
 * throw a ValidationError to reject a file.
 */
export async function scanAttachment(_bytes: Uint8Array): Promise<void> {
  // Intentionally empty: no antivirus service is wired yet.
}

export type StoredAttachment = {
  filename: string;
  contentType: string;
  sizeBytes: number;
  sha256: string;
  storageKey: string;
};

export type AttachmentStorage = {
  put(key: string, bytes: Uint8Array): Promise<void>;
  get(key: string): Promise<Uint8Array>;
  remove(key: string): Promise<void>;
};

/** Development storage: a private folder beside the app, never served by Next. */
export function localDiskStorage(dir = process.env.EXPENSE_ATTACHMENT_DIR ?? path.join(process.cwd(), ".data", "expense-attachments")): AttachmentStorage {
  const resolve = (key: string) => {
    if (!/^[a-f0-9-]{36}\.(png|jpg|webp|pdf)$/.test(key)) {
      throw new ValidationError("That attachment reference is not valid");
    }
    return path.join(dir, key);
  };
  return {
    async put(key, bytes) {
      await mkdir(dir, { recursive: true });
      await writeFile(resolve(key), bytes);
    },
    async get(key) {
      try {
        return new Uint8Array(await readFile(resolve(key)));
      } catch {
        throw new NotFoundError("The attachment file is missing");
      }
    },
    async remove(key) {
      await unlink(resolve(key)).catch(() => {});
    },
  };
}

let defaultStorage: AttachmentStorage | null = null;
export function attachmentStorage(): AttachmentStorage {
  defaultStorage ??= localDiskStorage();
  return defaultStorage;
}

const SIGNATURES: { type: string; test: (bytes: Uint8Array) => boolean }[] = [
  {
    type: "application/pdf",
    test: (bytes) =>
      bytes.length > 5 &&
      bytes[0] === 0x25 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x44 &&
      bytes[3] === 0x46 &&
      bytes[4] === 0x2d,
  },
  {
    type: "image/png",
    test: (bytes) =>
      bytes.length > 8 &&
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47 &&
      bytes[4] === 0x0d &&
      bytes[5] === 0x0a &&
      bytes[6] === 0x1a &&
      bytes[7] === 0x0a,
  },
  {
    type: "image/jpeg",
    test: (bytes) => bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff,
  },
  {
    type: "image/webp",
    test: (bytes) =>
      bytes.length > 12 &&
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46 &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x45 &&
      bytes[10] === 0x42 &&
      bytes[11] === 0x50,
  },
];

/** Sniff the file type from its first bytes. Throws for anything else. */
export function sniffAttachmentType(bytes: Uint8Array): string {
  for (const signature of SIGNATURES) {
    if (signature.test(bytes)) return signature.type;
  }
  throw new ValidationError("Attach a PDF, PNG, JPEG or WebP file");
}

const EXTENSION: Record<string, string> = {
  "application/pdf": "pdf",
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
};

export async function saveAttachment(
  db: Db,
  context: PermissionContext,
  expenseId: string,
  input: { filename: string; bytes: Uint8Array },
  storage: AttachmentStorage = attachmentStorage(),
): Promise<{ id: string; filename: string; contentType: string; sizeBytes: number }> {
  if (input.bytes.byteLength === 0) throw new ValidationError("The file is empty");
  if (input.bytes.byteLength > MAX_ATTACHMENT_BYTES) {
    throw new ValidationError("The file is larger than 5 MB");
  }
  await scanAttachment(input.bytes);
  const contentType = sniffAttachmentType(input.bytes);
  const filename = safeAttachmentName(input.filename);
  const sha256 = createHash("sha256").update(input.bytes).digest("hex");
  const storageKey = `${randomUUID()}.${EXTENSION[contentType]}`;

  try {
    return await withTenant(db, context, async (tx) => {
      const expenses = await tx.query<{ id: string }>(
        `select id from expenses where business_id = $1 and id = $2`,
        [context.businessId, expenseId],
      );
      if (!expenses[0]) throw new NotFoundError("Expense not found");

      const usage = await tx.query<{ total: string }>(
        `select coalesce(sum(size_bytes), 0)::text as total from expense_attachments where business_id = $1`,
        [context.businessId],
      );
      if (Number(usage[0]?.total ?? "0") + input.bytes.byteLength > MAX_ATTACHMENT_STORAGE_BYTES_PER_BUSINESS) {
        throw new ValidationError("Attachment storage limit reached for this business");
      }

      await storage.put(storageKey, input.bytes);
      try {
        const rows = await tx.query<{ id: string }>(
          `insert into expense_attachments
             (business_id, expense_id, filename, content_type, size_bytes, sha256, storage_key, created_by_user_id)
           values ($1, $2, $3, $4, $5, $6, $7, $8)
           returning id`,
          [
            context.businessId,
            expenseId,
            filename,
            contentType,
            input.bytes.byteLength,
            sha256,
            storageKey,
            context.userId,
          ],
        );
        const id = rows[0]?.id;
        if (!id) throw new Error("Could not record the attachment");
        return { id, filename, contentType, sizeBytes: input.bytes.byteLength };
      } catch (error) {
        await storage.remove(storageKey);
        throw error;
      }
    });
  } catch (error) {
    throw error;
  }
}

export async function readAttachment(
  db: Db,
  context: PermissionContext,
  expenseId: string,
  attachmentId: string,
  storage: AttachmentStorage = attachmentStorage(),
): Promise<{ filename: string; contentType: string; bytes: Uint8Array }> {
  return withTenant(db, context, async (tx) => {
    const rows = await tx.query<{
      filename: string;
      content_type: string;
      storage_key: string;
    }>(
      `select filename, content_type, storage_key from expense_attachments
        where business_id = $1 and expense_id = $2 and id = $3`,
      [context.businessId, expenseId, attachmentId],
    );
    const row = rows[0];
    if (!row) throw new NotFoundError("Attachment not found");
    return {
      filename: row.filename,
      contentType: row.content_type,
      bytes: await storage.get(row.storage_key),
    };
  });
}

export async function listAttachments(
  db: Db,
  context: PermissionContext,
  expenseId: string,
): Promise<{ id: string; filename: string; contentType: string; sizeBytes: number }[]> {
  return withTenant(db, context, async (tx) => {
    const rows = await tx.query<{ id: string; filename: string; content_type: string; size_bytes: string }>(
      `select id, filename, content_type, size_bytes::text from expense_attachments
        where business_id = $1 and expense_id = $2 order by created_at asc`,
      [context.businessId, expenseId],
    );
    return rows.map((row) => ({
      id: row.id,
      filename: row.filename,
      contentType: row.content_type,
      sizeBytes: Number(row.size_bytes),
    }));
  });
}
