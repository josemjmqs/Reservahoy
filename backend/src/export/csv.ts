// Planillas CSV para descargar los datos del negocio (docs/plan-borrado.md,
// PR 3), sin dependencias: separadas por coma, con comillas cuando hace falta
// y CRLF entre filas (RFC 4180). Llevan BOM para que Excel lea los acentos

export type Cell = string | number | null | undefined;

const BOM = '﻿';

// Una celda que empieza con estos caracteres se abre como fórmula en Excel,
// LibreOffice o Google Sheets (inyección de fórmulas en CSV): un cliente que
// reserva con el nombre "=HYPERLINK(...)" no debe ejecutarse en el computador
// del dueño. Se antepone un apóstrofo, que la deja como texto
const FORMULA_START = /^[=+\-@\t\r]/;

export function csvCell(value: Cell): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return String(value);
  const text = FORMULA_START.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv(header: string[], rows: Cell[][]): string {
  const lines = [header, ...rows].map((row) => row.map(csvCell).join(','));
  return BOM + lines.join('\r\n') + '\r\n';
}
