import { expect, request, test as setup, type Page } from "@playwright/test";
import {
  AUTH_FILE,
  DEMO,
  RECEPTION,
  RECEPTION_AUTH_FILE,
  STAFF,
  STAFF_AUTH_FILE,
} from "./helpers";

// Inicia sesión una vez con cada usuario demo (desde la pantalla de login) y
// guarda la sesión para las pruebas que la necesitan: el login admite 5 por
// minuto y varias pruebas usan estas sesiones
async function loginAndSave(page: Page, email: string, file: string) {
  await page.goto("/login");
  await page.locator('input[type="email"]').fill(email);
  await page.locator('input[type="password"]').fill(DEMO.password);
  await page.locator('input[type="password"]').press("Enter");
  await page.waitForURL("**/dashboard/**");
  await expect(page.getByRole("heading", { name: "Agenda" })).toBeVisible();
  await page.context().storageState({ path: file });
}

setup("el dueño demo inicia sesión", async ({ page }) => {
  await loginAndSave(page, DEMO.email, AUTH_FILE);
});

setup("el profesional demo inicia sesión", async ({ page }) => {
  await loginAndSave(page, STAFF.email, STAFF_AUTH_FILE);
});

// Recepción entra por la API con su propia IP (X-Forwarded-For): así no suma
// al límite de 5 por minuto de los logins de esta pantalla. La cookie es de
// localhost y sirve también para el frontend
setup("recepción demo inicia sesión", async () => {
  const api = await request.newContext({
    baseURL: process.env.E2E_API_URL ?? "http://localhost:3000",
    extraHTTPHeaders: { "X-Forwarded-For": "203.0.113.61" },
  });
  const login = await api.post("/auth/login", {
    data: { email: RECEPTION.email, password: DEMO.password },
  });
  expect(login.ok(), "¿Corriste el seed? (npx prisma db seed)").toBeTruthy();
  await api.storageState({ path: RECEPTION_AUTH_FILE });
  await api.dispose();
});
