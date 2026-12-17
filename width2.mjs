import { PDFDocument, StandardFonts } from "pdf-lib";
const pdf = await PDFDocument.create();
const f = await pdf.embedFont(StandardFonts.Helvetica);
const text = "Account 6000 (ledger postings outside expense categories)";
console.log("Helvetica width:", f.widthOfTextAtSize(text, 8.5));
