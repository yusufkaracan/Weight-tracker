import { CM_PER_IN, KG_PER_LB, heightRangeText, roundHeight, roundWeight, weightRangeText } from "../../dist/model.mjs";
import { USER_ID, expect, seededLog, test, violations } from "./fixtures.mjs";

// Weights and heights the server would turn down are turned down on the form
// instead: the weigh-in forms, the first-run screen, the goal dialog and the
// height dialog. Each field's own limits let some through, as 0.1 lb (0.05 kg),
// 314 st 13.9 lb (2,000.3 kg) and 13 ft 11.9 in (426.5 cm), so the page checks
// what would be saved, says why on the field, and sends nothing. Values at
// the ends of the range still save.

const lb = pounds => roundWeight(pounds * KG_PER_LB);
const STONES_MAX = 314 * 14 + 13.2;

// A started log with no weigh-ins, so nothing is checked as a likely slip.
const emptyLog = (weight, height = "cm", extra = {}) => ({ ...seededLog(0), units: { weight, height }, ...extra });

// The field's validity, as the browser has it.
const validity = field => field.evaluate(input => ({ valid: input.validity.valid, message: input.validationMessage }));

async function fillWeight(page, id, unit, main, pounds = "") {
  await page.locator("#" + id).fill(main);
  if (unit === "st") await page.locator("#" + id + "-lb").fill(pounds);
}

const ops = (changes, op) => changes.filter(change => change.op === op);

test.afterEach(async ({ page, problems }) => {
  expect(await violations(page)).toEqual([]);
  expect(problems.reports).toEqual([]);
  expect(problems.errors).toEqual([]);
  expect(problems.consoleErrors).toEqual([]);
});

// [unit, a weight the fields take that saves outside the range, the last in range, what it saves].
const WEIGHTS = [
  ["kg", ["2000.1"], ["2000"], 2000],
  ["lb", ["0.1"], ["0.3"], lb(0.3)],
  ["st", ["314", "13.9"], ["314", "13.2"], lb(STONES_MAX)]
];

for (const [unit, out, last, saved] of WEIGHTS) {
  test(`in ${unit}, the log form turns down a weight outside the range and saves the last one in it`, async ({ page, store, changes }, testInfo) => {
    store.seed(USER_ID, emptyLog(unit));
    await page.goto("/");
    await expect(page.locator("#main")).toBeVisible();
    const name = testInfo.project.name === "phone" ? "sheet" : "entry";
    if (name === "sheet") {
      await page.locator("#log-bar-button").click();
      await expect(page.locator("#log-sheet")).toBeVisible();
    }
    const field = page.locator("#" + name + "-weight");
    await fillWeight(page, name + "-weight", unit, ...out);
    await page.locator("#" + name + "-save").click();
    // In kg the field's own limits are the range, so the browser's message shows.
    if (unit === "kg") await expect.poll(async () => (await validity(field)).valid).toBe(false);
    else await expect.poll(() => validity(field)).toEqual({ valid: false, message: weightRangeText(unit) });
    if (name === "sheet") await expect(page.locator("#log-sheet")).toBeVisible();
    // Typing again clears the message, and the last weight in range saves.
    await fillWeight(page, name + "-weight", unit, ...last);
    await expect.poll(() => validity(field)).toEqual({ valid: true, message: "" });
    await page.locator("#" + name + "-save").click();
    await expect.poll(() => ops(changes, "save-weight").map(change => change.weight)).toEqual([saved]);
    await expect.poll(async () => (await store.run(USER_ID)).log.entries.map(entry => entry.weight)).toEqual([saved]);
  });
}

test("the edit dialog turns down a weight outside the range", async ({ page, store, changes }) => {
  store.seed(USER_ID, { ...seededLog(3), units: { weight: "lb", height: "cm" } });
  await page.goto("/#weight-log");
  await page.locator("#entry-table button[data-edit]").first().click();
  await expect(page.locator("#edit-dialog")).toBeVisible();
  await page.locator("#edit-weight").fill("0.1");
  await page.locator("#edit-form [type=submit]").click();
  await expect.poll(() => validity(page.locator("#edit-weight"))).toEqual({ valid: false, message: weightRangeText("lb") });
  await expect(page.locator("#edit-dialog")).toBeVisible();
  expect(ops(changes, "update-weight")).toEqual([]);
});

