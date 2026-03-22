// ─── Mock nodemailer at module level ──────────────────────────────────────
// jest.mock() is hoisted before imports by ts-jest, so the mock is in place
// before mailer.service.ts runs and creates its singleton transporter.
jest.mock('nodemailer');

import nodemailer from 'nodemailer';
import { sendEmail } from '@/services/mailer.service';

// ─── Shared mock references ────────────────────────────────────────────────
const mockSendMail = jest.fn();
const mockGetTestMessageUrl = nodemailer.getTestMessageUrl as jest.Mock;

beforeAll(() => {
  // Set SMTP env vars before the singleton is created on first sendEmail() call.
  // FIX: do NOT call jest.resetModules() anywhere in this file.
  // resetModules() clears the module registry, but the static import above still
  // holds the original reference — the singleton would never be re-created and
  // the mock transporter would be lost, causing real SMTP attempts.
  process.env.SMTP_HOST = 'smtp.ethereal.email';
  process.env.SMTP_PORT = '587';
  process.env.SMTP_USER = 'testuser';
  process.env.SMTP_PASS = 'testpass';

  (nodemailer.createTransport as jest.Mock).mockReturnValue({
    sendMail: mockSendMail,
  });
});

afterAll(() => {
  delete process.env.SMTP_HOST;
  delete process.env.SMTP_PORT;
  delete process.env.SMTP_USER;
  delete process.env.SMTP_PASS;
});

beforeEach(() => {
  // FIX: clearAllMocks() resets call history and return values — correct.
  // Never resetModules() here; see explanation in beforeAll above.
  jest.clearAllMocks();
});

const validEmailData = {
  to: 'test@example.com',
  subject: 'Hello',
  message: 'Test message',
};

describe('mailer.service', () => {
  describe('sendEmail — happy path', () => {
    it('calls sendMail with correct to/subject/text fields', async () => {
      mockSendMail.mockResolvedValueOnce({ messageId: 'msg-123' });
      mockGetTestMessageUrl.mockReturnValue(null);

      await sendEmail(validEmailData);

      expect(mockSendMail).toHaveBeenCalledTimes(1);
      const args = mockSendMail.mock.calls[0][0];
      expect(args.to).toBe('test@example.com');
      expect(args.subject).toBe('Hello');
      expect(args.text).toBe('Test message');
    });

    it('wraps message in <p> tag for the html field', async () => {
      mockSendMail.mockResolvedValueOnce({ messageId: 'msg-123' });
      mockGetTestMessageUrl.mockReturnValue(null);

      await sendEmail({ ...validEmailData, message: 'Hello world' });

      expect(mockSendMail.mock.calls[0][0].html).toBe('<p>Hello world</p>');
    });

    it('resolves to undefined on success', async () => {
      mockSendMail.mockResolvedValueOnce({ messageId: 'msg-abc' });
      mockGetTestMessageUrl.mockReturnValue('https://ethereal.email/message/abc');

      await expect(sendEmail(validEmailData)).resolves.toBeUndefined();
    });

    it('throws when sendMail rejects — lets BullMQ trigger retry', async () => {
      mockSendMail.mockRejectedValueOnce(new Error('SMTP connection refused'));

      await expect(sendEmail(validEmailData)).rejects.toThrow('SMTP connection refused');
    });
  });

  describe('HTML escaping (XSS prevention)', () => {
    beforeEach(() => {
      mockSendMail.mockResolvedValue({ messageId: 'x' });
      mockGetTestMessageUrl.mockReturnValue(null);
    });

    it('escapes <script> tags', async () => {
      await sendEmail({ ...validEmailData, message: '<script>alert(1)</script>' });
      const { html } = mockSendMail.mock.calls[0][0];
      expect(html).not.toContain('<script>');
      expect(html).toContain('&lt;script&gt;');
    });

    it('escapes & characters', async () => {
      await sendEmail({ ...validEmailData, message: 'Foo & Bar' });
      expect(mockSendMail.mock.calls[0][0].html).toContain('Foo &amp; Bar');
    });

    it('escapes double quotes', async () => {
      await sendEmail({ ...validEmailData, message: 'Say "hello"' });
      const { html } = mockSendMail.mock.calls[0][0];
      expect(html).toContain('&quot;');
      expect(html).not.toContain('"hello"');
    });

    it('escapes single quotes', async () => {
      await sendEmail({ ...validEmailData, message: "it's fine" });
      expect(mockSendMail.mock.calls[0][0].html).toContain('&#039;');
    });

    it('escapes > characters', async () => {
      await sendEmail({ ...validEmailData, message: '2 > 1' });
      expect(mockSendMail.mock.calls[0][0].html).toContain('2 &gt; 1');
    });

    it('passes plain text through unchanged (no double-escaping)', async () => {
      const safe = 'Welcome to the platform! Check your dashboard.';
      await sendEmail({ ...validEmailData, message: safe });
      expect(mockSendMail.mock.calls[0][0].html).toBe(`<p>${safe}</p>`);
    });

    it('escapes all five special chars in one message', async () => {
      await sendEmail({ ...validEmailData, message: '<b>it\'s "5 & 3 > 2"</b>' });
      const { html } = mockSendMail.mock.calls[0][0];
      expect(html).not.toMatch(/<b>/);
      expect(html).toContain('&lt;b&gt;');
      expect(html).toContain('&#039;');
      expect(html).toContain('&quot;');
      expect(html).toContain('&amp;');
      expect(html).toContain('&gt;');
    });
  });
});
