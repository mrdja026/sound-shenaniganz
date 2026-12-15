import { expect, test } from '@playwright/test'
import { wave } from './wave'

test('individual stems use the source song name and retain it when truncated', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 })
  await page.goto('/')
  await page.getByLabel('Add timeline stem files').setInputFiles(wave('Gimme Shelter - guitar.wav', 2))
  const dialog = page.getByRole('dialog', { name: 'Name source song' })
  const name = dialog.getByLabel('Song name')
  await expect(name).toHaveValue('Gimme Shelter')
  const longName = 'Gimme Shelter with a very long source song name'
  await name.fill(longName)
  await dialog.getByRole('button', { name: 'Add stems' }).click()
  const song = page.getByRole('button', { name: 'Manage ' + longName })
  await expect(song).toHaveAttribute('title', longName)
  const truncated = await song.locator('span').evaluate(el => el.scrollWidth > el.clientWidth)
  expect(truncated).toBe(true)
})
