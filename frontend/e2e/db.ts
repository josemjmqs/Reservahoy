import { createHash, randomBytes, randomUUID } from "crypto";
import { existsSync, readFileSync } from "fs";
import { join } from "path";
import { parseEnv } from "util";
import { Pool } from "pg";

// Acceso directo a la base para lo que la API no permite en una prueba: crear
// una invitación con un token conocido (en la base se guarda solo su hash) y
// borrar lo que la prueba creó. Igual que el seed, solo contra bases locales.

// En CI viene en el entorno; en local se toma de backend/.env (solo esa
// variable, sin mostrar ni cargar el resto del archivo)
function databaseUrl(): string {
  const fromEnv = process.env.E2E_DATABASE_URL ?? process.env.DATABASE_URL;
  if (fromEnv) return fromEnv;
  const file = join(__dirname, "..", "..", "backend", ".env");
  if (existsSync(file)) {
    const url = parseEnv(readFileSync(file, "utf8")).DATABASE_URL;
    if (url) return url;
  }
  throw new Error(
    "Falta E2E_DATABASE_URL o DATABASE_URL (o backend/.env con DATABASE_URL)",
  );
}

let pool: Pool | undefined;

function db(): Pool {
  if (pool) return pool;
  const url = new URL(databaseUrl());
  if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(url.hostname)) {
    throw new Error(
      `e2e/db.ts cancelado: la base apunta a "${url.hostname || "(vacío)"}". Solo se permite una base local.`,
    );
  }
  url.searchParams.delete("schema"); // parámetro de Prisma, no de pg
  pool = new Pool({ connectionString: url.toString(), max: 2 });
  return pool;
}

// Crea una invitación vigente (7 días), de dueño o de recepción, y devuelve el
// token del enlace
export async function createInvitation(
  memberId: string,
  email: string,
  role: "OWNER" | "RECEPTION" = "OWNER",
): Promise<string> {
  const token = randomBytes(32).toString("hex");
  const tokenHash = createHash("sha256").update(token).digest("hex");
  await db().query(
    `INSERT INTO "MemberInvitation" (id, email, "tokenHash", "expiresAt", "memberId", role)
     VALUES ($1, $2, $3, now() + interval '7 days', $4, $5::"MemberRole")`,
    [randomUUID(), email.trim().toLowerCase(), tokenHash, memberId, role],
  );
  return token;
}

// Crea un enlace vigente de restablecer la contraseña (1 hora) o de confirmar
// el correo (24 horas) para una cuenta y devuelve su token: el del correo no
// se puede leer y en la base solo queda el hash
export async function createAccountToken(
  kind: "reset-password" | "verify-email",
  email: string,
): Promise<string> {
  const token = randomBytes(32).toString("hex");
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const [table, ttl] =
    kind === "reset-password"
      ? ['"PasswordResetToken"', "1 hour"]
      : ['"EmailVerificationToken"', "24 hours"];
  const { rowCount } = await db().query(
    `INSERT INTO ${table} (id, "tokenHash", "expiresAt", "userId")
     SELECT $1, $2, now() + $3::interval, id FROM "User" WHERE email = $4`,
    [randomUUID(), tokenHash, ttl, email.trim().toLowerCase()],
  );
  if (rowCount !== 1) throw new Error(`No existe la cuenta ${email}`);
  return token;
}

// Cuántos enlaces de confirmar el correo se le crearon a una cuenta (cada
// "Reenviar correo" crea uno nuevo; en la base solo queda el hash)
export async function verificationTokenCount(email: string): Promise<number> {
  const { rows } = await db().query<{ count: string }>(
    `SELECT count(*) FROM "EmailVerificationToken" t
       JOIN "User" u ON u.id = t."userId" WHERE u.email = $1`,
    [email.trim().toLowerCase()],
  );
  return Number(rows[0].count);
}

// Activa o desactiva un miembro directo en la base, sin pasar por la API (que
// además cierra sus sesiones): simula una sesión que quedó abierta sin acceso
export async function setMemberActive(memberId: string, active: boolean) {
  await db().query(`UPDATE "Member" SET active = $2 WHERE id = $1`, [
    memberId,
    active,
  ]);
}

// Deja una reserva cancelada con su pago hecho y sin hora (UNMATCHED), como
// cuando el pago llega después de cancelarla: con el Mercado Pago simulado no
// se puede pagar una order ya cancelada
export async function markPaymentUnmatched(bookingId: string) {
  const client = await db().connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `UPDATE "Booking" SET status = 'CANCELLED' WHERE id = $1`,
      [bookingId],
    );
    await client.query(
      `UPDATE "Payment" SET status = 'UNMATCHED', "paidAt" = now() WHERE "bookingId" = $1`,
      [bookingId],
    );
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

// Deja al cliente de una reserva sin correo, como uno anotado desde el panel
// (docs/plan-reservas-panel.md) mientras el panel todavía no los crea
export async function removeCustomerEmail(bookingId: string) {
  await db().query(
    `UPDATE "Customer" SET email = NULL
     WHERE id = (SELECT "customerId" FROM "Booking" WHERE id = $1)`,
    [bookingId],
  );
}

// Lleva una reserva al pasado (104 semanas atrás, el mismo día de la semana y
// a la misma hora), como una que quedó sin marcar: la página pública solo
// reserva hacia adelante. Devuelve su nuevo día (YYYY-MM-DD, hora de Chile)
export async function moveBookingToPast(bookingId: string): Promise<string> {
  const { rows } = await db().query<{ date: string }>(
    `UPDATE "Booking"
     SET "startsAt" = "startsAt" - interval '728 days',
         "endsAt" = "endsAt" - interval '728 days'
     WHERE id = $1
     RETURNING to_char((("startsAt" AT TIME ZONE 'UTC') AT TIME ZONE 'America/Santiago')::date, 'YYYY-MM-DD') AS date`,
    [bookingId],
  );
  return rows[0].date;
}

