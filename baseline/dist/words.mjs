// Wording and HTML snippets that the app's views share. They read nothing but
// their arguments: no log, no date, no units, no DOM, so Node can test them.
// The ones that need the log or today's date stay in app.mjs.
import { oneDecimal, prettyDate } from "./model.mjs";

// HTML snippets for the tables and buttons.
export function icon(name) {
  return '<svg class="icon" aria-hidden="true"><use href="./icons.svg#' + name + '"></use></svg>';
}

// Marks a weekly trend that isn't clear yet in the tables.
export const UNCLEAR_MARK = '<span class="unclear-mark" aria-hidden="true">~</span><span class="sr-only">Not clear yet, about </span>';

export const escapeHtml = text => text.replace(/[&<>"']/g, char => "&#" + char.charCodeAt(0) + ";");

// A quiet dash in a table, with what it means for screen readers.
export function dashCell(meaning) {
  return '<span class="dash" aria-hidden="true">—</span><span class="sr-only">' + meaning + "</span>";
}

// Signs, percentages and counts.
export const rateSign = perWeek => perWeek < 0 ? "−" : perWeek > 0 ? "+" : "";

// Body fat as shown, to 0.1 of a percent: "24.3%".
export const percent = value => oneDecimal(value) + "%";

export function signedPercent(change) {
  return (change < 0 ? "−" : change > 0 ? "+" : "") + percent(Math.abs(change));
}

export const count = (number, one, many = one + "s") => number.toLocaleString("en-US") + " " + (number === 1 ? one : many);

// Spans of days, hours and time zones.
export function duration(days) {
  if (days < 14) return days + (days === 1 ? " day" : " days");
  if (days < 63) return "about " + Math.round(days / 7) + " weeks";
  return "about " + Math.round(days / 30.44) + " months";
}

export function daysAgo(days) {
  return days === 0 ? "Today" : days === 1 ? "Yesterday" : days + " days ago";
}

export const hourFormat = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
export const hourLabel = hour => hourFormat.format(new Date(2026, 0, 1, hour));

// Time zones renamed in the IANA database, by their old names. Chromium and
// Node still report the old ones (Asia/Calcutta), while Firefox and Safari
// report the new (Asia/Kolkata), so one device can save either.
const RENAMED_ZONES = {
  "Asia/Calcutta": "Asia/Kolkata", "Europe/Kiev": "Europe/Kyiv", "Asia/Saigon": "Asia/Ho_Chi_Minh", "Asia/Katmandu": "Asia/Kathmandu",
  "Asia/Rangoon": "Asia/Yangon", "America/Godthab": "America/Nuuk", "Atlantic/Faeroe": "Atlantic/Faroe", "Pacific/Truk": "Pacific/Chuuk",
  "Pacific/Ponape": "Pacific/Pohnpei", "Pacific/Enderbury": "Pacific/Kanton", "America/Coral_Harbour": "America/Atikokan",
  "America/Buenos_Aires": "America/Argentina/Buenos_Aires", "America/Catamarca": "America/Argentina/Catamarca",
  "America/Cordoba": "America/Argentina/Cordoba", "America/Jujuy": "America/Argentina/Jujuy", "America/Mendoza": "America/Argentina/Mendoza",
  "America/Indianapolis": "America/Indiana/Indianapolis", "America/Louisville": "America/Kentucky/Louisville"
};
const currentZone = zone => RENAMED_ZONES[zone] ?? zone;

// The name this runtime gives a zone, or the zone as it is when the runtime doesn't know it.
function resolvedZone(zone) {
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone: zone }).resolvedOptions().timeZone;
  } catch {
    return zone;
  }
}

// Whether two time zone names are the same zone, such as Asia/Calcutta and Asia/Kolkata.
export const sameZone = (one, other) => one === other || currentZone(one) === currentZone(other)
  || currentZone(resolvedZone(one)) === currentZone(resolvedZone(other));

// "America/New_York" reads as "New York", and "Asia/Calcutta" by its current name, "Kolkata".
export const zoneName = zone => currentZone(zone).split("/").at(-1).replaceAll("_", " ");

export const devicesText = count => count === 1 ? "1 other device" : count + " other devices";

// The monthly summary's month names and gaps.
export const monthName = report => prettyDate(report.first, "month");

// A run of months without weigh-ins, newest first, as one line. `before` is
// the month with weigh-ins that came before them.
export function gapText(run, before) {
  if (run[0].partial) return run.length === 1 ? "No weigh-ins yet in " + monthName(run[0]) + "." : "No weigh-ins since " + monthName(before) + ".";
  if (run.length === 1) return "No weigh-ins in " + monthName(run[0]) + ".";
  const [newest, oldest] = [run[0], run.at(-1)];
  // The year once, unless the run crosses into a new one.
  const from = newest.first.slice(0, 4) === oldest.first.slice(0, 4) ? prettyDate(oldest.first, "monthName") : monthName(oldest);
  return "No weigh-ins " + (run.length === 2 ? "in " + from + " and " : "from " + from + " to ") + monthName(newest) + ".";
}

// Unit names, for messages and the import preview.
export const unitNames = { kg: "kilograms", lb: "pounds", st: "stones and pounds", cm: "centimeters", ft: "feet and inches" };
// Height and waist share a unit, so either switch changes both.
export const lengthMessage = choice => choice === "ft" ? "Height now shows in feet and inches, and waist in inches." : "Height and waist now show in centimeters.";

export const unitWords = { kg: "kilograms", lb: "pounds", st: "stones and pounds", mixed: "kilograms and pounds, as each row says" };

// The import preview.
export const noted = row => row.note ? " · “" + row.note + "”" : "";
