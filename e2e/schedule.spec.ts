import { expect, type Page } from '@playwright/test'
import { strToU8, zipSync } from 'fflate'
import { newDevice, test, uniqueName } from './helpers'

/**
 * The running order, now that the shell owns it.
 *
 * Scope note: the time arithmetic — midnight rollover, sets that cross it,
 * implied end times, stage ordering — is covered by web/test/agenda.test.ts,
 * and the document itself by web/test/timetable.test.ts, both of which can
 * be driven at any hour of any day. A browser test can only ever run at the
 * hour it happens to run at, so what is worth checking here is different:
 * that an act typed on one device is the running order on another, which is
 * the whole claim of moving this out of the patch sheets.
 */

/**
 * By route, not through the sidebar. The sidebar row's label is a live
 * countdown — "off in 20", "in 2h", "done" — so any locator for it passes or
 * fails on whatever time the suite happens to run at.
 */
const openRunningOrder = async (page: Page) => {
  await page.goto('/m/schedule')
  await expect(page.getByRole('heading', { name: 'Running order' })).toBeVisible()
}

test('an act added on one device is the running order on another', async ({ browser }) => {
  const deviceA = await newDevice(browser)
  await openRunningOrder(deviceA)

  await deviceA.getByRole('button', { name: 'Edit' }).click()
  await deviceA.getByRole('button', { name: '+ Add act' }).click()

  // Upper case in the fixture because the board renders stage names through
  // text-transform, and Playwright matches text as rendered rather than as
  // written — a lower-case fixture never matches.
  const act = uniqueName('HEADLINER')
  const stage = uniqueName('STAGE')

  // exact, and scoped to main: getByLabel matches substrings, so a bare
  // 'Act' also catches the row's "Remove this act" button, and a bare
  // 'Stage' catches the sidebar's own stage row.
  //
  // `.last()` is the row just added, deterministically: the editor sorts by
  // the same running order the sheets use, which puts an act with no date
  // and no time yet at the bottom — and a just-added one is the last of
  // those. The rest of the suite leaves acts on this box (a patch sheet
  // makes one), so "the only row" was never a safe assumption.
  const editor = deviceA.locator('main')
  await editor.getByLabel('Act', { exact: true }).last().fill(act)
  await editor.getByLabel('Stage', { exact: true }).last().fill(stage)
  await editor.getByLabel('On', { exact: true }).last().fill('21:00')
  await editor.getByLabel('Off', { exact: true }).last().fill('22:00')

  // The claim: no save button, no export, no second copy — device B is
  // simply looking at the same document.
  const deviceB = await newDevice(browser)
  await openRunningOrder(deviceB)

  // Scoped to this stage's own card, not to the board: other specs leave
  // their own stages on the running order, so "On now" appears several
  // times and an unscoped match trips strict mode. The stage name is unique
  // per run, which makes the card findable.
  //
  // The stage heading is asserted rather than the act name, because whether
  // an act is drawn on the card depends on whether it is on now or next —
  // a 21:00 slot is neither at half past midnight, and the suite runs at
  // whatever hour it runs at. The stage appears either way.
  const card = deviceB.locator('main li').filter({ hasText: stage })
  await expect(card.getByRole('heading', { name: stage })).toBeVisible()
  await expect(card.getByText('On now')).toBeVisible()

  // That the act itself crossed: B opens the same editor and finds it, with
  // no import, no export and no second copy. Located by the row's remove
  // button, whose label carries the act's name — an <input>'s value isn't
  // in the DOM, so there is nothing else on the row to match it by.
  await deviceB.getByRole('button', { name: 'Edit' }).click()
  await expect(deviceB.locator('main').getByRole('button', { name: `Remove ${act}` })).toBeVisible()
})

test('the running order is reachable and carries the shell drawer', async ({ browser }) => {
  const page = await newDevice(browser)
  await openRunningOrder(page)

  // Every module view needs the shell's drawer button, or a phone user who
  // navigates here is stranded with a closed sidebar.
  //
  // Located by class, not by role: above 900px it is display:none, which
  // takes it out of the accessibility tree altogether, so no role query can
  // see it even with toBeAttached.
  await expect(page.locator('main .hamburger')).toBeAttached()
})

test('a show pack goes on the box once, and what the crew changed since stays', async ({
  browser,
}) => {
  const job = uniqueName('PACK')
  const stage = uniqueName('STAGE')
  const venue = {
    format: 'letissier/venue',
    version: 1,
    venue: {
      id: 'pack-hall',
      name: 'Hall',
      kind: 'plan',
      metresPerUnit: 1,
      origin: [0, 0],
      layers: [{ name: 'WALLS', use: 'walls', height: 6 }],
    },
    plan: [{ name: 'WALLS', lines: [{ points: [-10, -8, 10, -8, 10, 8, -10, 8], closed: true }] }],
  }
  const files: Record<string, string> = {
    'manifest.json': JSON.stringify({
      format: 'session-hire/show-pack',
      formatVersion: 1,
      job: { name: job },
      files: [{ path: 'venue-1.venue.json', kind: 'venue-3d', venue: 'Pier Hall' }],
    }),
    'running-order.csv': `id,name,stage,date,start,end,changeover,phase_id\r\np-1,OPENER,${stage},2026-10-22,18:00,18:45,,p\r\np-2,HEADLINER,${stage},2026-10-22,21:00,22:00,,p\r\n`,
    'crew.csv': 'name,phone\r\nAoife,+44 7700 900105\r\n',
    'venue-1.venue.json': JSON.stringify(venue),
  }
  const buffer = Buffer.from(
    zipSync(Object.fromEntries(Object.entries(files).map(([name, text]) => [name, strToU8(text)])))
  )
  const page = await newDevice(browser)
  await openRunningOrder(page)
  const editor = page.locator('main')
  await editor.getByRole('button', { name: 'Edit' }).click()
  const dialog = page.getByRole('dialog', { name: 'Show pack' })
  const open = async () => {
    await editor.getByRole('button', { name: 'Open a show pack…' }).click()
    await dialog
      .locator('input[type=file]')
      .setInputFiles({ name: 'show-pack.zip', mimeType: 'application/zip', buffer })
  }

  await open()
  await expect(dialog.getByLabel('Add 2 acts')).toBeChecked()
  await dialog.getByRole('button', { name: 'Put it on the box' }).click()
  await expect(dialog.getByRole('status')).toContainText('2 acts added to the running order')
  await expect(dialog.getByRole('status')).toContainText('Pier Hall is in the lighting plot')
  await dialog.getByRole('button', { name: 'Done' }).click()

  // On site the headliner slips; the office's pack is the older of the two.
  const other = await newDevice(browser)
  await openRunningOrder(other)
  await other.locator('main').getByRole('button', { name: 'Edit' }).click()
  const slot = other
    .locator('main')
    .locator('div')
    .filter({ has: other.getByRole('button', { name: 'Remove HEADLINER', exact: true }) })
    .last()
  await slot.getByLabel('On', { exact: true }).fill('21:20')

  await open()
  await expect(dialog.getByText('Change 1 act already here')).toBeVisible()
  await expect(dialog.getByText('1 act is here already')).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Put it on the box' })).toBeDisabled()
  await dialog.getByRole('button', { name: 'Close' }).click()
  await expect(slot.getByLabel('On', { exact: true })).toHaveValue('21:20')

  await page.goto('/m/lighting')
  await page.locator('main').getByRole('button', { name: job }).first().click()
  await page.getByRole('tab', { name: '3D' }).click()
  await expect(page.locator('main svg path[class*="venue"]')).toHaveCount(1)
})
