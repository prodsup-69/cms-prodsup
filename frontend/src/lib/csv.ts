import Papa from 'papaparse';

/**
 * Parse a CSV file with a header row. Accepts UTF-8 with or without BOM
 * (Excel "CSV UTF-8"). Rejects files that are not valid UTF-8, which is what
 * Excel's plain "CSV" produces for Thai text on Windows.
 */
export async function parseCsvFile(file: File): Promise<{
  headers: string[];
  rows: Record<string, string>[];
}> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); // strips a BOM
  } catch {
    throw new Error(
      'File is not UTF-8. In Excel use "Save As → CSV UTF-8 (Comma delimited)".',
    );
  }
  const res = Papa.parse<Record<string, string>>(text, {
    header: true,
    skipEmptyLines: 'greedy',
    transformHeader: (h) => h.trim(),
    transform: (v) => v.trim(),
  });
  if (res.errors.length) {
    const e = res.errors[0];
    throw new Error(`CSV error on row ${(e.row ?? 0) + 2}: ${e.message}`);
  }
  return { headers: res.meta.fields ?? [], rows: res.data };
}

export function downloadCsv(filename: string, rows: string[][]) {
  const text = rows
    .map((r) =>
      r
        .map((c) => (/[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c))
        .join(','),
    )
    .join('\r\n');
  // BOM so Excel opens Thai text correctly
  const blob = new Blob([String.fromCharCode(0xfeff) + text], {
    type: 'text/csv;charset=utf-8',
  });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}
