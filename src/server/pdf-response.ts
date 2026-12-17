import { NextResponse } from "next/server";
import { streamBytes } from "./http";

/** A PDF download that must never be cached by a proxy. */
export function pdfResponse(bytes: Uint8Array, filename: string, disposition: "inline" | "attachment" = "inline"): NextResponse {
  const safeName = filename.replace(/[^A-Za-z0-9._-]/g, "-").slice(0, 80) || "document.pdf";
  return new NextResponse(streamBytes(bytes), {
    headers: {
      "content-type": "application/pdf",
      "content-disposition": `${disposition}; filename="${safeName}"`,
      "cache-control": "no-store",
    },
  });
}

export function paperFrom(request: Request): "a4" | "receipt" {
  return new URL(request.url).searchParams.get("paper") === "receipt" ? "receipt" : "a4";
}
