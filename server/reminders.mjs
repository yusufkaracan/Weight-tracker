import { describeError } from "./log.mjs";

// Weigh-in reminders. Vercel runs api/remind.mjs once an hour, a few minutes
// after the hour. Each run finds the accounts whose reminder hour has come in
// their own time zone and sends a push message to each of their devices,
// unless they have already logged a weigh-in that day.

// Vercel Schedules calls the function with these CloudEvent headers, as the
// @vercel/schedules package's handleSchedule checks them. The schedule trigger
// already makes the function private, so this only turns away anything else.
export function isScheduleRun(request) {
  const headers = request.headers;
  return headers.get("ce-specversion") === "1.0" && headers.get("ce-type") === "com.vercel.schedule.v1beta" && Boolean(headers.get("ce-id"));
}

// A run can be missed, so an account stays due for this many hours after its
// reminder hour, within the same day.
export const CATCH_UP_HOURS = 3;

export const MESSAGE = { title: "Weigh-in reminder", body: "You haven’t logged a weigh-in today." };

// The wall clock in `timeZone`: a function that gives, for an instant `time`
// (ms), its calendar date, hour and seconds since midnight, and `clock`, the
// same wall-clock time read as if it were UTC (ms), so `clock - time` is the
// zone's offset then. Each call makes its own formatter, so nothing is kept
// per zone between runs.
function wallClock(timeZone) {
  const format = new Intl.DateTimeFormat("en-US", {
    timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit"
  });
  return time => {
    const parts = {};
    for (const part of format.formatToParts(time)) parts[part.type] = part.value;
    const [year, month, day, hour, minute, second] = ["year", "month", "day", "hour", "minute", "second"].map(type => Number(parts[type]));
    return {
      date: parts.year + "-" + parts.month + "-" + parts.day, hour, seconds: hour * 3600 + minute * 60 + second,
      clock: Date.UTC(year, month - 1, day, hour, minute, second)
    };
  };
}

// The calendar date, hour and seconds since midnight at `now` in `timeZone`.
export function localTime(now, timeZone) {
  const { date, hour, seconds } = wallClock(timeZone)(now.getTime());
  return { date, hour, seconds };
}

// The seconds from `now` until the local date in `timeZone` moves past today
// for good. That's 24 hours from midnight on most days, but a daylight saving
// change makes the day an hour shorter or longer. Where the clocks go back at
// midnight, as in Santiago or Beirut, midnight comes twice and today ends at
// the second; where they go forward at midnight, midnight never comes and
// today ends at the jump. Where they go back an hour after midnight, as in the
// Azores, tomorrow starts at the first.
const DAY_SEARCH = 27 * 3600; // Past the end of any day, whatever its changes.
export function secondsToMidnight(now, timeZone) {
  const at = wallClock(timeZone);
  const start = Math.floor(now.getTime() / 1000) * 1000;
  const today = at(start).date;
  const [year, month, day] = today.split("-").map(Number);
  const midnight = Date.UTC(year, month - 1, day + 1); // Tomorrow's midnight on the wall clock.
  const offset = time => at(time).clock - time;
  // Midnight with each offset the zone has before and after the coming day's
  // changes: a real one if the zone has that offset at that instant.
  const midnights = [...new Set([offset(start), offset(start + DAY_SEARCH * 1000)])]
    .map(zoneOffset => midnight - zoneOffset).filter(time => time > start && offset(time) === midnight - time);
  if (midnights.length) return (Math.min(...midnights) - start) / 1000;
  // No midnight: find the jump to tomorrow, to the second.
  let before = 0, after = DAY_SEARCH;
  while (after - before > 1) {
    const middle = Math.floor((before + after) / 2);
    if (at(start + middle * 1000).date > today) after = middle;
    else before = middle;
  }
  return after;
}

