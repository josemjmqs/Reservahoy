import { csvCell, toCsv } from './csv';

describe('csv', () => {
  it('deja el texto simple y los números tal cual, y lo vacío en blanco', () => {
    expect(csvCell('Ana Pérez')).toBe('Ana Pérez');
    expect(csvCell(12000)).toBe('12000');
    expect(csvCell(-5)).toBe('-5');
    expect(csvCell(null)).toBe('');
    expect(csvCell(undefined)).toBe('');
    expect(csvCell('')).toBe('');
  });

  it('pone entre comillas lo que tiene comas, comillas o saltos de línea', () => {
    expect(csvCell('Corte, lavado')).toBe('"Corte, lavado"');
    expect(csvCell('dijo "hola"')).toBe('"dijo ""hola"""');
    expect(csvCell('línea 1\nlínea 2')).toBe('"línea 1\nlínea 2"');
    expect(csvCell('a\r\nb')).toBe('"a\r\nb"');
  });

  it('una celda que se abriría como fórmula queda como texto', () => {
    expect(csvCell('=HYPERLINK("http://x","clic")')).toBe(
      `"'=HYPERLINK(""http://x"",""clic"")"`,
    );
    expect(csvCell('+56 9 1234 5678')).toBe("'+56 9 1234 5678");
    expect(csvCell('-2+3')).toBe("'-2+3");
    expect(csvCell('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(csvCell('\t=1')).toBe("'\t=1");
    expect(csvCell('\r=1')).toBe(`"'\r=1"`);
    // En medio del texto no importa
    expect(csvCell('Ana = Ana')).toBe('Ana = Ana');
  });

  it('arma la planilla con BOM, encabezado y CRLF', () => {
    expect(
      toCsv(
        ['Nombre', 'Monto'],
        [
          ['Ana', 1000],
          ['Luis, hijo', null],
        ],
      ),
    ).toBe('﻿Nombre,Monto\r\nAna,1000\r\n"Luis, hijo",\r\n');
    expect(toCsv(['Nombre'], [])).toBe('﻿Nombre\r\n');
  });
});
