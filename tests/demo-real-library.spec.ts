import { expect, test } from '@playwright/test'
import { copyFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'

// One-off visual demonstration. It copies selected user-provided stems into the
// isolated Playwright library; the real library and workspaces are never edited.
test('show an edited mashup using existing library stems', async ({ page }) => {
  test.skip(process.env.TEST_REAL_LIBRARY !== '1', 'Set TEST_REAL_LIBRARY=1 to use local library audio')
  test.setTimeout(180_000)
  const root = process.env.SHENANIGANZ_LIBRARY_TEST_ROOT!
  const songs = [
    { folder: 'Gimme Shelter', stem: 'drums.wav' },
    { folder: 'woke', stem: 'vocals.wav' },
    { folder: 'Deep Purple - Highway Star (High-Res Audio) Flac 24bit LYRICS TRANSLATE', stem: 'guitar.wav' },
  ]
  for (const song of songs) {
    await mkdir(join(root, song.folder))
    await copyFile(join(process.cwd(), 'library', song.folder, song.stem), join(root, song.folder, song.stem))
  }
  await page.setViewportSize({ width: 1600, height: 1050 })
  await page.route('**/api/analyze/**', route => route.fulfill({ json: route.request().url().includes('/tempo')
    ? { bpm: 118, confidence: 0.8, alternatives: [], firstBeat: 0, downbeat: 0, beats: [0, 0.5085, 1.017], beatConfidence: 0.8, fallback: false }
    : { key: null, confidence: 0, alternatives: [] } }))
  await page.goto('/')
  for (const song of songs) {
    const card = page.locator('.library-song').filter({ hasText: song.folder })
    await card.locator(':scope > summary').click()
    await card.getByLabel('Select ' + song.stem).check()
    await card.getByRole('button', { name: 'Add selected stems from ' + song.folder }).click()
    await expect(page.getByRole('button', { name: 'Mute ' + song.folder + ' ' + song.stem })).toBeVisible()
  }
  const snap = page.getByRole('button', { name: 'Snap offsets to beat grid' })
  if (await snap.isEnabled() && await snap.getAttribute('aria-pressed') === 'true') await snap.click()
  const edits = [
    { stem: 'drums.wav', sourceStart: '20', sourceEnd: '50', timeline: '0' },
    { stem: 'vocals.wav', sourceStart: '45', sourceEnd: '57', timeline: '5' },
    { stem: 'guitar.wav', sourceStart: '120', sourceEnd: '130', timeline: '18' },
  ]
  for (const item of edits) {
    await page.getByRole('button', { name: 'Select passage 1 ' + item.stem }).click()
    await page.getByRole('button', { name: 'Edit passage ' + item.stem }).click()
    const editor = page.getByRole('dialog', { name: 'Edit clip ' + item.stem })
    await editor.getByLabel('Clip source start').fill(item.sourceStart)
    await editor.getByLabel('Clip source end').fill(item.sourceEnd)
    await editor.getByLabel('Clip timeline start').fill(item.timeline)
    await editor.getByRole('button', { name: 'Apply' }).click()
  }
  await page.getByRole('button', { name: 'Select passage 1 vocals.wav' }).click()
  await page.getByRole('button', { name: 'Edit passage vocals.wav' }).click()
  await page.getByRole('dialog', { name: 'Edit clip vocals.wav' }).getByRole('button', { name: 'Duplicate' }).click()
  await expect(page.getByRole('button', { name: 'Select passage 2 vocals.wav' })).toBeVisible()
  await page.getByRole('button', { name: 'Save as' }).click()
  const dialog = page.getByRole('dialog', { name: 'Save workspace as' })
  await dialog.getByLabel('Workspace name').fill('Mashup demo — in progress')
  await dialog.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByLabel('Choose workspace').locator('option:checked')).toHaveText('Mashup demo — in progress')
  await page.getByRole('button', { name: 'Save workspace', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Workspace' })).toContainText('Saved')
  await page.getByRole('button', { name: 'Full arrangement' }).click()
  await page.locator('.timeline').screenshot({ path: 'docs/images/big-update/07-real-mashup-demo.png' })
  await page.getByRole('group', { name: 'Song analysis' }).screenshot({ path: 'docs/images/big-update/08-real-mashup-analysis.png' })
  await page.reload()
  await expect(page.getByLabel('Choose workspace').locator('option:checked')).toHaveText('Mashup demo — in progress')
  await expect(page.getByRole('button', { name: 'Select passage 2 vocals.wav' })).toBeVisible()
})
