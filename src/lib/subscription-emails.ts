import { platformGstin } from "./platform-tax";
import { brand } from "@/lib/brand";
import { formatINR } from "@/lib/money";
import { retentionEndsAt } from "@/lib/subscription-rules";
import { normalizeTimeZone } from "@/lib/timezone";

export interface ReminderFacts {
  restaurantName: string;
  planName: string;
  periodEnd: Date;
  gracePeriodEndsAt?: Date | null;
  timeZone?: string | null;
  /** Real calendar days until the plan ends; negative once it has ended. */
  daysLeft: number;
  amountDuePaise: number | null;
  renewUrl: string;
}

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const oneLine = (s: string) => s.replace(/[\r\n]+/g, " ").trim();

/** Subject, plain text and HTML of one reminder, plus the short in-app version. */
export function buildReminder(f: ReminderFacts) {
  const tz = normalizeTimeZone(f.timeZone);
  const day = (d: Date) => d.toLocaleDateString("en-IN", { timeZone: tz, day: "numeric", month: "long", year: "numeric" });
  const name = oneLine(f.restaurantName) || "your restaurant";
  const keptUntil = day(retentionEndsAt({ currentPeriodEnd: f.periodEnd, gracePeriodEndsAt: f.gracePeriodEndsAt }, tz));
  const gone = -f.daysLeft;

  let subject: string;
  let lead: string;
  let status: string;
  if (f.daysLeft >= 0) {
    const when = f.daysLeft === 0 ? "today" : f.daysLeft === 1 ? "tomorrow" : `in ${f.daysLeft} days`;
    status = "Active";
    subject =
      f.daysLeft === 3
        ? "Reminder: Renew your restaurant POS subscription."
        : `Your RestroNex subscription expires ${when}.`;
    lead = `The ${f.planName} plan for ${name} ends ${when}, on ${day(f.periodEnd)}. Billing works until the end of that day.`;
  } else if (gone >= 85) {
    status = "Expired";
    subject = "Final reminder: Your restaurant data retention period is ending.";
    lead = `The plan for ${name} ended on ${day(f.periodEnd)}. We keep your data until ${keptUntil}. After that it can be put forward for deletion. Renew before then to keep everything.`;
  } else if (gone >= 60) {
    status = "Expired";
    subject = "Your restaurant data is kept for a limited time.";
    lead = `The plan for ${name} ended on ${day(f.periodEnd)}. We keep your data until ${keptUntil}. Renew before then to keep everything.`;
  } else if (gone >= 7) {
    status = "Expired";
    subject = "Your restaurant data is safely retained.";
    lead = `The plan for ${name} ended on ${day(f.periodEnd)}, so billing is locked. Your menu, orders, customers and reports are all kept until ${keptUntil}. Renew and you continue where you stopped.`;
  } else {
    status = "Expired";
    subject = "Your RestroNex POS subscription has expired.";
    lead = `The plan for ${name} ended on ${day(f.periodEnd)}. New orders and billing are locked. Nothing has been deleted: renew and you continue where you stopped.`;
  }

  const rows: [string, string][] = [
    ["Restaurant", name],
    ["Plan", f.planName],
    [f.daysLeft >= 0 ? "Ends on" : "Ended on", day(f.periodEnd)],
    ["Status", status],
    ...(f.amountDuePaise ? ([[platformGstin() ? "Amount to renew (with GST)" : "Amount to renew", formatINR(f.amountDuePaise)]] as [string, string][]) : []),
  ];
  const how = "To renew, sign in as the owner, open Subscription and press Renew. You can pay by UPI, card or net banking.";
  const help = `Need help? Write to ${brand.contact.supportEmail} or call ${brand.contact.phone}.`;

  const text = [lead, "", ...rows.map(([k, v]) => `${k}: ${v}`), "", how, f.renewUrl, "", help].join("\n");
  const html = `<!doctype html><html><body style="margin:0;padding:24px;background:#f5f5f6;font-family:Arial,sans-serif;color:#1c1f26">
<table role="presentation" width="100%" style="max-width:560px;margin:0 auto;background:#fff;border-radius:12px;padding:28px">
<tr><td><h1 style="font-size:20px;margin:0 0 12px">${escapeHtml(subject)}</h1>
<p style="font-size:15px;line-height:1.55;margin:0 0 18px">${escapeHtml(lead)}</p>
<table role="presentation" width="100%" style="font-size:14px;border-collapse:collapse;margin-bottom:20px">
${rows.map(([k, v]) => `<tr><td style="padding:7px 0;color:#5d6270">${escapeHtml(k)}</td><td style="padding:7px 0;text-align:right"><b>${escapeHtml(v)}</b></td></tr>`).join("\n")}
</table>
<p style="margin:0 0 18px"><a href="${escapeHtml(f.renewUrl)}" style="display:inline-block;background:${brand.colors.primary};color:#fff;text-decoration:none;font-weight:bold;padding:12px 22px;border-radius:10px">Renew subscription</a></p>
<p style="font-size:13px;line-height:1.5;color:#5d6270;margin:0">${escapeHtml(how)}<br>${escapeHtml(help)}</p>
</td></tr></table></body></html>`;

  return { subject, text, html, inApp: lead };
}