// Borra un profesional de prueba sin reservas (las invitaciones y sus
// servicios se van en cascada; el horario y los bloqueos no)
export async function deleteMember(memberId: string) {
  const client = await db().connect();
  try {
    await client.query("BEGIN");
    await client.query(`DELETE FROM "WorkingHours" WHERE "memberId" = $1`, [
      memberId,
    ]);
    await client.query(`DELETE FROM "TimeBlock" WHERE "memberId" = $1`, [
      memberId,
    ]);
    await client.query(`DELETE FROM "Member" WHERE id = $1`, [memberId]);
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

// Borra una cuenta de prueba (sus tokens se van en cascada). Antes hay que
// borrar o desenlazar sus membresías
export async function deleteUserByEmail(email: string) {
  await db().query(`DELETE FROM "User" WHERE email = $1`, [
    email.trim().toLowerCase(),
  ]);
}

// Borra los mensajes de "Ayuda y sugerencias" de una cuenta: la API no los
// borra y cuentan para el máximo por hora (5) de cada miembro
// Productos de prueba: la API los desactiva, pero no los borra. Antes, los
// pedidos de prueba que lo llevan
export async function deleteProduct(id: string) {
  await db().query(`DELETE FROM "Product" WHERE id = $1`, [id]);
}

// Un pedido recibido (NEW) con una unidad del producto, para el cliente dado,
// en el negocio del producto. Todavía no hay cómo pedir desde la página
// pública (docs/plan-productos.md, PR 3a-2). Devuelve su id
export async function createOrder(
  productId: string,
  customerId: string,
): Promise<string> {
  const client = await db().connect();
  try {
    await client.query("BEGIN");
    const id = `e2e${randomUUID().replaceAll("-", "")}`;
    await client.query(
      `INSERT INTO "Order" (id, "manageToken", "businessId", "customerId")
       SELECT $1, $2, "businessId", $3 FROM "Product" WHERE id = $4`,
      [id, randomUUID(), customerId, productId],
    );
    await client.query(
      `INSERT INTO "OrderItem" ("orderId", "productId", position, quantity, "unitPrice")
       SELECT $1, id, 0, 1, price FROM "Product" WHERE id = $2`,
      [id, productId],
    );
    await client.query("COMMIT");
    return id;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

// Sus productos se van en cascada
export async function deleteOrders(ids: string[]) {
  await db().query(`DELETE FROM "Order" WHERE id = ANY($1)`, [ids]);
}

export async function deleteSupportRequestsByEmail(email: string) {
  await db().query(
    `DELETE FROM "SupportRequest" WHERE "memberId" IN (
       SELECT m.id FROM "Member" m JOIN "User" u ON u.id = m."userId"
       WHERE u.email = $1)`,
    [email.trim().toLowerCase()],
  );
}

// Borra los equipos con avisos push de una cuenta: los de prueba tienen
// endpoints inventados y no deben recibir los avisos de reservas futuras
export async function deletePushSubscriptionsByEmail(email: string) {
  await db().query(
    `DELETE FROM "PushSubscription" WHERE "memberId" IN (
       SELECT m.id FROM "Member" m JOIN "User" u ON u.id = m."userId"
       WHERE u.email = $1)`,
    [email.trim().toLowerCase()],
  );
}

// Equipos con avisos push de una cuenta, para revisar lo que guardó el panel
export async function pushSubscriptionsByEmail(email: string) {
  const { rows } = await db().query<{
    endpoint: string;
    browser: string | null;
  }>(
    `SELECT p.endpoint, p.browser FROM "PushSubscription" p
       JOIN "Member" m ON m.id = p."memberId" JOIN "User" u ON u.id = m."userId"
       WHERE u.email = $1`,
    [email.trim().toLowerCase()],
  );
  return rows;
}

// Borra un negocio de prueba con todo lo suyo (reservas con sus pagos,
// pedidos, clientes, equipo, servicios, cuenta de Mercado Pago) y las cuentas de su
// equipo. La API no borra negocios
export async function deleteBusinessBySlug(slug: string) {
  const client = await db().connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query<{ id: string }>(
      `SELECT id FROM "Business" WHERE slug = $1`,
      [slug],
    );
    const businessId = rows[0]?.id;
    if (businessId) {
      const { rows: users } = await client.query<{ userId: string }>(
        `SELECT "userId" FROM "Member" WHERE "businessId" = $1 AND "userId" IS NOT NULL`,
        [businessId],
      );
      for (const table of ["Booking", "Order", "Customer", "TimeBlock"]) {
        await client.query(`DELETE FROM "${table}" WHERE "businessId" = $1`, [
          businessId,
        ]);
      }
      // El horario no se borra en cascada con el miembro
      await client.query(
        `DELETE FROM "WorkingHours" WHERE "memberId" IN (
           SELECT id FROM "Member" WHERE "businessId" = $1)`,
        [businessId],
      );
      for (const table of ["Member", "Service"]) {
        await client.query(`DELETE FROM "${table}" WHERE "businessId" = $1`, [
          businessId,
        ]);
      }
      await client.query(`DELETE FROM "Business" WHERE id = $1`, [businessId]);
      await client.query(`DELETE FROM "User" WHERE id = ANY($1)`, [
        users.map((u) => u.userId),
      ]);
    }
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export async function closeDb() {
  await pool?.end();
  pool = undefined;
}
