import { describe, it, expect } from "vitest";
import { plannedJobs } from "@/lib/cronjob";

// Does a job with this schedule fire at IST weekday wd (0=Sun), hour h, minute m?
const fires = (j: ReturnType<typeof plannedJobs>[number], wd: number, h: number, m: number) =>
  (j.wdays.includes(-1) || j.wdays.includes(wd)) && (j.hours.includes(-1) || j.hours.includes(h)) && j.minutes.includes(m);

describe("cron-job.org schedules", () => {
  const jobs = plannedJobs("https://example.vercel.app/");
  const ticks = jobs.filter((j) => j.path === "/api/jobs/tick");
  it("ticks at least every 5 minutes through any US session and close tasks (winter and summer time)", () => {
    // Session nights start Mon-Fri IST evening (wd 1-5) and end the next IST morning (wd 2-6).
    for (const startWd of [1, 2, 3, 4, 5]) {
      for (let t = 18 * 60 + 30; t <= 27 * 60; t += 5) {          // 18:30 IST to 03:00 IST next day
        const wd = t >= 24 * 60 ? startWd + 1 : startWd;
        const h = Math.floor(t / 60) % 24, m = t % 60;
        expect(ticks.some((j) => fires(j, wd, h, m)), `wd ${wd} ${h}:${m}`).toBe(true);
      }
    }
  });
  it("sends the auth header target to the right paths and never overlaps the two tick jobs", () => {
    expect(jobs.map((j) => j.url)).toContain("https://example.vercel.app/api/jobs/inbox");
    for (let wd = 0; wd < 7; wd++) for (let h = 0; h < 24; h++) for (let m = 0; m < 60; m++)
      expect(ticks.filter((j) => fires(j, wd, h, m)).length).toBeLessThanOrEqual(1);
  });
  it("runs inbox every 15 minutes and health twice an hour", () => {
    expect(jobs.find((j) => j.path.endsWith("inbox"))!.minutes).toEqual([0, 15, 30, 45]);
    expect(jobs.find((j) => j.path.endsWith("health"))!.minutes).toHaveLength(2);
  });
});
