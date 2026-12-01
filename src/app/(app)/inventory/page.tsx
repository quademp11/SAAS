"use client";

import {
  Archive,
  ArrowDownToLine,
  Barcode,
  Boxes,
  ChevronRight,
  Download,
  Package,
  Plus,
  Search,
  SlidersHorizontal,
} from "lucide-react";
import { useMemo, useState } from "react";
import { Sparkline } from "@/components/charts";
import { Badge, Button, Card, EmptyState, Input, PageHeader, SectionTitle, Sheet, toast } from "@/components/ui";
import { products, type Product } from "@/lib/data";
import { money, qty } from "@/lib/money";

const views = [
  { id: "all", label: "All products" },
  { id: "low", label: "Low stock" },
  { id: "out", label: "Out of stock" },
  { id: "expiring", label: "Expiring" },
  { id: "archived", label: "Archived" },
];

const statusMap: Record<Product["status"], { label: string; tone: "good" | "warn" | "bad" | "info" }> = {
  in: { label: "In stock", tone: "good" },
  low: { label: "Low", tone: "warn" },
  out: { label: "Out", tone: "bad" },
  expiring: { label: "Expiring", tone: "info" },
};

const movementHistory = [
  { date: "28 Nov", label: "Sale · INV-2026-0146", delta: -4 },
  { date: "24 Nov", label: "Goods received · GRN-0088", delta: 24 },
  { date: "19 Nov", label: "Sale · INV-2026-0139", delta: -6 },
  { date: "14 Nov", label: "Adjustment · damaged", delta: -2 },
];

