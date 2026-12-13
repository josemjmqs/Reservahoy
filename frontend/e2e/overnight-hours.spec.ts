import {
  expect,
  test,
  type APIRequestContext,
  type Page,
} from "@playwright/test";
import { DEMO, loginAsDemo, openSlots, pickTime, zonedTime } from "./helpers";

// Horario pasada la medianoche (docs/plan-medianoche.md): el dueño cierra un
// día a la 01:00 del día siguiente y la página pública ofrece la noche en ese
// día. El cierre del día siguiente llega hasta las 06:00 y no puede pasar la
// apertura del otro día. En la Agenda, de madrugada "Hoy" sigue siendo el día
// en que se abrió. Deja el horario demo como estaba

const TZ = "America/Santiago";
const LABELS = [
  "Domingo",
  "Lunes",
  "Martes",
  "Miércoles",
  "Jueves",
  "Viernes",
  "Sábado",
];

// Día de lunes a viernes desde dentro de `fromDays` días, lejos de las
// reservas del seed y de las otras pruebas; también el día siguiente, que en
// el seed abre a las 10:00
function weekdayFrom(fromDays: number) {
  const d = new Date(Date.now() + fromDays * 86_400_000);
  const dow = () =>
    ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(
      d.toLocaleDateString("en-US", { timeZone: TZ, weekday: "short" }),
    );
  while (dow() === 0 || dow() === 6) d.setDate(d.getDate() + 1);
  return {
    date: d.toLocaleDateString("en-CA", { timeZone: TZ }),
    label: LABELS[dow()],
    next: LABELS[dow() + 1],
  };
}

async function getHours(request: APIRequestContext) {
  const res = await request.get("/api/working-hours");
  expect(res.ok()).toBeTruthy();
  return (
    (await res.json()) as {
      weekday: number;
      opensAt: string;
      closesAt: string;
      breakStartsAt: string | null;
      breakEndsAt: string | null;
    }[]
  ).map(({ weekday, opensAt, closesAt, breakStartsAt, breakEndsAt }) => ({
    weekday,
    opensAt,
    closesAt,
    breakStartsAt,
    breakEndsAt,
  }));
}

// Va en el motivo de los bloqueos de este archivo, para borrarlos al final
const run = Date.now().toString(36);

async function removeBlocks(request: APIRequestContext) {
  const res = await request.get("/api/time-blocks");
  if (!res.ok()) return;
  const { blocks } = (await res.json()) as {
    blocks: { id: string; reason: string | null }[];
  };
  for (const b of blocks.filter((b) => b.reason?.endsWith(run)))
    await request.delete(`/api/time-blocks/${b.id}`);
}

async function openHours(page: Page) {
  const loaded = page.waitForResponse(
    (r) =>
      r.url().includes("/api/working-hours") && r.request().method() === "GET",
  );
  await page.goto("/dashboard/hours");
  await loaded;
}

