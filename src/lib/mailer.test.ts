import { beforeEach, describe, expect, it, vi } from "vitest";

const { sendMail, createTransport } = vi.hoisted(() => {
  const sendMail = vi.fn();
  return { sendMail, createTransport: vi.fn(() => ({ sendMail })) };
});
vi.mock("nodemailer", () => ({ default: { createTransport } }));

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("SMTP_USER", "sender@example.com");
  vi.stubEnv("SMTP_PASS", "app-password");
  sendMail.mockResolvedValue({});
});

const send = async (...args: Parameters<typeof import("./mailer").sendOtpEmail>) => {
  const { sendOtpEmail } = await import("./mailer");
  await sendOtpEmail(...args);
  return sendMail.mock.calls.at(-1)![0] as { to: string; from: string; subject: string; text: string; html: string };
};

describe("sendOtpEmail", () => {
  it("sends the code to the address, from the configured sender", async () => {
    const mail = await send("learner@example.com", "123456", "Learner");
    expect(mail.to).toBe("learner@example.com");
    expect(mail.from).toBe("sender@example.com");
    expect(mail.subject).toBe("123456 is your The Dreamers verification code");
    expect(mail.text).toContain("Your verification code is 123456.");
    expect(mail.html).toContain(">123456<");
  });

  it("never lets a name typed at sign-up become markup in the email", async () => {
    const mail = await send("learner@example.com", "123456", '<img src=x onerror="alert(1)">');
    expect(mail.html).not.toContain("<img src=x");
    expect(mail.html).toContain("Hi &lt;img src=x onerror=&quot;alert(1)&quot;&gt;,");
  });

  it("keeps the greeting on one line and only digits in the code", async () => {
    const mail = await send("learner@example.com", "12<b>34", "Line\r\nBreak");
    expect(mail.text.split("\n")[0]).toBe("Hi Line Break,");
    expect(mail.subject).toBe("1234 is your The Dreamers verification code");
  });

  it("refuses to send without SMTP credentials", async () => {
    vi.stubEnv("SMTP_PASS", "");
    const { sendOtpEmail } = await import("./mailer");
    await expect(sendOtpEmail("learner@example.com", "123456")).rejects.toThrow("SMTP_USER / SMTP_PASS not configured");
  });
});
