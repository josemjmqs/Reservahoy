import { ForbiddenException } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { DateTime } from 'luxon';
import { deleteBusiness } from '../business/business-deletion';
import { erasedEmail, ERASED_NAME } from '../customers/erased';
import type { PrismaService } from '../prisma/prisma.service';
import { BusinessExportService } from './business-export.service';

// Descargar los datos del negocio contra PostgreSQL
const prisma = new PrismaClient();
const exports = new BusinessExportService(prisma as unknown as PrismaService);
const run = Date.now().toString(36);
const mail = (x: string) => `export-${x}-${run}@test.local`;
const slug = `int-export-a-${run}`;
const today = DateTime.now().setZone('America/Santiago').toISODate();

const users = {} as Record<'owner' | 'staff' | 'reception' | 'other', string>;
let businessId: string;
let otherBusinessId: string;

// Lee la planilla como la abriría una planilla de cálculo (RFC 4180)
function parse(csv: string): string[][] {
  expect(csv.startsWith('﻿')).toBe(true);
  expect(csv.endsWith('\r\n')).toBe(true);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const text = csv.slice(1);
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r' && text[i + 1] === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      i++;
    } else cell += ch;
  }
  return rows;
}

// Las filas como objetos, por el nombre de cada columna
function table(csv: string) {
  const [header, ...rows] = parse(csv);
  return {
    header,
    rows: rows.map((r) => Object.fromEntries(header.map((h, i) => [h, r[i]]))),
  };
}

beforeAll(async () => {
  [businessId, otherBusinessId] = (
    await Promise.all(
      [slug, `int-export-b-${run}`].map((s) =>
        prisma.business.create({ data: { name: 'Exportar', slug: s } }),
      ),
    )
  ).map((b) => b.id);
  for (const key of ['owner', 'staff', 'reception', 'other'] as const) {
    users[key] = (
      await prisma.user.create({
        data: { email: mail(key), name: key, password: 'x' },
      })
    ).id;
  }
  const owner = await prisma.member.create({
    data: {
      role: 'OWNER',
      displayName: 'Camila',
      userId: users.owner,
      businessId,
    },
  });
  await prisma.member.create({
    data: {
      role: 'STAFF',
      displayName: 'Diego',
      userId: users.staff,
      businessId,
    },
  });
  await prisma.member.create({
    data: {
      role: 'RECEPTION',
      bookable: false,
      displayName: 'Rita',
      userId: users.reception,
      businessId,
    },
  });
  const otherOwner = await prisma.member.create({
    data: {
      role: 'OWNER',
      displayName: 'Otra',
      userId: users.other,
      businessId: otherBusinessId,
    },
  });

  const [cut, beard] = await Promise.all(
    ['Corte', 'Barba'].map((name) =>
      prisma.service.create({ data: { name, durationMin: 30, businessId } }),
    ),
  );
  const shampoo = await prisma.product.create({
    data: { name: 'Shampoo', price: 5000, businessId },
  });

  // Ana reservó dos veces; Luis pidió borrar sus datos; el nombre de Eva se
  // abriría como fórmula
  const ana = await prisma.customer.create({
    data: {
      name: 'Ana, la de "siempre"',
      email: mail('ana'),
      phone: '+56912345678',
      businessId,
      createdAt: new Date('2026-03-01T15:00:00Z'),
    },
  });
  const luis = await prisma.customer.create({
    data: {
      name: 'Luis',
      email: mail('luis'),
      businessId,
      createdAt: new Date('2026-04-01T15:00:00Z'),
    },
  });
  await prisma.customer.update({
    where: { id: luis.id },
    data: { name: ERASED_NAME, email: erasedEmail(luis.id) },
  });
  await prisma.customer.create({
    data: {
      name: '=HYPERLINK("http://x","clic")',
      email: mail('eva'),
      businessId,
      createdAt: new Date('2026-05-01T15:00:00Z'),
    },
  });

  // Pedro se anotó desde el panel sin correo (docs/plan-reservas-panel.md)
  await prisma.customer.create({
    data: {
      name: 'Pedro',
      phone: '912345678',
      businessId,
      createdAt: new Date('2026-06-01T15:00:00Z'),
    },
  });

  // Una pagada con abono, con dos servicios y un producto, a las 10:00 de
  // Santiago (13:00 UTC en invierno)
  const paid = await prisma.booking.create({
    data: {
      startsAt: new Date('2026-07-10T14:00:00Z'),
      endsAt: new Date('2026-07-10T15:00:00Z'),
      status: 'CONFIRMED',
      notes: 'Primera vez\nllega tarde',
      businessId,
      memberId: owner.id,
      customerId: ana.id,
      createdAt: new Date('2026-07-01T16:30:00Z'),
      items: {
        create: [
          { serviceId: cut.id, position: 0, price: 12000 },
          { serviceId: beard.id, position: 1, price: 8000 },
        ],
      },
      products: {
        create: [
          { productId: shampoo.id, position: 0, quantity: 2, unitPrice: 5000 },
        ],
      },
    },
  });
  await prisma.payment.create({
    data: {
      status: 'APPROVED',
      amount: 9000,
      total: 30000,
      refundedAmount: 1000,
      policyText: 'Sin devolución',
      expiresAt: new Date('2026-07-01T17:00:00Z'),
      bookingId: paid.id,
      businessId,
    },
  });
  // Antes en el tiempo: va primero
  await prisma.booking.create({
    data: {
      startsAt: new Date('2026-06-02T13:00:00Z'),
      endsAt: new Date('2026-06-02T13:30:00Z'),
      status: 'NO_SHOW',
      businessId,
      memberId: owner.id,
      customerId: luis.id,
      createdAt: new Date('2026-06-01T12:00:00Z'),
      items: { create: [{ serviceId: cut.id, position: 0 }] },
    },
  });

  // Pedidos: uno cancelado con motivo y otro de Luis (borró sus datos) que
  // sigue abierto, pedido antes
  await prisma.order.create({
    data: {
      status: 'CANCELLED',
      notes: 'Lo retira\nsu hermano',
      cancelReason: 'Sin stock',
      manageToken: `export-order-a-${run}`,
      businessId,
      customerId: ana.id,
      createdAt: new Date('2026-07-02T16:30:00Z'),
      readyAt: new Date('2026-07-02T18:00:00Z'),
      closedAt: new Date('2026-07-03T13:05:00Z'),
      items: {
        create: [
          { productId: shampoo.id, position: 0, quantity: 3, unitPrice: 5000 },
        ],
      },
    },
  });
  await prisma.order.create({
    data: {
      manageToken: `export-order-b-${run}`,
      businessId,
      customerId: luis.id,
      createdAt: new Date('2026-06-05T12:00:00Z'),
      items: {
        create: [
          { productId: shampoo.id, position: 0, quantity: 1, unitPrice: 4500 },
        ],
      },
    },
  });

  // Del otro negocio: nunca aparece
  const stranger = await prisma.customer.create({
    data: { name: 'Ajena', email: mail('ajena'), businessId: otherBusinessId },
  });
  const otherProduct = await prisma.product.create({
    data: { name: 'Ajeno', price: 1000, businessId: otherBusinessId },
  });
  await prisma.order.create({
    data: {
      manageToken: `export-order-c-${run}`,
      businessId: otherBusinessId,
      customerId: stranger.id,
      items: {
        create: [
          {
            productId: otherProduct.id,
            position: 0,
            quantity: 1,
            unitPrice: 1000,
          },
        ],
      },
    },
  });
  const otherCut = await prisma.service.create({
    data: { name: 'Ajeno', durationMin: 30, businessId: otherBusinessId },
  });
  await prisma.booking.create({
    data: {
      startsAt: new Date('2026-06-03T13:00:00Z'),
      endsAt: new Date('2026-06-03T13:30:00Z'),
      businessId: otherBusinessId,
      memberId: otherOwner.id,
      customerId: stranger.id,
      items: { create: [{ serviceId: otherCut.id, position: 0 }] },
    },
  });
});

