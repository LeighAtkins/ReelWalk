import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";

const fixtures = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "fixtures");
const fixture = (name: string) => path.join(fixtures, name);

/** Opens a reel-wide setting: they live in the Reel sheet, reached from the toolbar with nothing selected (ADR 0064). */
async function reelSetting(page: Page, name: string) {
  await page.getByRole("button", { name: "Reel", exact: true }).click();
  await page.getByRole("dialog", { name: "This reel" }).getByRole("button", { name, exact: true }).click();
}

/** Starts a reel from an empty timeline: "Edit it yourself" and pick files. Returns the reel URL. */
async function newReel(page: Page, files: string[]): Promise<string> {
  await page.goto("/");
  await page.getByTestId("new-reel-input").setInputFiles(files.map(fixture));
  await expect(page).toHaveURL(/\/reels\/[^/]+$/, { timeout: 30_000 });
  return page.url();
}

async function waitForSaved(page: Page) {
  await expect(page.getByTestId("save-state")).toHaveAttribute("data-status", "saved", { timeout: 20_000 });
}

const total = (page: Page) => page.getByLabel("Playhead position");

test("make a reel from photos and a video, edit it, and export it for Instagram", async ({ page, browser }) => {
  const url = await newReel(page, ["exterior.jpg", "walkthrough.mp4", "living-room.jpg"]);

  // Clips arrive in the order they were picked: 3 s photo, 2 s video, 3 s photo.
  await expect(page.getByTestId("clip")).toHaveCount(3, { timeout: 60_000 });
  await expect(total(page)).toContainText("/ 0:08.0");
  await waitForSaved(page);

  // Text on top of the reel.
  await page.getByRole("button", { name: "Text", exact: true }).click();
  await page.getByLabel("Text to show").fill("Just listed 新築");
  await page.getByRole("button", { name: "Headline" }).click();
  await page.getByRole("button", { name: "Add text" }).last().click();
  await expect(page.getByTestId("text-bar")).toContainText("Just listed 新築");
  await page.getByRole("button", { name: "Done" }).click();

  // Double the video's speed: 2 s becomes 1 s.
  await page.getByTestId("clip").nth(1).click();
  await page.getByRole("button", { name: "Speed" }).click();
  await page.getByRole("button", { name: "2×" }).click();
  await page.keyboard.press("Escape");
  await expect(total(page)).toContainText("/ 0:07.0");

  // Undo and redo the speed change.
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(total(page)).toContainText("/ 0:08.0");
  await page.getByRole("button", { name: "Redo" }).click();
  await expect(total(page)).toContainText("/ 0:07.0");
  await waitForSaved(page);

  // Everything was saved: a reload shows the same edit.
  await page.goto(url);
  await expect(page.getByTestId("clip")).toHaveCount(3);
  await expect(page.getByTestId("text-bar")).toContainText("Just listed");
  await expect(total(page)).toContainText("/ 0:07.0");

  // Export and wait for the render.
  await page.getByTestId("export-button").click();
  await page.getByTestId("confirm-export").click();
  await expect(page).toHaveURL(/\/export$/);
  await expect(page.getByTestId("export")).toHaveAttribute("data-status", "SUCCEEDED", { timeout: 4 * 60_000 });

  const video = page.getByTestId("export-video");
  const response = await page.request.get((await video.getAttribute("src"))!);
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toContain("video/mp4");
  expect((await response.body()).byteLength).toBeGreaterThan(50_000);
  await expect(page.getByRole("button", { name: "Share to Instagram" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Download" })).toBeVisible();

  // A share link opens for anyone, signed in or not, with the video and the caption.
  await page.getByTestId("share-link").click();
  const shareUrl = await page.getByTestId("share-link-url").getAttribute("href");
  expect(shareUrl).toMatch(/\/r\/[A-Za-z0-9_-]{8,}$/);
  const guest = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const guestPage = await guest.newPage();
  await guestPage.goto(shareUrl!);
  await expect(guestPage.getByTestId("shared-video")).toBeVisible();
  await expect(guestPage.getByRole("link", { name: "Save video" })).toBeVisible();
  await guest.close();

  // The export is listed, and the reel shows on the home screen.
  await page.getByRole("link", { name: "Edit", exact: true }).click();
  await page.getByRole("button", { name: "Close editor" }).click();
  await expect(page.locator(`a[href="${new URL(url).pathname}"]`)).toContainText("Done");
});

test("Instagram's limits are checked before export", async ({ page }) => {
  await newReel(page, ["exterior.jpg"]);
  await expect(page.getByTestId("clip")).toHaveCount(1, { timeout: 60_000 });

  // A 2 second reel is too short for Instagram.
  await page.getByTestId("clip").first().click();
  await page.getByRole("button", { name: "Length" }).click();
  await page.getByLabel("On screen for").fill("2000");
  await page.keyboard.press("Escape");
  await expect(total(page)).toContainText("/ 0:02.0");
  await waitForSaved(page);

  await page.getByTestId("export-button").click();
  await expect(page.getByRole("heading", { name: "Not ready to export" })).toBeVisible();
  await expect(page.getByText("Reels must be at least 3s")).toBeVisible();
  await expect(page.getByTestId("confirm-export")).toBeDisabled();
  await page.keyboard.press("Escape");

  // Captions over 30 hashtags are flagged as you type. The caption is a reel-wide setting, in the Reel sheet (ADR 0064).
  await page.getByRole("button", { name: "Done" }).click();
  await page.getByRole("button", { name: "Reel", exact: true }).click();
  await page.getByRole("dialog", { name: "This reel" }).getByRole("button", { name: "Caption" }).click();
  await page.getByRole("textbox", { name: "Post caption" }).fill(Array.from({ length: 31 }, (_, i) => `#home${i}`).join(" "));
  await expect(page.getByText("31/30 hashtags")).toHaveAttribute("data-over", "true");
});

test("a second tab cannot silently overwrite the first", async ({ page, context }) => {
  const url = await newReel(page, ["exterior.jpg", "living-room.jpg"]);
  await expect(page.getByTestId("clip")).toHaveCount(2, { timeout: 60_000 });
  await waitForSaved(page);

  const other = await context.newPage();
  await other.goto(url);
  await expect(other.getByTestId("clip")).toHaveCount(2);

  // First tab saves an edit...
  await page.getByTestId("clip").first().click();
  await page.getByRole("button", { name: "Delete" }).click();
  await expect(page.getByTestId("clip")).toHaveCount(1);
  await waitForSaved(page);

  // ...so the second tab, still on the old version, is refused instead of overwriting it.
  await other.getByTestId("clip").first().click();
  await other.getByRole("button", { name: "Duplicate" }).click();
  await expect(other.getByTestId("conflict-banner")).toContainText("changed in another tab");
  await other.getByRole("button", { name: "Discard mine and load latest" }).click();
  await expect(other.getByTestId("clip")).toHaveCount(1);
});

test("a video that cannot be rendered fails after its retries and can be retried", async ({ page }) => {
  // Passes the upload checks (it is an .mp4) but cannot be decoded.
  await newReel(page, ["corrupt.mp4"]);
  await expect(page.getByTestId("clip")).toHaveCount(1, { timeout: 60_000 });
  await waitForSaved(page);

  await page.getByTestId("export-button").click();
  await page.getByTestId("confirm-export").click();
  await expect(page.getByTestId("export")).toHaveAttribute("data-status", "FAILED", { timeout: 4 * 60_000 });

  await page.getByRole("button", { name: "Retry export" }).click();
  await expect(page.getByTestId("export")).toHaveAttribute("data-status", /QUEUED|RUNNING/);
});

test("files Instagram cannot use are refused with a reason", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("new-reel-input").setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("hello") });
  await expect(page.getByRole("status").filter({ hasText: "not a supported" })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("clip")).toHaveCount(0);
});

