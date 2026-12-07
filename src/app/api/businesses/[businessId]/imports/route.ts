import { database } from "@/server/database";
import { assertSameOrigin, errorResponse, json, requireBusiness } from "@/server/http";
import {
  analyzeImport,
  commitImport,
  IMPORT_TARGETS,
  parseSpreadsheet,
  REQUIRED_TARGETS,
  suggestMapping,
  type ImportEntity,
} from "@/server/imports";
import { ValidationError } from "@/server/errors";

export const maxDuration = 60;

export async function POST(request: Request, context: { params: Promise<{ businessId: string }> }) {
  try {
    assertSameOrigin(request);
    const db = database();
    const { businessId } = await context.params;
    const ctx = await requireBusiness(db, request, businessId, "import.run");

    const form = await request.formData();
    const file = form.get("file");
    if (!(file instanceof File)) throw new ValidationError("Choose a CSV or Excel file");
    const entity = String(form.get("entity") ?? "");
    if (entity !== "customers" && entity !== "products") throw new ValidationError("Unsupported import type");
    const mappingRaw = String(form.get("mapping") ?? "");
    const commit = String(form.get("commit") ?? "false") === "true";

    const sheet = await parseSpreadsheet(file.name, new Uint8Array(await file.arrayBuffer()));

    if (!mappingRaw) {
      return json({
        headers: sheet.headers,
        totalRows: sheet.rows.length,
        suggested: suggestMapping(entity as ImportEntity, sheet.headers),
        targets: IMPORT_TARGETS[entity as ImportEntity],
        required: REQUIRED_TARGETS[entity as ImportEntity],
        preview: sheet.rows.slice(0, 5),
      });
    }

    let mapping: Record<string, unknown>;
    try {
      mapping = JSON.parse(mappingRaw) as Record<string, unknown>;
    } catch {
      throw new ValidationError("The column mapping is not valid JSON");
    }
    if (typeof mapping !== "object" || mapping === null || Array.isArray(mapping)) {
      throw new ValidationError("The column mapping must be an object");
    }

    if (commit) {
      const result = await commitImport(db, ctx, {
        entity: entity as ImportEntity,
        fileName: file.name,
        sheet,
        mapping,
      });
      return json(result, 201);
    }
    const { report } = await analyzeImport(db, ctx, { entity: entity as ImportEntity, sheet, mapping });
    return json({ report });
  } catch (error) {
    return errorResponse(error);
  }
}
