import { shiftDay } from "./analytics-dashboard.ts";
import type { HomeRange, HomeReplyTime } from "./home.ts";

export type HomeReplyEvent = {
  message_key: string;
  company_id: string;
  contact_email: string;
  conversation_keys: string[];
  direction: "inbound" | "outbound";
  occurred_at: string;
};

export const unavailableHomeReplyTime: HomeReplyTime = {
  currentHours: null, previousHours: null, currentCount: 0, previousCount: 0, status: "unavailable", trend: [],
};

type BucketedEvent = { event: HomeReplyEvent; timestamp: number; bucket: number };
const dayMs = 86_400_000;
const meanHours = ({ duration, count }: { duration: number; count: number }) => count ? duration / (count * 3_600_000) : null;

/** The first reply closes the pending inbound turn. Only exact saved aliases
 * can connect messages, and both messages must be in the reporting period. */
function replyTime(events: BucketedEvent[], bucketCount: number) {
  const ordered = events.sort((left, right) => left.timestamp - right.timestamp
    || left.event.direction.localeCompare(right.event.direction)
    || left.event.message_key.localeCompare(right.event.message_key));
  const parents = ordered.map((_, index) => index);
  const aliases = new Map<string, number>();
  const root = (index: number) => {
    while (parents[index] !== index) {
      parents[index] = parents[parents[index]];
      index = parents[index];
    }
    return index;
  };
  for (const [index, { event }] of ordered.entries()) {
    for (const key of event.conversation_keys) {
      const scopedKey = `${event.company_id}:${key}`;
      const previous = aliases.get(scopedKey);
      if (previous === undefined) aliases.set(scopedKey, index);
      else parents[root(index)] = root(previous);
    }
  }

  const pending = new Map<number, number>();
  const total = { duration: 0, count: 0 };
  const buckets = Array.from({ length: bucketCount }, () => ({ duration: 0, count: 0 }));
  for (const [index, { event, timestamp, bucket }] of ordered.entries()) {
    const thread = root(index);
    const inbound = pending.get(thread);
    if (event.direction === "inbound") {
      if (inbound === undefined) pending.set(thread, timestamp);
    } else if (inbound !== undefined) {
      if (timestamp > inbound && buckets[bucket]) {
        const duration = timestamp - inbound;
        total.duration += duration;
        total.count++;
        buckets[bucket].duration += duration;
        buckets[bucket].count++;
      }
      pending.delete(thread);
    }
  }
  return { hours: meanHours(total), count: total.count, buckets: buckets.map(meanHours) };
}

export function summarizeHomeReplyTime(
  events: HomeReplyEvent[], range: HomeRange, previousRange: HomeRange, timezone: string, asOf: Date,
): HomeReplyTime {
  const days = (Date.parse(range.to) - Date.parse(range.from)) / dayMs + 1;
  if (!Number.isInteger(days) || days < 1) return unavailableHomeReplyTime;
  const hourly = days === 1;
  const bucketDays = Math.ceil(days / 60);
  const bucketCount = hourly ? 24 : Math.ceil(days / bucketDays);
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" });
  const hour = hourly ? new Intl.DateTimeFormat("en-GB", { timeZone: timezone, hour: "2-digit", hourCycle: "h23" }) : null;
  const now = asOf.getTime();
  const currentStart = Date.parse(range.from), previousStart = Date.parse(previousRange.from);
  const bucket = (timestamp: number, date: string, start: number) => hour ? Number(hour.format(timestamp))
    : Math.floor((Date.parse(date) - start) / dayMs / bucketDays);
  const currentEvents: BucketedEvent[] = [];
  const previousEvents: BucketedEvent[] = [];
  for (const event of events) {
    const timestamp = Date.parse(event.occurred_at);
    if (!Number.isFinite(timestamp) || timestamp > now) continue;
    const date = day.format(timestamp);
    if (date >= range.from && date <= range.to) currentEvents.push({ event, timestamp, bucket: bucket(timestamp, date, currentStart) });
    if (date >= previousRange.from && date <= previousRange.to) previousEvents.push({ event, timestamp, bucket: bucket(timestamp, date, previousStart) });
  }
  const current = replyTime(currentEvents, bucketCount);
  const previous = replyTime(previousEvents, bucketCount);
  const lastHour = hour && range.from === day.format(now) ? Number(hour.format(now)) : 23;
  const label = (start: string, index: number) => hourly ? `${start}T${String(index).padStart(2, "0")}:00:00Z` : shiftDay(start, index * bucketDays);
  const trend = current.buckets.map((value, index) => ({ date: label(range.from, index), previousDate: label(previousRange.from, index),
    current: value, previous: previous.buckets[index], ...(hourly ? { localHour: index, available: index <= lastHour } : {}) }));
  return { status: "available", currentHours: current.hours, previousHours: previous.hours, currentCount: current.count, previousCount: previous.count, trend };
}