test("the first-run screen turns down a weight outside the range", async ({ page, store, sent, changes }) => {
  store.seed(USER_ID, { consent: seededLog(0).consent });
  await page.goto("/");
  await expect(page.locator("#first-run")).toBeVisible();
  await page.locator("#first-run-form").getByRole("radio", { name: /lb/ }).check({ force: true });
  await page.locator("#first-run-weight").fill("0.1");
  await page.locator("#first-run-form").getByRole("button", { name: "Save", exact: true }).click();
  await expect.poll(() => validity(page.locator("#first-run-weight"))).toEqual({ valid: false, message: weightRangeText("lb") });
  await expect(page.locator("#first-run")).toBeVisible();
  // Picking another unit clears it, and a weight in range saves.
  await page.locator("#first-run-form").getByRole("radio", { name: /kg/ }).check({ force: true });
  await expect.poll(() => validity(page.locator("#first-run-weight"))).toEqual({ valid: true, message: "" });
  expect(sent).not.toContain("save-weight");
  await page.locator("#first-run-weight").fill("0.1");
  await page.locator("#first-run-form").getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.locator("#first-run")).toBeHidden();
  await expect.poll(() => ops(changes, "save-weight").map(change => change.weight)).toEqual([0.1]);
});

test("the goal dialog says on a field why it can't save a goal or start weight, rather than doing nothing", async ({ page, store, changes }) => {
  store.seed(USER_ID, { ...seededLog(20), units: { weight: "st", height: "cm" } });
  await page.goto("/");
  await expect(page.locator("#hero")).toBeVisible();
  await page.locator("#goal-label").click();
  await expect(page.locator("#goal-dialog")).toBeVisible();
  await fillWeight(page, "goal-weight", "st", "314", "13.9");
  await page.locator("#goal-form [type=submit]").click();
  await expect.poll(() => validity(page.locator("#goal-weight"))).toEqual({ valid: false, message: weightRangeText("st") });
  await expect(page.locator("#goal-dialog")).toBeVisible();
  await fillWeight(page, "goal-weight", "st", "11", "0");
  await fillWeight(page, "goal-start-weight", "st", "0", "0.2");
  await page.locator("#goal-form [type=submit]").click();
  await expect.poll(() => validity(page.locator("#goal-start-weight"))).toEqual({ valid: false, message: weightRangeText("st") });
  await expect(page.locator("#goal-dialog")).toBeVisible();
  expect(ops(changes, "set-goal")).toEqual([]);
  // Once both are in range, it saves.
  await fillWeight(page, "goal-start-weight", "st", "314", "13.2");
  await page.locator("#goal-form [type=submit]").click();
  await expect(page.locator("#goal-dialog")).toBeHidden();
  await expect.poll(() => ops(changes, "set-goal").map(change => [change.goal.weight, change.goal.startWeight])).toEqual([[lb(154), lb(STONES_MAX)]]);
});

test("the height dialog turns down a height outside the range and saves the last one in it", async ({ page, store, changes }) => {
  store.seed(USER_ID, emptyLog("lb", "ft"));
  await page.goto("/#settings");
  await page.locator("#height-label").click();
  await expect(page.locator("#profile-dialog")).toBeVisible();
  await page.locator("#profile-height").fill("13");
  await page.locator("#profile-height-in").fill("11.9");
  await page.locator("#profile-form [type=submit]").click();
  await expect.poll(() => validity(page.locator("#profile-height"))).toEqual({ valid: false, message: heightRangeText("ft") });
  await expect(page.locator("#profile-dialog")).toBeVisible();
  expect(ops(changes, "set-height")).toEqual([]);
  // Typing in the inches clears it.
  await page.locator("#profile-height-in").fill("1.4");
  await expect.poll(() => validity(page.locator("#profile-height"))).toEqual({ valid: true, message: "" });
  await page.locator("#profile-form [type=submit]").click();
  await expect(page.locator("#profile-dialog")).toBeHidden();
  await expect.poll(() => ops(changes, "set-height")).toEqual([{ op: "set-height", height: roundHeight((13 * 12 + 1.4) * CM_PER_IN) }]);
});
