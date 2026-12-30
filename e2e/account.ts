import { randomUUID } from 'node:crypto';
import { expect, type APIRequestContext, type Page } from '@playwright/test';

export const password = 'correct horse battery';

/** Register through the API. Pass `page.request` to sign that page's browser in. */
export async function signUp(request: APIRequestContext) {
  const email = `${randomUUID()}@example.com`;
  const response = await request.post('/api/account', { data: { name: 'Grace Hopper', email, password } });
  expect(response.status()).toBe(201);
  return email;
}

export async function fillRegistration(page: Page, email: string) {
  const drawer = page.getByRole('dialog');
  await drawer.getByLabel('Full name').fill('Ada Lovelace');
  await drawer.getByLabel('Email').fill(email);
  await drawer.getByLabel('Password').fill(password);
}