test("delete a reel", async ({ page }) => {
  const url = await newReel(page, ["exterior.jpg"]);
  await expect(page.getByTestId("clip")).toHaveCount(1, { timeout: 60_000 });
  await waitForSaved(page);

  page.once("dialog", (dialog) => void dialog.accept());
  await page.getByRole("button", { name: "Reel", exact: true }).click();
  await page.getByRole("dialog", { name: "This reel" }).getByRole("button", { name: "Delete reel" }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.locator(`a[href="${new URL(url).pathname}"]`)).toHaveCount(0);
});

test("a 360 photo becomes a camera sweep and exports", async ({ page }) => {
  await newReel(page, ["room-360.jpg"]);
  await expect(page.getByTestId("clip")).toHaveCount(1, { timeout: 60_000 });
  // Recognised by its 2:1 shape: five seconds, labelled 360.
  await expect(page.getByTestId("clip").first()).toContainText("360");
  await expect(total(page)).toContainText("/ 0:05.0");

  await page.getByTestId("clip").first().click();
  await page.getByRole("button", { name: "360 view" }).click();
  await page.getByRole("button", { name: "Half turn" }).click();
  await expect(page.getByText("180° right")).toBeVisible();
  await page.keyboard.press("Escape");
  await waitForSaved(page);

  await page.getByTestId("export-button").click();
  await page.getByTestId("confirm-export").click();
  await expect(page.getByTestId("export")).toHaveAttribute("data-status", "SUCCEEDED", { timeout: 4 * 60_000 });
});

