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

test("voice: Safari-style speech results are not cut at a pause or duplicated", async ({ page }) => {
  // Safari re-sends earlier results with resultIndex 0 and pauses mid-phrase.
  await page.addInitScript(() => {
    type R = { 0: { transcript: string }; length: number; isFinal: boolean };
    const res = (t: string, isFinal: boolean): R => ({ 0: { transcript: t }, length: 1, isFinal });
    class FakeRec {
      lang = "";
      continuous = false;
      interimResults = false;
      maxAlternatives = 1;
      onresult: ((e: unknown) => void) | null = null;
      onerror: ((e: unknown) => void) | null = null;
      onend: (() => void) | null = null;
      onspeechstart: (() => void) | null = null;
      private ended = false;
      start() {
        const steps: R[][] = [
          [res("привет", false)],
          [res("привет", true)],
          [res("привет", true), res(" как", false)],
          [res("привет", true), res(" как дела", true)],
        ];
        // A 900 ms pause between words must not end the phrase.
        steps.forEach((r, i) => setTimeout(() => !this.ended && this.onresult?.({ resultIndex: 0, results: r }), 200 + i * 450 + (i >= 2 ? 900 : 0)));
      }
      stop() {
        if (this.ended) return;
        this.ended = true;
        setTimeout(() => this.onend?.(), 20);
      }
      abort() {
        this.stop();
      }
    }
    (window as unknown as { webkitSpeechRecognition: unknown }).webkitSpeechRecognition = FakeRec;
    delete (window as unknown as { SpeechRecognition?: unknown }).SpeechRecognition;
  });
  await skipOnboarding(page);
  const sent = page.waitForRequest((r) => r.url().endsWith("/api/chat") && r.method() === "POST", { timeout: 15_000 });
  await page.getByTestId("mic-button").click();
  const body = JSON.parse((await sent).postData() ?? "{}");
  expect(JSON.stringify(body)).toContain("привет как дела");
  expect(JSON.stringify(body)).not.toContain("привет привет");
});
