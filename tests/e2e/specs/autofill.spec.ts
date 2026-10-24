import { test, expect } from '@playwright/test';
import { fillApplicationForm } from '../../../packages/autofill/src/fill';

test.describe('Autofill Positive Path', () => {
  test('should successfully autofill greenhouse fixture', async ({ page }) => {
    // Load the fixture
    const filePath = `file://${process.cwd()}/tests/e2e/fixtures/positive/greenhouse.html`;
    await page.goto(filePath);

    // We mock the user data that fillApplicationForm would usually get from the DB/PII package
    // For E2E testing, we might need to wrap the autofill logic to accept data,
    // or mock the data retrieval layer.

    // Since fillApplicationForm is a core logic function, we execute it on the page.
    // Note: fillApplicationForm takes (page, userData).
    const mockUserData = {
      firstName: 'John',
      lastName: 'Doe',
      email: 'john.doe@example.com',
      phone: '+1234567890',
    };

    await fillApplicationForm(page, mockUserData);

    // Verify fields are filled
    await expect(page.locator('input[name="first_name"]')).toHaveValue('John');
    await expect(page.locator('input[name="last_name"]')).toHaveValue('Doe');
    await expect(page.locator('input[name="email"]')).toHaveValue('john.doe@example.com');
  });

  test('should correctly map fields using various labelling methods', async ({ page }) => {
    const filePath = `file://${process.cwd()}/tests/e2e/fixtures/mapping/labels.html`;
    await page.goto(filePath);

    const mockUserData = {
      fullName: 'John Doe',
      firstName: 'John',
      lastName: 'Doe',
    };

    await fillApplicationForm(page, mockUserData);

    // Label tag mapping
    await expect(page.locator('#name_label')).toHaveValue('John Doe');
    // Aria-label mapping
    await expect(page.locator('#name_aria')).toHaveValue('John');
    // Placeholder mapping
    await expect(page.locator('#name_placeholder')).toHaveValue('Doe');
  });
});
