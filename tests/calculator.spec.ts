import { expect, test } from "@playwright/test";

const canonical = "https://gtm-outbound-calculator.deepline.com/";
const tracked = "/?utm_source=deepline&utm_medium=website&utm_content=nav-resources";

test.describe("metadata before hydration", () => {
  test.use({ javaScriptEnabled: false });

  test("missing routes return 404 without the calculator's canonical or social URL", async ({ page }) => {
    const response = await page.goto("/missing-calculator-page?utm_source=deepline");
    expect(response?.status()).toBe(404);
    await expect(page.locator('link[rel="canonical"], meta[property="og:url"]')).toHaveCount(0);
  });

  for (const path of ["/", tracked]) {
    test(`one canonical and matching social metadata for ${path}`, async ({ page }) => {
      const response = await page.goto(path);
      expect(response?.status()).toBe(200);
      const blocked = /\b(?:noindex|none)\b/i;
      expect((await response?.headerValue("x-robots-tag")) ?? "").not.toMatch(blocked);
      const robots = page.locator('meta[name="robots" i], meta[name="googlebot" i]');
      const directives = await robots.evaluateAll(tags => tags.map(tag => tag.getAttribute("content")).join(","));
      expect(directives).not.toMatch(blocked);
      await expect(page).toHaveURL(path);
      await expect(page.locator('head link[rel="canonical"]')).toHaveAttribute("href", canonical);
      await expect(page.locator('head meta[property="og:url"]')).toHaveAttribute("content", canonical);

      const heading = page.getByRole("heading", { level: 1 });
      await expect(heading).toHaveText("GTM Outbound Cost Calculator");
      await expect(page).toHaveTitle(`${await heading.innerText()} | Deepline`);
      await expect(page.locator('head meta[property="og:title"]')).toHaveAttribute("content", await page.title());
      const description = page.locator('head meta[name="description"]');
      await expect(description).toHaveAttribute("content", /\S/);
      const social = page.locator('head meta[property="og:description"]');
      expect(await social.getAttribute("content")).toBe(await description.getAttribute("content"));
    });
  }
});

test("a tracked mobile visit can include or exclude staffing exactly once", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto(tracked);
  const total = page.getByLabel("Total Campaign Cost");
  await expect(total).toHaveText(/^\$[\d,]+\.\d{2}$/);
  const initial = await total.innerText();
  const tools = Number(initial.replace(/[$,]/g, ""));
  const setup = page.getByLabel("Setup Costs");
  const initialSetup = await setup.innerText();
  const perMeeting = page.getByLabel("Cost Per Meeting");
  const initialPerMeeting = await perMeeting.innerText();
  await expect(page.locator('output:not([aria-live="off"])')).toHaveAccessibleName("Total Campaign Cost");
  await expect(setup).toHaveAttribute("aria-live", "off");
  await expect(perMeeting).toHaveAttribute("aria-live", "off");
  const include = page.getByLabel("Include headcount in total cost");
  await include.check();
  await page.getByLabel("Cost per SDR per Month").fill("8500");
  await page.getByLabel("Number of SDRs").fill("2");
  const staffed = (tools + 17_000).toLocaleString("en-US", { style: "currency", currency: "USD" });
  await expect(total).toHaveText(staffed);
  await expect(setup).toHaveText(initialSetup);
  await expect(page.getByText(`Tools only: ${initialPerMeeting}`)).toBeVisible();
  await expect(perMeeting).not.toHaveText(initialPerMeeting);
  await expect(page.getByText("SDR Headcount - In-house Team")).toHaveCount(1);
  await expect(page.locator('a[href=""]')).toHaveCount(0);
  await expect(page.getByRole("link", { name: "View pricing" }).first()).toHaveAttribute("href", /^https:\/\//);
  await include.uncheck();
  await expect(total).toHaveText(initial);
  await expect(perMeeting).toHaveText(initialPerMeeting);
  await expect(page.getByText("SDR Headcount - In-house Team")).toHaveCount(0);
  await expect(page.getByText("SDR Headcount Cost")).toHaveCount(0);
  await include.check();
  await expect(total).toHaveText(staffed);
  await page.getByLabel("Number of SDRs").fill("0");
  await expect(total).toHaveText(initial);
  await expect(page).toHaveURL(tracked);
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", canonical);
  expect(errors).toEqual([]);
});
