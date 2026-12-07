/**
 * Global search for the command palette.
 *
 * One query per kind, capped, inside the tenant transaction: another business's
 * rows cannot appear even if the request names them. Pages are a small static
 * list, filtered by title, so the palette can also jump around the app.
 */

import { withTenant, type Db } from "./db";
import { likePattern } from "./list-query";
import type { PermissionContext } from "./rbac";

export type SearchKind = "customer" | "product" | "supplier" | "page";
export type SearchHit = {
  kind: SearchKind;
  id: string | null;
  title: string;
  subtitle: string;
  href: string;
};

const PAGES: readonly { title: string; href: string; keywords: string }[] = [
  { title: "Dashboard", href: "/dashboard", keywords: "home overview trial" },
  { title: "Customers", href: "/customers", keywords: "clients people" },
  { title: "Products", href: "/products", keywords: "items services catalogue catalog" },
  { title: "Suppliers", href: "/suppliers", keywords: "vendors purchases" },
  { title: "New invoice", href: "/sales/new", keywords: "sale bill" },
  { title: "Reports", href: "/reports", keywords: "trial balance ledger" },
  { title: "Account", href: "/account", keywords: "profile security sessions" },
  { title: "Import", href: "/import", keywords: "csv excel upload spreadsheet" },
];

export async function searchBusiness(
  db: Db,
  context: PermissionContext,
  rawQuery: string,
): Promise<{ query: string; hits: SearchHit[] }> {
  const query = rawQuery.trim().slice(0, 80);
  if (query.length < 2) return { query, hits: [] };
  const pattern = likePattern(query);

  return withTenant(db, context, async (tx) => {
    const customers = await tx.query<{ id: string; name: string; phone: string; email: string }>(
      `select id, name, phone, email from customers
        where archived_at is null
          and (name ilike $1 or phone ilike $1 or email ilike $1)
        order by lower(name) asc limit 5`,
      [pattern],
    );
    const products = await tx.query<{ id: string; name: string; sku: string; price_minor: string }>(
      `select id, name, sku, price_minor from products
        where archived_at is null
          and (name ilike $1 or sku ilike $1 or barcode ilike $1)
        order by lower(name) asc limit 5`,
      [pattern],
    );
    const suppliers = await tx.query<{ id: string; name: string; phone: string; email: string }>(
      `select id, name, phone, email from suppliers
        where archived_at is null
          and (name ilike $1 or phone ilike $1 or email ilike $1)
        order by lower(name) asc limit 5`,
      [pattern],
    );

    const needle = query.toLowerCase();
    const hits: SearchHit[] = [
      ...customers.map((row) => ({
        kind: "customer" as const,
        id: row.id,
        title: row.name,
        subtitle: row.phone || row.email || "Customer",
        href: "/customers",
      })),
      ...products.map((row) => ({
        kind: "product" as const,
        id: row.id,
        title: row.name,
        subtitle: row.sku || "Product",
        href: "/products",
      })),
      ...suppliers.map((row) => ({
        kind: "supplier" as const,
        id: row.id,
        title: row.name,
        subtitle: row.phone || row.email || "Supplier",
        href: "/suppliers",
      })),
      ...PAGES.filter(
        (page) => page.title.toLowerCase().includes(needle) || page.keywords.includes(needle),
      ).map((page) => ({
        kind: "page" as const,
        id: null,
        title: page.title,
        subtitle: "Page",
        href: page.href,
      })),
    ];
    return { query, hits };
  });
}