// Which of `accounts` ({ userId, hour, timeZone, remindedOn }) are due a
// reminder at `now`: it is their hour or up to CATCH_UP_HOURS − 1 later, on a
// local day they haven't had one. `day` is that local date, and `ttl` is the
// seconds left until local midnight (see secondsToMidnight), after which the
// message is out of date.
export function dueReminders(accounts, now) {
  const due = [];
  for (const account of accounts) {
    let local;
    try { local = localTime(now, account.timeZone); } catch { continue; }
    const late = local.hour - account.hour;
    if (late < 0 || late >= CATCH_UP_HOURS || account.remindedOn === local.date) continue;
    due.push({ userId: account.userId, day: local.date, ttl: secondsToMidnight(now, account.timeZone) });
  }
  return due;
}

// Statuses with which a push service turns a device down for good, other than
// 404 and 410 (the subscription has ended, so the device goes at once): 400
// for a malformed or expired subscription, 403 for one bound to another VAPID
// key. A device is forgotten only once it has been turned down like this
// REFUSALS_TO_FORGET times, over at least DAYS_TO_FORGET days, without a
// delivery in between, so a day's misconfiguration can't wipe every device.
// The store decides from the count it holds (see recordDeliveries in
// store.mjs), never from what this run read before sending. Anything else
// (401, 413, 429, 5xx, a timeout or a network error) is the server's or the
// network's fault, not the device's, and neither counts nor resets the count.
export const REFUSED = [400, 403];
export const FORGET_AFTER = { refusals: 3, days: 7 };

// One run: claims the accounts that are due (see store.claimReminders), sends
// to their devices with `send` (see createPusher in push.mjs) and forgets
// devices whose subscription has ended or that keep being turned down. An
// account for which no push service accepted the reminder (no 2xx) is
// released, so the next run in its catch-up window tries again; one
// acceptance is enough to keep the claim. A send that timed out after the
// push service accepted it looks like a failure, so a retry can then repeat
// a reminder; the shared topic only replaces one still waiting to be shown. Returns counts for the log, without any account or device details:
// `retry` is the accounts released, and `dropped` the devices forgotten after
// repeated refusals.
export async function sendReminders({ store, send, now = new Date() }) {
  const due = dueReminders(await store.reminderAccounts(), now);
  const summary = { due: due.length, sent: 0, gone: 0, failed: 0, retry: 0, dropped: 0 };
  if (!due.length) return summary;
  const devices = await store.claimReminders(due);
  const dueBy = new Map(due.map(item => [item.userId, item]));
  // One topic, so a push service holding an undelivered reminder replaces it.
  const results = await Promise.allSettled(devices.map(device => send(device, MESSAGE, { ttl: dueBy.get(device.userId).ttl, topic: "weigh-in" })));
  const reached = new Set();
  const gone = [];
  const delivered = [];
  const refused = [];
  results.forEach((result, index) => {
    const device = devices[index];
    const status = result.status === "fulfilled" ? result.value : null;
    if (status >= 200 && status < 300) {
      summary.sent++;
      reached.add(device.userId);
      delivered.push(device.endpoint);
    } else if (status === 404 || status === 410) gone.push(device.endpoint);
    else {
      summary.failed++;
      if (REFUSED.includes(status)) refused.push({ endpoint: device.endpoint, enrolledAt: device.enrolledAt });
      // The push service's status, or the kind of error, never the device's endpoint.
      console.error("A reminder couldn't be sent: " + (status ?? describeError(result.reason)));
    }
  });
  const release = new Map();
  for (const device of devices) {
    if (!reached.has(device.userId) && !release.has(device.userId)) {
      release.set(device.userId, { userId: device.userId, day: dueBy.get(device.userId).day, previous: device.previous ?? null });
    }
  }
  // The counts and the ended devices first, so a run that claims a released
  // account sees the counts and no longer finds those devices. The release
  // happens even if they fail, so a database error doesn't cost an account
  // its reminder for the day; the first error is then thrown.
  let failure = null;
  if (delivered.length || refused.length) {
    try {
      summary.dropped = await store.recordDeliveries({ delivered, refused, now, forgetAfter: FORGET_AFTER });
    } catch (error) {
      failure ??= error;
    }
  }
  summary.gone = gone.length;
  if (gone.length) await store.removeDevices(gone).catch(error => { failure ??= error; });
  summary.retry = release.size;
  if (release.size) await store.releaseReminders([...release.values()]).catch(error => { failure ??= error; });
  if (failure) throw failure;
  return summary;
}
