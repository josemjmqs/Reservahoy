import { expect, test, type Page, type Route } from "@playwright/test";
import {
  DEMO,
  RECEPTION,
  STAFF,
  loginAsDemo,
  openSlots,
  workdayFrom,
} from "./helpers";

// La foto de un profesional (kindFeatures.memberPhotos, en todos los rubros):
// se sube, se ve y se quita en Equipo, y en la página pública quienes atienden
// pasan a ser tarjetas con su foto. En CI no hay R2 (la subida real responde
// 503), así que se simula la respuesta de la API de fotos, como en
// court-photo.spec.ts; la subida, el rubro y los permisos los cubren las
// pruebas de integración. El negocio demo (peluquería): nada queda guardado

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);
const photoUrl = (n: number) =>
  `data:image/png;base64,${PNG.toString("base64")}#${n}`;
const file = { name: "diego.png", mimeType: "image/png", buffer: PNG };

// Simula R2: guarda la foto de cada uno y la agrega a GET /members
async function fakePhotos(page: Page) {
  const photos = new Map<string, string>();
  const uploads: string[] = [];
  let n = 0;
  await page.route("**/api/members/*/image", async (route: Route) => {
    const req = route.request();
    const id = req.url().split("/").at(-2)!;
    uploads.push(req.method());
    if (req.method() === "POST") photos.set(id, photoUrl(++n));
    else photos.delete(id);
    await route.fulfill({ json: { id, imageUrl: photos.get(id) ?? null } });
  });
  await page.route("**/api/members", async (route: Route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const res = await route.fetch();
    const list = (await res.json()) as { id: string; imageUrl: string | null }[];
    await route.fulfill({
      response: res,
      json: list.map((m) =>
        photos.has(m.id) ? { ...m, imageUrl: photos.get(m.id)! } : m,
      ),
    });
  });
  return uploads;
}

test("el dueño sube, ve y quita la foto de un profesional; recepción no tiene", async ({
  page,
}) => {
  await loginAsDemo(page);
  const uploads = await fakePhotos(page);
  await page.goto("/dashboard/team");

  const staff = page.getByRole("listitem").filter({ hasText: STAFF.name });
  await staff.getByRole("button", { name: "Editar" }).click();
  const form = page.locator("form").filter({ hasText: "Foto" });
  await expect(
    form.getByText("Aparece al elegir quién atiende en tu página"),
  ).toBeVisible();
  await expect(form.getByText("Sin foto")).toBeVisible();
  await form.locator('input[type="file"]').setInputFiles(file);
  await expect(
    form.getByRole("img", { name: "Foto del profesional" }),
  ).toBeVisible();
  expect(uploads).toEqual(["POST"]);

  // Se guardó al elegirla: al cerrar el formulario, la miniatura en la lista
  await form.getByRole("button", { name: "Cancelar" }).click();
  await expect(staff.locator("img")).toBeVisible();

  await staff.getByRole("button", { name: "Editar" }).click();
  await form.getByRole("button", { name: "Quitar" }).click();
  await expect(form.getByText("Sin foto")).toBeVisible();
  expect(uploads).toEqual(["POST", "DELETE"]);
  await form.getByRole("button", { name: "Cancelar" }).click();
  await expect(staff.locator("img")).toHaveCount(0);

  // Recepción no atiende: sin foto (sería la de una persona que no se reserva)
  const reception = page
    .getByRole("listitem")
    .filter({ hasText: RECEPTION.name });
  await reception.getByRole("button", { name: "Editar" }).click();
  await expect(page.getByRole("button", { name: "Subir foto" })).toHaveCount(0);
});

test("en la página pública, con foto, el profesional se elige en una tarjeta con su foto", async ({
  page,
}) => {
  // La foto de cada uno, simulada en GET /public/:slug (como la manda el
  // backend)
  await page.route(`**/api/public/${DEMO.slug}`, async (route: Route) => {
    const res = await route.fetch();
    const body = await res.json();
    await route.fulfill({
      response: res,
      json: {
        ...body,
        members: body.members.map((m: { displayName: string }) => ({
          ...m,
          imageUrl: m.displayName.startsWith(STAFF.name) ? photoUrl(1) : null,
        })),
      },
    });
  });
  // Lo hacen Camila y Diego: solo Diego tiene foto
  await openSlots(page, {
    category: "Barba",
    service: "Perfilado de barba",
    date: workdayFrom(14),
  });

  const any = page.getByRole("button", { name: "Sin preferencia" });
  await expect(any).toHaveAttribute("aria-pressed", "true");
  // "Sin preferencia" muestra su foto en el mosaico; Camila, sin foto
  await expect(any.locator("img")).toHaveCount(1);
  const staff = page.getByRole("button", { name: new RegExp(`^${STAFF.name}`) });
  await expect(staff.locator("img")).toHaveCount(1);
  await expect(
    page.getByRole("button", { name: /^Camila/ }).locator("img"),
  ).toHaveCount(0);
  await staff.click();
  await expect(staff).toHaveAttribute("aria-pressed", "true");
});
