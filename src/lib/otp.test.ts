import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { sendOtpEmail } = vi.hoisted(() => ({ sendOtpEmail: vi.fn() }));
vi.mock("@/lib/mailer", () => ({ sendOtpEmail }));

import { checkOtp, issueOtp } from "./otp";

const NOW = Date.UTC(2026, 11, 7, 10, 0, 0);
const MIN = 60_000;

function account(over: Partial<Parameters<typeof issueOtp>[0]> = {}) {
  return {
    email: "learner@example.com",
    name: "Learner",
    otpHash: "",
    otpExpires: null as Date | null,
    otpSentAt: null as Date | null,
    otpSendCount: 0,
    otpWindowStart: null as Date | null,
    save: vi.fn(async () => undefined),
    ...over,
  };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  sendOtpEmail.mockResolvedValue(undefined);
});
afterEach(() => {
  vi.useRealTimers();
});

describe("issueOtp", () => {
  it("emails a 6-digit code, keeps only its hash, and accepts that code for 10 minutes", async () => {
    const random = vi.spyOn(Math, "random");
    const user = account();
    expect(await issueOtp(user)).toEqual({ ok: true });

    const [to, code, name] = sendOtpEmail.mock.calls[0];
    expect([to, name]).toEqual(["learner@example.com", "Learner"]);
    expect(code).toMatch(/^\d{6}$/);
    expect(user.otpHash).not.toContain(code);
    expect(user.otpExpires?.getTime()).toBe(NOW + 10 * MIN);
    expect(user.otpSendCount).toBe(1);
    expect(user.save).toHaveBeenCalledTimes(1);
    // the code comes from a cryptographic source, never from Math.random
    expect(random).not.toHaveBeenCalled();

    expect(await checkOtp(user, code)).toBe(true);
    expect(await checkOtp(user, code === "123456" ? "654321" : "123456")).toBe(false);
  });

  it("makes a new account wait a minute between codes", async () => {
    const user = account({ otpSentAt: new Date(NOW - 30_000) });
    expect(await issueOtp(user)).toEqual({ ok: false, status: 429, error: "Please wait 30s before requesting another code." });
    expect(sendOtpEmail).not.toHaveBeenCalled();
    expect(user.save).not.toHaveBeenCalled();
  });

  it("sends at most 3 codes in 10 minutes, then starts a fresh window", async () => {
    const busy = account({ otpSendCount: 3, otpWindowStart: new Date(NOW - 5 * MIN), otpSentAt: new Date(NOW - 2 * MIN) });
    expect(await issueOtp(busy)).toMatchObject({ ok: false, status: 429 });

    const later = account({ otpSendCount: 3, otpWindowStart: new Date(NOW - 11 * MIN), otpSentAt: new Date(NOW - 2 * MIN) });
    expect(await issueOtp(later)).toEqual({ ok: true });
    expect(later.otpSendCount).toBe(1);
  });

  it("reports a failed email as 502", async () => {
    sendOtpEmail.mockRejectedValue(new Error("SMTP down"));
    expect(await issueOtp(account())).toMatchObject({ ok: false, status: 502 });
  });
});

describe("checkOtp", () => {
  it("refuses an expired code, and an account without one", async () => {
    const user = account();
    await issueOtp(user);
    const code = sendOtpEmail.mock.calls[0][1];
    vi.setSystemTime(NOW + 10 * MIN + 1);
    expect(await checkOtp(user, code)).toBe(false);
    expect(await checkOtp({ otpHash: "", otpExpires: null }, code)).toBe(false);
  });
});
