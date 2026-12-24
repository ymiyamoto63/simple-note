import { describe, expect, it } from "vitest";
import { dayOff, holidayName } from "../src/features/tasks/domain/holiday";

/** 内閣府「国民の祝日」の一覧と同じになること */
const YEARS: Record<number, string> = {
  2026: "1/1 1/12 2/11 2/23 3/20 4/29 5/3 5/4 5/5 5/6 7/20 8/11 9/21 9/22 9/23 10/12 11/3 11/23",
  2027: "1/1 1/11 2/11 2/23 3/21 3/22 4/29 5/3 5/4 5/5 7/19 8/11 9/20 9/23 10/11 11/3 11/23",
};
describe("祝日", () => {
  it.each(Object.entries(YEARS))("%s年", (year, want) => {
    const got: string[] = [];
    for (let d = new Date(+year, 0, 1); d.getFullYear() === +year; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) if (holidayName(d)) got.push(`${d.getMonth() + 1}/${d.getDate()}`);
    expect(got.join(" ")).toBe(want);
  });
  it("休みの理由", () => {
    expect(holidayName(new Date(2026, 4, 6))).toBe("振替休日");
    expect(holidayName(new Date(2026, 8, 22))).toBe("国民の休日");
    expect(dayOff(new Date(2026, 11, 29))).toBe("年末年始");
    expect(dayOff(new Date(2027, 0, 1))).toBe("元日");
    expect(dayOff(new Date(2026, 11, 26))).toBe("土日");
    expect(dayOff(new Date(2026, 11, 28))).toBeNull();
  });
});