afterAll(async () => {
  await deleteBusiness(prisma, businessId);
  await deleteBusiness(prisma, otherBusinessId);
  await prisma.$disconnect();
});

describe('BusinessExportService.customers', () => {
  it('trae los clientes del negocio, sin el correo de uno borrado ni de uno que no lo dejó', async () => {
    const { filename, csv } = await exports.customers(users.owner);
    expect(filename).toBe(`clientes-${slug}-${today}.csv`);
    const { header, rows } = table(csv);
    expect(header).toEqual([
      'Nombre',
      'Correo',
      'Teléfono',
      'Cliente desde',
      'Reservas',
    ]);
    expect(rows).toEqual([
      {
        Nombre: 'Ana, la de "siempre"',
        Correo: mail('ana'),
        // Empieza con +: queda como texto
        Teléfono: "'+56912345678",
        'Cliente desde': '2026-03-01',
        Reservas: '1',
      },
      {
        Nombre: ERASED_NAME,
        Correo: '',
        Teléfono: '',
        'Cliente desde': '2026-04-01',
        Reservas: '1',
      },
      {
        // No se abre como fórmula
        Nombre: `'=HYPERLINK("http://x","clic")`,
        Correo: mail('eva'),
        Teléfono: '',
        'Cliente desde': '2026-05-01',
        Reservas: '0',
      },
      {
        Nombre: 'Pedro',
        Correo: '',
        Teléfono: '912345678',
        'Cliente desde': '2026-06-01',
        Reservas: '0',
      },
    ]);
  });

  it('solo un dueño la descarga', async () => {
    for (const user of [users.staff, users.reception]) {
      await expect(exports.customers(user)).rejects.toThrow(ForbiddenException);
    }
  });

  it('el dueño de otro negocio solo ve lo suyo', async () => {
    const { rows } = table((await exports.customers(users.other)).csv);
    expect(rows.map((r) => r.Nombre)).toEqual(['Ajena']);
  });
});

