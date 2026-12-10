import { test, expect, open } from "./fixtures";

/** Owner request (2026-12-10): sign in with a passcode. The e2e lane has no Supabase, so this checks the
 *  forms and the signed-out state only; the sign-in itself is checked by hand against production. */
test.describe("sign-in", { tag: "@signin" }, () => {
  test("the sign-in page asks for email and passcode, with the email code as a fallback", async ({ page }) => {
    await open(page, "/login", "swingT");
    await expect(page.getByLabel("Email")).toHaveAttribute("autocomplete", "username");
    const pass = page.getByLabel("Passcode", { exact: true });
    await expect(pass).toHaveAttribute("type", "password");
    await expect(pass).toHaveAttribute("autocomplete", "current-password");
    await page.getByRole("button", { name: "Email me a one-time code instead" }).click();
    await expect(page.getByRole("button", { name: "Send code" })).toBeVisible();
    await page.getByRole("button", { name: "Use my passcode instead" }).click();
    await expect(page.getByLabel("Passcode", { exact: true })).toBeVisible();
  });

  test("System offers sign-in when you're signed out", async ({ page }) => {
    await open(page, "/system", "System");
    const panel = page.locator("section", { has: page.getByRole("heading", { name: "Sign-in" }) });
    await expect(panel.getByText("You're not signed in.")).toBeVisible();
    await expect(panel.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/login");
    await expect(panel.getByLabel("New passcode")).toHaveCount(0);
  });
});
