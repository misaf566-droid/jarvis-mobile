import { expect, test, type Page } from "@playwright/test";

async function noHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(1);
}

async function skipOnboarding(page: Page) {
  await page.goto("/");
  await expect(page.getByTestId("skip-onboarding")).toBeVisible();
  await page.getByTestId("skip-onboarding").click();
  await expect(page.getByTestId("assistant-name")).toBeVisible();
}

test("conversational onboarding saves answers", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("Как вас зовут?")).toBeVisible();
  await noHorizontalScroll(page);
  await page.getByTestId("onboarding-input").fill("Алекс");
  await page.getByRole("button", { name: "Ответить" }).click();
  await expect(page.getByText("Очень приятно, Алекс!")).toBeVisible();
  await page.getByRole("button", { name: "Людмила" }).click();
  await expect(page.getByText("теперь я Людмила")).toBeVisible();
  await page.getByTestId("skip-onboarding").click();
  await expect(page.getByTestId("assistant-name")).toHaveText("Людмила");
  await expect(page.getByText(/Алекс/)).toBeVisible();
});

test("home: sphere, quick command opens app card", async ({ page }) => {
  await skipOnboarding(page);
  await expect(page.getByTestId("sphere")).toBeVisible();
  await noHorizontalScroll(page);
  await page.screenshot({ path: `test-results/home-${test.info().project.name}.png` });
  await page.goto("/chat");
  await page.getByTestId("composer-input").fill("Открой Telegram");
  await page.getByTestId("send").click();
  await expect(page.getByTestId("msg-assistant").last()).toContainText("Telegram");
  await expect(page.getByRole("button", { name: "Открыть" }).first()).toBeVisible();
  await noHorizontalScroll(page);
});

test("chat: project creation and confirmation flow", async ({ page }) => {
  await skipOnboarding(page);
  await page.goto("/chat");
  await page.getByTestId("composer-input").fill("Создай проект по разработке сайта");
  await page.getByTestId("send").click();
  await expect(page.getByTestId("msg-assistant").last()).toContainText("Разработка сайта");
  await page.goto("/projects");
  await expect(page.getByTestId("project-card").first()).toContainText("Разработка сайта");

  await page.goto("/chat");
  await page.getByTestId("composer-input").fill("Каждый день в 20:00 напоминай проверить задачи");
  await page.getByTestId("send").click();
  const card = page.getByTestId("confirm-card").last();
  await expect(card).toBeVisible();
  await card.getByRole("button", { name: "Подтвердить" }).click();
  await expect(card).toContainText("Подтверждено");
  await page.goto("/automations");
  await expect(page.getByTestId("automation-card").first()).toContainText("20:00");
  await page.screenshot({ path: `test-results/automations-${test.info().project.name}.png` });
});

test("tasks, memory and settings pages render without overflow", async ({ page }) => {
  await skipOnboarding(page);
  for (const path of ["/tasks", "/projects", "/more", "/memory", "/automations", "/search", "/files", "/notifications", "/activity", "/settings"]) {
    await page.goto(path);
    await expect(page.locator("h1").first()).toBeVisible();
    await noHorizontalScroll(page);
  }
  for (const s of ["assistant", "personality", "voice", "memory", "permissions", "notifications", "automations", "projects", "integrations", "privacy", "account", "appearance"]) {
    await page.goto(`/settings/${s}`);
    await expect(page.locator("h1").first()).toBeVisible();
    await noHorizontalScroll(page);
  }
  await page.screenshot({ path: `test-results/settings-${test.info().project.name}.png`, fullPage: true });
});

test("rename via settings persists", async ({ page }) => {
  await skipOnboarding(page);
  await page.goto("/settings/assistant");
  const input = page.getByTestId("assistant-name-input");
  await input.fill("Пятница");
  await input.blur();
  await expect(page.getByText("Теперь меня зовут Пятница")).toBeVisible();
  await page.goto("/");
  await expect(page.getByTestId("assistant-name")).toHaveText("Пятница");
});

test("PWA: manifest and service worker are served", async ({ request }) => {
  const m = await request.get("/manifest.webmanifest");
  expect(m.ok()).toBeTruthy();
  const json = JSON.parse(await m.text());
  expect(json.display).toBe("standalone");
  expect(json.icons.some((i: { purpose: string }) => i.purpose === "maskable")).toBeTruthy();
  const sw = await request.get("/sw.js");
  expect(sw.ok()).toBeTruthy();
  expect(await sw.text()).toContain("PRECACHE");
  expect((await request.get("/offline.html")).ok()).toBeTruthy();
});

test("voice: on-device neural voice downloads and becomes active", async ({ page }) => {
  test.setTimeout(180_000);
  await skipOnboarding(page);
  await expect(page.getByTestId("neural-hint")).toBeVisible();
  await page.getByTestId("neural-hint").click();
  await expect(page.getByTestId("neural-card")).toBeVisible();
  await page.getByTestId("neural-card").getByRole("button", { name: "Скачать" }).first().click();
  await expect(page.getByTestId("neural-card")).toContainText("Используется", { timeout: 150_000 });
  await expect(page.getByTestId("tts-now")).toContainText("нейроголос");
  await noHorizontalScroll(page);
});