export default function InventoryPage() {
  const [view, setView] = useState("all");
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("all");
  const [selected, setSelected] = useState<string[]>([]);
  const [active, setActive] = useState<Product | null>(null);

  const categories = useMemo(() => ["all", ...Array.from(new Set(products.map((product) => product.category)))], []);

  const filtered = useMemo(() => {
    if (view === "archived") return [];
    return products.filter((product) => {
      if (view === "low" && product.status !== "low") return false;
      if (view === "out" && product.status !== "out") return false;
      if (view === "expiring" && product.status !== "expiring") return false;
      if (category !== "all" && product.category !== category) return false;
      const needle = query.trim().toLowerCase();
      if (needle && !`${product.name} ${product.sku}`.toLowerCase().includes(needle)) return false;
      return true;
    });
  }, [view, query, category]);

  const totalValue = products.reduce((sum, product) => sum + product.stock * product.cost, 0);
  const lowCount = products.filter((product) => product.status !== "in").length;

  const toggle = (id: string) => {
    setSelected((current) =>
      current.includes(id) ? current.filter((entry) => entry !== id) : [...current, id],
    );
  };

  return (
    <>
      <PageHeader
        eyebrow="Products"
        title="Inventory"
        subtitle={`${products.length} products · ${money(totalValue, { whole: true })} at cost · ${lowCount} need attention`}
        actions={
          <>
            <Button icon={Barcode} onClick={() => toast("Camera scanner opens — point at a barcode")} className="hidden sm:inline-flex">
              Scan
            </Button>
            <Button icon={Download} onClick={() => toast("Inventory exported to Excel")} className="hidden sm:inline-flex">
              Export
            </Button>
            <Button variant="primary" icon={Plus} onClick={() => toast("New product sheet opens")}>
              Add product
            </Button>
          </>
        }
      />

      <Card pad={false} className="overflow-hidden">
        <div className="flex flex-wrap items-center gap-2 border-b border-line p-3">
          <div className="relative min-w-[180px] flex-1">
            <Search className="pointer-events-none absolute start-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" aria-hidden />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              className="input h-9 ps-9"
              placeholder="Search products or SKU…"
              aria-label="Search products"
            />
          </div>
          <select
            className="input select h-9 w-auto min-w-[130px]"
            value={category}
            onChange={(event) => setCategory(event.target.value)}
            aria-label="Filter by category"
          >
            {categories.map((option) => (
              <option key={option} value={option}>
                {option === "all" ? "All categories" : option}
              </option>
            ))}
          </select>
          <Button size="sm" icon={SlidersHorizontal} onClick={() => toast("Column chooser opens")} className="hidden sm:inline-flex">
            Columns
          </Button>
        </div>

        <div className="no-scrollbar flex items-center gap-1 overflow-x-auto border-b border-line px-3 py-2">
          {views.map((option) => {
            const count =
              option.id === "low"
                ? products.filter((p) => p.status === "low").length
                : option.id === "out"
                  ? products.filter((p) => p.status === "out").length
                  : option.id === "expiring"
                    ? products.filter((p) => p.status === "expiring").length
                    : null;
            return (
              <button
                key={option.id}
                onClick={() => setView(option.id)}
                className={`flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1.5 text-[11.5px] font-medium transition-colors ${
                  view === option.id
                    ? "bg-[var(--accent-soft)] text-[var(--accent-soft-ink)]"
                    : "text-muted hover:bg-[var(--surface-2)] hover:text-ink"
                }`}
              >
                {option.label}
                {count ? (
                  <span className="tnum rounded-full bg-[var(--surface-3)] px-1.5 py-px text-[10px]">{count}</span>
                ) : null}
              </button>
            );
          })}
          <span className="ms-auto hidden shrink-0 items-center gap-1 ps-3 text-[10.5px] text-muted sm:flex">
            Saved views are owner-defined
          </span>
        </div>

        {selected.length > 0 ? (
          <div className="rise flex flex-wrap items-center gap-2 border-b border-line bg-[var(--accent-soft)] px-3 py-2">
            <span className="text-[11.5px] font-semibold text-[var(--accent-soft-ink)]">
              {selected.length} selected
            </span>
            <div className="ms-auto flex gap-2">
              <Button size="sm" icon={ArrowDownToLine} onClick={() => toast("Bulk stock adjustment opens")}>
                Adjust
              </Button>
              <Button size="sm" icon={Archive} onClick={() => toast("Archived with undo")}>
                Archive
              </Button>
            </div>
          </div>
        ) : null}

        {filtered.length === 0 ? (
          <EmptyState
            icon={view === "archived" ? Archive : Boxes}
            title={view === "archived" ? "Nothing archived yet" : "No products match"}
            body={
              view === "archived"
                ? "Archived products keep their history and can be restored at any time. Nothing is ever deleted."
                : "Try a different search, clear the category filter, or add the product you are looking for."
            }
            action={
              <div className="flex gap-2">
                <Button
                  onClick={() => {
                    setQuery("");
                    setCategory("all");
                    setView("all");
                  }}
                >
                  Clear filters
                </Button>
                <Button variant="primary" icon={Plus} onClick={() => toast("New product sheet opens")}>
                  Add product
                </Button>
              </div>
            }
          />
        ) : (
          <>
            <div className="table-wrap hidden sm:block" tabIndex={0} role="region" aria-label="Products">
              <table className="table">
                <thead>
                  <tr>
                    <th className="w-9">
                      <input
                        type="checkbox"
                        className="h-3.5 w-3.5 accent-[var(--accent)]"
                        aria-label="Select all products"
                        checked={selected.length === filtered.length}
                        onChange={(event) => setSelected(event.target.checked ? filtered.map((p) => p.id) : [])}
                      />
                    </th>
                    <th>Product</th>
                    <th className="hidden md:table-cell">Category</th>
                    <th className="num">On hand</th>
                    <th className="num">Reorder</th>
                    <th className="num hidden md:table-cell">Unit cost</th>
                    <th className="num">Value</th>
                    <th>Status</th>
                    <th className="w-8" />
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((product) => (
                    <tr key={product.id} className="cursor-pointer" onClick={() => setActive(product)}>
                      <td onClick={(event) => event.stopPropagation()}>
                        <input
                          type="checkbox"
                          className="h-3.5 w-3.5 accent-[var(--accent)]"
                          aria-label={`Select ${product.name}`}
                          checked={selected.includes(product.id)}
                          onChange={() => toggle(product.id)}
                        />
                      </td>
                      <td>
                        <div className="strong text-[12.5px]">{product.name}</div>
                        <div className="text-[10.5px] text-muted">{product.sku}</div>
                      </td>
                      <td className="hidden md:table-cell">{product.category}</td>
                      <td className="num tnum font-medium">
                        {qty(product.stock)}
                        <span className="ms-1 text-[10.5px] font-normal text-muted">{product.unit}</span>
                      </td>
                      <td className="num tnum text-muted">{product.reorder}</td>
                      <td className="num tnum hidden md:table-cell">{money(product.cost)}</td>
                      <td className="num tnum">{money(product.stock * product.cost, { whole: true })}</td>
                      <td>
                        <Badge tone={statusMap[product.status].tone} dot>
                          {statusMap[product.status].label}
                        </Badge>
                      </td>
                      <td>
                        <ChevronRight className="h-3.5 w-3.5 text-muted" aria-hidden />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="sm:hidden">
              {filtered.map((product) => (
                <button
                  key={product.id}
                  onClick={() => setActive(product)}
                  className="flex w-full items-start gap-3 border-b border-line px-4 py-3 text-start last:border-b-0"
                >
                  <span className="mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-[9px] bg-[var(--surface-2)] text-muted">
                    <Package className="h-4 w-4" aria-hidden />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-start justify-between gap-2">
                      <span className="block truncate text-[12.5px] font-medium text-ink">{product.name}</span>
                      <Badge tone={statusMap[product.status].tone} dot>
                        {statusMap[product.status].label}
                      </Badge>
                    </span>
                    <span className="mt-0.5 flex items-center justify-between text-[10.5px] text-muted">
                      <span>
                        {qty(product.stock)} {product.unit} · reorder {product.reorder}
                      </span>
                      <span className="tnum">{money(product.stock * product.cost, { whole: true })}</span>
                    </span>
                  </span>
                </button>
              ))}
            </div>
          </>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-4 py-3 text-[11.5px] text-muted">
          <span>
            {filtered.length} of {products.length} products
          </span>
          <span className="tnum">Stock value {money(totalValue, { whole: true })}</span>
        </div>
      </Card>

      <Sheet
        open={active !== null}
        onClose={() => setActive(null)}
        title={active?.name ?? "Product"}
        description={active ? `${active.sku} · ${active.category}` : undefined}
        footer={
          <div className="flex gap-2">
            <Button block icon={ArrowDownToLine} onClick={() => toast("Stock adjustment sheet opens")}>
              Adjust stock
            </Button>
            <Button
              variant="primary"
              block
              onClick={() => {
                toast("Saved");
                setActive(null);
              }}
            >
              Done
            </Button>
          </div>
        }
      >
        {active ? (
          <>
            <div className="grid grid-cols-3 gap-2">
              <div className="rounded-[10px] bg-[var(--surface-2)] p-3">
                <div className="text-[10px] text-muted">On hand</div>
                <div className="tnum mt-1 text-[18px] font-semibold text-ink">
                  {qty(active.stock)} <span className="text-[10px] font-normal text-muted">{active.unit}</span>
                </div>
              </div>
              <div className="rounded-[10px] bg-[var(--surface-2)] p-3">
                <div className="text-[10px] text-muted">Value at cost</div>
                <div className="tnum mt-1 text-[18px] font-semibold text-ink">
                  {money(active.stock * active.cost, { whole: true })}
                </div>
              </div>
              <div className="rounded-[10px] bg-[var(--surface-2)] p-3">
                <div className="text-[10px] text-muted">Sell price</div>
                <div className="tnum mt-1 text-[18px] font-semibold text-ink">{money(active.price, { whole: true })}</div>
              </div>
            </div>

            <div className="mt-4 rounded-[11px] border border-line p-3">
              <div className="flex items-center justify-between">
                <SectionTitle title="Last 30 days" hint="Units moved" />
                <Badge tone={active.status === "in" ? "good" : "warn"}>{statusMap[active.status].label}</Badge>
              </div>
              <div className="mt-3">
                <Sparkline data={[18, 24, 20, 31, 26, 35, 29, 41, 38, 44, 36, 30]} width={420} height={48} />
              </div>
            </div>

            <div className="mt-4">
              <SectionTitle title="Recent movements" hint="Append-only stock history" />
              <ul className="mt-2 divide-y divide-[var(--line)]">
                {movementHistory.map((movement) => (
                  <li key={movement.date + movement.label} className="flex items-center justify-between gap-3 py-2.5">
                    <div className="min-w-0">
                      <div className="truncate text-[12px] text-ink">{movement.label}</div>
                      <div className="text-[10.5px] text-muted">{movement.date}</div>
                    </div>
                    <span className={`tnum text-[12px] font-semibold ${movement.delta > 0 ? "text-[var(--good)]" : "text-ink"}`}>
                      {movement.delta > 0 ? "+" : ""}
                      {movement.delta}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          </>
        ) : null}
      </Sheet>
    </>
  );
}
