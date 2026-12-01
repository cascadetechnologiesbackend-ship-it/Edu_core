import { test as setup } from "@playwright/test";
import fs from "fs";
import path from "path";

const AUTH_DIR = path.resolve(process.cwd(), "playwright/.auth");

async function openCredentialsLogin(page: import("@playwright/test").Page) {
  await page.goto("/login");
  const credBtn = page.locator('button:has-text("Sign in with custom credentials")');
  if (await credBtn.isVisible({ timeout: 2000 }).catch(() => false)) {
    await credBtn.click();
  }
}

setup("authenticate users and save storageState", async ({ browser }) => {
  if (!fs.existsSync(AUTH_DIR)) {
    fs.mkdirSync(AUTH_DIR, { recursive: true });
  }

  // 1. Setup Admin storageState
  const adminContext = await browser.newContext();
  const adminPage = await adminContext.newPage();
  await openCredentialsLogin(adminPage);
  await adminPage.fill('input[id="login-email"]', "school_admin1@school.edu.in");
  await adminPage.fill('input[id="login-password"]', "schoolmitra_dev");
  await adminPage.press('input[id="login-password"]', "Enter");
  await adminPage.waitForURL(/\/dashboard|\/school/, { timeout: 15000, waitUntil: "domcontentloaded" });
  await adminContext.storageState({ path: path.join(AUTH_DIR, "admin.json") });
  await adminContext.close();

  // 2. Setup Parent storageState
  const parentContext = await browser.newContext();
  const parentPage = await parentContext.newPage();
  await openCredentialsLogin(parentPage);
  await parentPage.fill('input[id="login-email"]', "parent_1001@school.edu.in");
  await parentPage.fill('input[id="login-password"]', "schoolmitra_dev");
  await parentPage.click('button[type="submit"]');
  await parentPage.waitForURL(/\/parent\/dashboard|\/portal|\/dashboard/, { timeout: 15000, waitUntil: "domcontentloaded" });
  await parentContext.storageState({ path: path.join(AUTH_DIR, "parent.json") });
  await parentContext.close();

  // 3. Setup Teacher storageState
  const teacherContext = await browser.newContext();
  const teacherPage = await teacherContext.newPage();
  await openCredentialsLogin(teacherPage);
  await teacherPage.fill('input[id="login-email"]', "teacher1@school.edu.in");
  await teacherPage.fill('input[id="login-password"]', "schoolmitra_dev");
  await teacherPage.click('button[type="submit"]');
  await teacherPage.waitForURL(/\/dashboard|\/teacher|\/login/, { timeout: 15000, waitUntil: "domcontentloaded" });
  await teacherContext.storageState({ path: path.join(AUTH_DIR, "teacher.json") });
  await teacherContext.close();

  // 4. Setup Accountant storageState
  const accountantContext = await browser.newContext();
  const accountantPage = await accountantContext.newPage();
  await openCredentialsLogin(accountantPage);
  await accountantPage.fill('input[id="login-email"]', "accountant1@school.edu.in");
  await accountantPage.fill('input[id="login-password"]', "schoolmitra_dev");
  await accountantPage.click('button[type="submit"]');
  await accountantPage.waitForURL(/\/school\/fees-dashboard|\/dashboard/, { timeout: 15000, waitUntil: "domcontentloaded" });
  await accountantContext.storageState({ path: path.join(AUTH_DIR, "accountant.json") });
  await accountantContext.close();
});