test("el dueño cierra a la 01:00 y la página pública ofrece la noche", async ({
  page,
}) => {
  const { date, label, next } = weekdayFrom(23);
  await loginAsDemo(page);
  const original = await getHours(page.request);

  try {
    await openHours(page);
    const day = page.getByRole("listitem").filter({ hasText: label });
    const nextDay = page.getByRole("listitem").filter({ hasText: next });
    const save = page.getByRole("button", { name: "Guardar horario" });

    // El cierre ofrece "Del día siguiente", de 00 a 06 (la apertura no)
    const close = day.getByLabel(`${label}: cierre`);
    await close.click();
    const panel = page.getByRole("dialog", { name: `${label}: cierre` });
    const nextHours = panel.getByRole("group", { name: "Del día siguiente" });
    await expect(nextHours.getByRole("button")).toHaveText([
      "00",
      "01",
      "02",
      "03",
      "04",
      "05",
      "06",
    ]);
    // Elegida ahí, el panel ya dice que es del día siguiente
    await nextHours.getByRole("button", { name: "01", exact: true }).click();
    await expect(
      panel.getByText("del día siguiente", { exact: true }),
    ).toBeVisible();
    await panel.getByRole("button", { name: "Cancelar" }).click();
    await day.getByLabel(`${label}: apertura`).click();
    await expect(
      page.getByRole("group", { name: "Del día siguiente" }),
    ).toHaveCount(0);
    await page.keyboard.press("Escape");

    // Del día siguiente, como mucho hasta las 06:00: una hora antes de la
    // apertura en las 24 horas también se lee del día siguiente
    await pickTime(page, close, "07:00");
    await expect(close).toHaveText("07:00 del día siguiente");
    await save.click();
    await expect(
      page.getByText(
        `${label}: el cierre debe ser después de la apertura o, si es del día siguiente, hasta las 06:00.`,
      ),
    ).toBeVisible();

    // Y no después de que abre el día siguiente
    await pickTime(page, close, "01:00", { nextDay: true });
    await pickTime(page, nextDay.getByLabel(`${next}: apertura`), "00:30");
    await save.click();
    await expect(
      page.getByText(
        `El ${label.toLowerCase()} cierra a las 01:00 del día siguiente, después de que abre el ${next.toLowerCase()}.`,
      ),
    ).toBeVisible();

    await pickTime(page, nextDay.getByLabel(`${next}: apertura`), "10:00");
    await save.click();
    await expect(page.getByText("Horario guardado.")).toBeVisible();

    // Al volver, el cierre sigue en la 01:00 del día siguiente
    await openHours(page);
    await expect(
      page
        .getByRole("listitem")
        .filter({ hasText: label })
        .getByLabel(`${label}: cierre`),
    ).toHaveText("01:00 del día siguiente");

    // Color completo dura 90 minutos: la última hora del día parte a las
    // 23:30 y termina a la 01:00 (antes, la última era a las 17:30)
    const slots = await openSlots(page, {
      category: "Pelo",
      service: "Color completo",
      date,
    });
    expect(slots).toContain("23:30");

    // Las horas después de la medianoche van tras "Madrugada del …" (son de
    // ese día, pero su fecha real es la del siguiente), y al elegir una el
    // resumen dice la fecha real
    const night = await openSlots(page, {
      category: "Pelo",
      service: "Lavado y peinado",
      date,
    });
    expect(night.slice(-3)).toEqual(["23:30", "00:00", "00:30"]);
    const dawn = page.getByText(`Madrugada del ${next.toLowerCase()}`, {
      exact: true,
    });
    await expect(dawn).toBeVisible();
    await expect(dawn.locator("+ button")).toHaveText("00:00");
    await expect(page.getByText("Madrugada del", { exact: false })).toHaveCount(
      1,
    );
    await page.getByRole("button", { name: "00:30", exact: true }).click();
    const nextDate = new Date(
      zonedTime(date, "12:00").getTime() + 86_400_000,
    ).toLocaleDateString("en-CA", { timeZone: TZ });
    const nextLong = new Date(zonedTime(nextDate, "12:00")).toLocaleDateString(
      "es-CL",
      { weekday: "long", day: "numeric", month: "long", timeZone: TZ },
    );
    await expect(
      page.getByText(new RegExp(`^${nextLong}, a las 00:30`, "i")),
    ).toBeVisible();

    // Bloquear a Camila "todo el día" cubre su jornada, con la madrugada
    // del día siguiente (Lavado y peinado es solo suyo: no queda ninguna
    // hora), y Bloqueos lo muestra como un solo día
    await page.goto("/dashboard/blocks");
    await page.getByLabel("Aplica a").selectOption({ label: "Camila" });
    await page
      .getByPlaceholder("Vacaciones, feriado, trámite...")
      .fill(`E2E jornada ${run}`);
    const [from, to] = await page.locator('input[type="date"]').all();
    await from.fill(date);
    await to.fill(date);
    await page.getByRole("button", { name: "Bloquear" }).click();
    const blockRow = page
      .getByRole("listitem")
      .filter({ hasText: `Camila · E2E jornada ${run}` });
    await expect(blockRow).toContainText(
      `${label.toLowerCase()}, ${Number(date.slice(8))} de`,
    );
    await expect(blockRow).toContainText("Todo el día");
    await expect(blockRow).not.toContainText(" al ");
    expect(
      await openSlots(page, {
        category: "Pelo",
        service: "Lavado y peinado",
        date,
      }),
    ).toEqual([]);
    await removeBlocks(page.request);

    // A las 00:30 del día siguiente, la página pública parte en el día de la
    // jornada (el `today` del negocio, no el día del navegador). El backend
    // calcula `today` con la hora real: aquí se simula su respuesta
    // (overnight.int-spec.ts prueba el cálculo)
    await page.clock.setFixedTime(zonedTime(nextDate, "00:30"));
    await page.route(`**/api/public/${DEMO.slug}`, async (route) => {
      const res = await route.fetch();
      await route.fulfill({
        response: res,
        json: { ...(await res.json()), today: date },
      });
    });
    await page.goto(`/${DEMO.slug}`);
    await page.getByRole("button", { name: /^Pelo/ }).click();
    const add = page.getByRole("button", {
      name: "Seleccionar Lavado y peinado",
      exact: true,
    });
    if (!(await add.isVisible()))
      await page.getByRole("button", { name: /^Lavado y peinado/ }).click();
    await add.click();
    const otherDate = page.locator('input[type="date"]');
    await expect(otherDate).toHaveValue(date);
    await expect(otherDate).toHaveAttribute("min", date);
    await expect(
      page.locator('button[aria-pressed="true"]').filter({ hasText: "Hoy" }),
    ).toHaveCount(1);
    await page.unroute(`**/api/public/${DEMO.slug}`);

    // A las 00:30 del día siguiente, la Agenda abre en el día de la jornada
    // y "Hoy" la deja ahí; la grilla marca la hora actual (después de las
    // 00:00)
    const dayField = page.getByLabel("Día", { exact: true });
    await page.clock.setFixedTime(zonedTime(nextDate, "00:30"));
    await page.goto("/dashboard/agenda");
    await expect(dayField).toHaveValue(date);
    await page.getByRole("button", { name: "Día siguiente" }).click();
    await expect(dayField).toHaveValue(nextDate);
    await page.getByRole("button", { name: "Hoy", exact: true }).click();
    await expect(dayField).toHaveValue(date);
    await page.getByRole("button", { name: "Grilla", exact: true }).click();
    const grid = page.getByRole("region", { name: /^Grilla del día/ });
    await expect(grid.locator("[data-now-label]")).toHaveText("00:30");
    await page.getByRole("button", { name: "Lista", exact: true }).click();

    // Desde el cierre, ya es el día siguiente
    await page.clock.setFixedTime(zonedTime(nextDate, "01:00"));
    await page.goto("/dashboard/agenda");
    await expect(dayField).toHaveValue(nextDate);
  } finally {
    await removeBlocks(page.request);
    const res = await page.request.put("/api/working-hours", {
      data: { days: original },
    });
    expect(res.ok()).toBeTruthy();
  }
});
