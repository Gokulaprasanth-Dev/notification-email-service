import nodemailer, { Transporter } from 'nodemailer';
import { EmailJobData } from '@/types/email.types';
import logger from '@/utils/logger';

// ─── Mailer Service ────────────────────────────────────────────────────────
// Wraps Nodemailer. The transporter is created once (singleton) and reused.
// For local development use Ethereal (https://ethereal.email) — it captures
// sent emails without actually delivering them, perfect for testing.

let transporter: Transporter;

// FIX: Escape HTML entities to prevent XSS when user input is injected into
// the email HTML body. A message like "<script>alert(1)</script>" would
// otherwise be rendered by email clients as executable HTML.
function escapeHtml(unsafe: string): string {
  return unsafe
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

// FIX: Validate required SMTP env vars at startup — fail fast with a clear
// error rather than silently creating a transporter that will fail on first send.
function validateSmtpConfig(): void {
  const required = ['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS'];
  const missing = required.filter((key) => !process.env[key]);
  if (missing.length > 0) {
    throw new Error(`Missing required SMTP environment variables: ${missing.join(', ')}`);
  }
}

function getTransporter(): Transporter {
  if (!transporter) {
    validateSmtpConfig();
    transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: parseInt(process.env.SMTP_PORT || '587', 10),
      // For Ethereal, secure should be false (STARTTLS on port 587)
      secure: false,
      auth: {
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS,
      },
    });
    // Log only host/port — never log credentials
    logger.info('Nodemailer transporter created', {
      host: process.env.SMTP_HOST,
      port: process.env.SMTP_PORT,
    });
  }
  return transporter;
}

// ─── Send Email ────────────────────────────────────────────────────────────
// Called by the BullMQ worker for each job. Throws on failure so BullMQ
// can catch the error and trigger the retry mechanism.

export async function sendEmail(data: EmailJobData): Promise<void> {
  const t = getTransporter();

  const info = await t.sendMail({
    from: process.env.SMTP_FROM || '"Notification Service" <no-reply@example.com>',
    to: data.to,
    subject: data.subject,
    text: data.message,
    // FIX: escape user-supplied content before injecting into HTML
    html: `<p>${escapeHtml(data.message)}</p>`,
  });

  // Ethereal provides a preview URL — log it so you can inspect emails during dev
  const previewUrl = nodemailer.getTestMessageUrl(info);
  if (previewUrl) {
    logger.info('Email preview available (Ethereal)', { previewUrl });
  }

  logger.info('Email sent successfully', { to: data.to, messageId: info.messageId });
}