test("music: tempo is detected and cuts snap to the beat", async ({ page }) => {
  await newReel(page, ["exterior.jpg", "living-room.jpg"]);
  await expect(page.getByTestId("clip")).toHaveCount(2, { timeout: 60_000 });
  await expect(total(page)).toContainText("/ 0:06.0");

  // A click track at 110 bpm: one beat every 545 ms.
  await page.getByRole("button", { name: "Music", exact: true }).click();
  // With Instagram connected the sheet opens on Instagram's music; your own songs are a link away.
  if ((await page.getByTestId("music-input").count()) === 0) await page.getByTestId("music-source-songs").click();
  await page.getByTestId("music-input").setInputFiles(fixture("click-110bpm.mp3"));
  // The song in use is one row; its controls open with Adjust.
  await page.getByTestId("music-current").getByRole("button", { name: "Adjust" }).click();
  const snap = page.getByTestId("snap-to-beat");
  await expect(snap).toContainText("110 bpm", { timeout: 30_000 });
  await snap.click();

  // Two 3 s photos become 5 or 6 beats each, so the reel is no longer exactly 6 s.
  await expect(total(page)).not.toContainText("/ 0:06.0");
  await waitForSaved(page);
});

test("property details are saved with the reel and can write the caption", async ({ page }) => {
  const url = await newReel(page, ["exterior.jpg"]);
  await expect(page.getByTestId("clip")).toHaveCount(1, { timeout: 60_000 });

  await reelSetting(page, "Details");
  await page.getByLabel("Price").fill("¥48,000,000");
  await page.getByLabel("Beds").fill("3");
  await page.getByLabel("Baths").fill("2");
  await page.getByLabel("Size").fill("92 m²");
  await page.getByLabel("Address or suburb").fill("Kanda, Chiyoda");
  await page.getByRole("button", { name: "Write the post caption from these details" }).click();
  await page.keyboard.press("Escape");
  await waitForSaved(page);

  await page.goto(url);
  await reelSetting(page, "Details");
  await expect(page.getByLabel("Price")).toHaveValue("¥48,000,000");
  await expect(page.getByLabel("Size")).toHaveValue("92 m²");
  await page.keyboard.press("Escape");
  await reelSetting(page, "Caption");
  await expect(page.getByRole("textbox", { name: "Post caption" })).toHaveValue(/¥48,000,000 · Kanda, Chiyoda[\s\S]*3 bed · 2 bath · 92 m²/);
});
