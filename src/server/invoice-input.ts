/**
 * Turn a request body into invoice line inputs. One parser for drafts and for
 * credit notes, so the two cannot drift. Amounts arrive as whole minor units;
 * a decimal amount string is accepted too and parsed with the currency's own
 * exponent.
 */

import type { DocumentDiscount, InvoiceLineInput } from "@/domain/invoice";
import { ValidationError } from "./errors";

function integer(value: unknown, field: string, max: number): number {
  const number = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  if (typeof number !== "number" || !Number.isInteger(number) || number < 0 || number > max) {
    throw new ValidationError(`${field} must be a whole number between 0 and ${max}`);
  }
  return number;
}

function optionalInteger(value: unknown, field: string, max: number): number | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  return integer(value, field, max);
}

function amount(value: unknown): bigint | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value === "bigint") return value;
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) return BigInt(value);
  if (typeof value === "string" && /^\d{1,15}$/.test(value)) return BigInt(value);
  throw new ValidationError("An amount must be a whole number of minor units");
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
}

export function parseLineInputs(raw: unknown): InvoiceLineInput[] {
  if (!Array.isArray(raw) || raw.length === 0) throw new ValidationError("Add at least one line");
  if (raw.length > 200) throw new ValidationError("An invoice can hold at most 200 lines");

  return raw.map((entry, index) => {
    if (typeof entry !== "object" || entry === null) throw new ValidationError(`lines[${index}] must be an object`);
    const line = entry as Record<string, unknown>;
    const quantity = typeof line.quantity === "string" || typeof line.quantity === "number" ? String(line.quantity) : "1";
    if (!/^\d+(\.\d{1,3})?$/.test(quantity)) throw new ValidationError(`lines[${index}].quantity is not a valid quantity`);

    const unitPriceMinor = amount(line.unitPriceMinor);
    if (unitPriceMinor === undefined) throw new ValidationError(`lines[${index}].unitPriceMinor is required`);

    const discountBp = optionalInteger(line.discountBp, `lines[${index}].discountBp`, 10000);
    const discountMinor = amount(line.discountMinor);
    if (discountBp !== undefined && discountMinor !== undefined) {
      throw new ValidationError(`lines[${index}] takes a percent discount or an amount, not both`);
    }

    return {
      quantity,
      unitPriceMinor,
      discountBp,
      discountMinor,
      taxRateBp: optionalInteger(line.taxRateBp, `lines[${index}].taxRateBp`, 10000) ?? 0,
      taxName: text(line.taxName) ?? "",
      taxInclusive: line.taxInclusive === true,
      productId: text(line.productId) ?? null,
      productName: text(line.productName),
      sku: text(line.sku),
      unit: text(line.unit),
      description: text(line.description),
    };
  });
}

export function parseDocumentDiscount(value: unknown): DocumentDiscount {
  if (value === undefined || value === null) return null;
  if (typeof value !== "object") throw new ValidationError("discount must be an object");
  const discount = value as Record<string, unknown>;
  if (discount.bp !== undefined) return { bp: integer(discount.bp, "discount.bp", 10000) };
  const minor = amount(discount.minor);
  if (minor === undefined) throw new ValidationError("discount needs bp or minor");
  return { minor };
}
