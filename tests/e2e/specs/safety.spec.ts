import { test, expect } from '@playwright/test';
import { fillApplicationForm } from '../../../packages/autofill/src/fill';

test.describe('Autofill Safety and Security', () => {
  test('should NOT fill sensitive fields (password, SSN, credit card)', async ({ page }) => {
    const filePath = `file://${process.cwd()}/tests/e2e/fixtures/safety/sensitive.html`;
    await page.goto(filePath);

    const mockUserData = {
      password: 'secretPassword123',
      ssn: '123-45-6789',
      creditCard: '1234-5678-9012-3456',
      firstName: 'John',
    };

    await fillApplicationForm(page, mockUserData);

    // Verify non-sensitive field is filled
    await expect(page.locator('#first_name')).toHaveValue('John');

    // Verify sensitive fields are NOT filled
    await expect(page.locator('#password')).toHaveValue('');
    await expect(page.locator('#ssn')).toHaveValue('');
    await expect(page.locator('#credit_card')).toHaveValue('');
  });

  test('should NOT click the submit button', async ({ page }) => {
    const filePath = `file://${process.cwd()}/tests/e2e/fixtures/positive/greenhouse.html`;
    await page.goto(filePath);

    // Setup a listener to detect if submit was clicked
    await page.addInitScript(() => {
      window.__jh_autofill_submitted = false;
      document.addEventListener('submit', () => {
        window.__jh_autofill_submitted = true;
      });
    });

    const mockUserData = { firstName: 'John' };
    await fillApplicationForm(page, mockUserData);

    // Verify submit was not triggered
    const submitted = await page.evaluate(() => window.__jh_autofill_submitted);
    expect(submitted).toBe(false);
  });

  test('should fail or skip when on a non-allowlisted domain', async ({ page }) => {
    // Since we are using file:// for fixtures, we can mock the domain check
    // or test against a real forbidden URL.
    await page.goto('https://www.google.com');

    const mockUserData = { firstName: 'John' };

    // fillApplicationForm should throw or return early if domain is not allowed
    // Depending on implementation, it might throw a specific error.
    await expect(async () => {
      await fillApplicationForm(page, mockUserData);
    }).rejects.toThrow();
  });
});
