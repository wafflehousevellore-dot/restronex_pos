/** A small example bill that Meta's reviewers see when they check the bill message. */
export function sampleBillPdf(): Buffer {
  const lines = [
    "SAMPLE BILL",
    "Sample Restaurant",
    "Bill no: INV-2026-001",
    "1 x Masala Dosa          Rs. 120.00",
    "1 x Filter Coffee        Rs. 40.00",
    "Total                    Rs. 160.00",
    "Payment: PAID (UPI)",
    "Thank you for visiting!",
  ];
  const text = `BT /F1 14 Tf 50 780 Td 24 TL ${lines.map((l) => `(${l.replace(/([()\\])/g, "\\$1")}) Tj T*`).join(" ")} ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>",
    `<< /Length ${text.length} >>\nstream\n${text}\nendstream`,
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = objects.map((body, i) => {
    const at = pdf.length;
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return at;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  pdf += offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("");
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, "latin1");
}