describe('BusinessExportService.bookings', () => {
  it('trae las reservas en orden, en la hora del negocio, con el pago', async () => {
    const { filename, csv } = await exports.bookings(users.owner);
    expect(filename).toBe(`reservas-${slug}-${today}.csv`);
    const { header, rows } = table(csv);
    expect(header).toEqual([
      'Fecha',
      'Inicio',
      'Término',
      'Servicios',
      'Productos',
      'Profesional',
      'Estado',
      'Cliente',
      'Correo',
      'Teléfono',
      'Notas',
      'Pago',
      'Monto del pago',
      'Total',
      'Devuelto',
      'Reservada el',
    ]);
    expect(rows).toEqual([
      {
        Fecha: '2026-06-02',
        Inicio: '09:00',
        Término: '09:30',
        Servicios: 'Corte',
        Productos: '',
        Profesional: 'Camila',
        Estado: 'No se presentó',
        Cliente: ERASED_NAME,
        Correo: '',
        Teléfono: '',
        Notas: '',
        Pago: '',
        'Monto del pago': '',
        Total: '',
        Devuelto: '',
        'Reservada el': '2026-06-01 08:00',
      },
      {
        Fecha: '2026-07-10',
        Inicio: '10:00',
        Término: '11:00',
        Servicios: 'Corte + Barba',
        Productos: '2 × Shampoo',
        Profesional: 'Camila',
        Estado: 'Confirmada',
        Cliente: 'Ana, la de "siempre"',
        Correo: mail('ana'),
        Teléfono: "'+56912345678",
        Notas: 'Primera vez\nllega tarde',
        Pago: 'Pagado',
        'Monto del pago': '9000',
        Total: '30000',
        Devuelto: '1000',
        'Reservada el': '2026-07-01 12:30',
      },
    ]);
  });

  it('solo un dueño la descarga', async () => {
    for (const user of [users.staff, users.reception]) {
      await expect(exports.bookings(user)).rejects.toThrow(ForbiddenException);
    }
  });

  it('el dueño de otro negocio solo ve lo suyo', async () => {
    const { rows } = table((await exports.bookings(users.other)).csv);
    expect(rows.map((r) => [r.Servicios, r.Cliente])).toEqual([
      ['Ajeno', 'Ajena'],
    ]);
  });
});

describe('BusinessExportService.orders', () => {
  it('trae los pedidos del más antiguo al más nuevo, en la hora del negocio, con el precio de cuando se pidieron', async () => {
    const { filename, csv } = await exports.orders(users.owner);
    expect(filename).toBe(`pedidos-${slug}-${today}.csv`);
    const { header, rows } = table(csv);
    expect(header).toEqual([
      'Pedido el',
      'Productos',
      'Total',
      'Estado',
      'Cliente',
      'Correo',
      'Teléfono',
      'Notas',
      'Listo el',
      'Cerrado el',
      'Motivo de cancelación',
    ]);
    expect(rows).toEqual([
      {
        'Pedido el': '2026-06-05 08:00',
        Productos: '1 × Shampoo',
        Total: '4500',
        Estado: 'Recibido',
        Cliente: ERASED_NAME,
        Correo: '',
        Teléfono: '',
        Notas: '',
        'Listo el': '',
        'Cerrado el': '',
        'Motivo de cancelación': '',
      },
      {
        'Pedido el': '2026-07-02 12:30',
        Productos: '3 × Shampoo',
        Total: '15000',
        Estado: 'Cancelado',
        Cliente: 'Ana, la de "siempre"',
        Correo: mail('ana'),
        Teléfono: "'+56912345678",
        Notas: 'Lo retira\nsu hermano',
        'Listo el': '2026-07-02 14:00',
        'Cerrado el': '2026-07-03 09:05',
        'Motivo de cancelación': 'Sin stock',
      },
    ]);
  });

  it('solo un dueño la descarga', async () => {
    for (const user of [users.staff, users.reception]) {
      await expect(exports.orders(user)).rejects.toThrow(ForbiddenException);
    }
  });

  it('el dueño de otro negocio solo ve lo suyo', async () => {
    const { rows } = table((await exports.orders(users.other)).csv);
    expect(rows.map((r) => [r.Productos, r.Cliente])).toEqual([
      ['1 × Ajeno', 'Ajena'],
    ]);
  });
});
