import {test, expect} from '@playwright/test';

const unknownActionId = 'file:///tmp/does-not-exist.js#x';

test('rejects unknown server actions and keeps the region server up', async ({
  request,
}) => {
  const headerResponse = await request.post('http://localhost:3001/', {
    headers: {
      Accept: 'text/x-component',
      'rsc-action': unknownActionId,
      'Content-Type': 'text/plain',
    },
    data: '[]',
  });
  expect(headerResponse.status()).toBe(400);
  expect(await headerResponse.text()).toBe('Invalid action');

  const formResponse = await request.post('http://localhost:3001/', {
    multipart: {
      ['$ACTION_ID_' + unknownActionId]: '',
    },
  });
  expect(formResponse.status()).toBe(400);
  expect(await formResponse.text()).toBe('Invalid action');

  const regionResponse = await request.get('http://localhost:3001/');
  expect(regionResponse.status()).toBe(200);
});

test('progressive enhancement form actions still run', async ({browser}) => {
  const context = await browser.newContext({javaScriptEnabled: false});
  const page = await context.newPage();
  await page.goto('/');
  await page.getByLabel('Name:').fill('Calvin');
  await page.getByRole('button', {name: 'Say Hi'}).click();
  await expect(page.getByRole('heading', {name: 'Hi Calvin'})).toBeVisible();
  await context.close();
});
