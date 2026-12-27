import nodemailer from 'nodemailer';
import { config } from './config.js';
import { html } from './views.js';

const transport = config.smtpUrl
  ? nodemailer.createTransport(config.smtpUrl, { connectionTimeout: 15_000, greetingTimeout: 15_000, socketTimeout: 30_000 })
  : null;

export const mailer = {
  async deliver(message) {
    if (transport) return transport.sendMail(message);
    // No mail service configured: print the email so links can be opened while developing.
    console.log(`\n--- Email to ${message.to} (not sent, SMTP_URL is not set) ---\n${message.subject}\n\n${message.text}\n---\n`);
  },
};

const link = (path, token) => `${config.siteUrl}${path}?token=${token}`;

// The recipient may not be the person who typed the address, so these emails
// contain nothing that person wrote (such as their display name).
function compose(to, subject, { intro, button, url, outro }) {
  return {
    from: config.mailFrom,
    to,
    subject,
    text: `${intro}\n\n${button}: ${url}\n\n${outro}`,
    html: String(html`<div style="font-family:system-ui,sans-serif;font-size:16px;line-height:1.5;color:#14213d;max-width:480px">
      <p>${intro}</p>
      <p><a href="${url}" style="display:inline-block;background:#1f4bd8;color:#ffffff;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:600">${button}</a></p>
      <p>If the button doesn’t work, open this link:<br>${url}</p>
      <p style="color:#55607a">${outro}</p></div>`),
  };
}

export const verifyEmail = (to, token) =>
  compose(to, `Confirm your email for ${config.siteName}`, {
    intro: `Confirm this email address to start posting and messaging on ${config.siteName}.`,
    button: 'Confirm email',
    url: link('/confirm-email', token),
    outro: 'This link works for 3 days. If you didn’t sign up, you can ignore this email.',
  });

export const resetEmail = (to, token) =>
  compose(to, `Reset your ${config.siteName} password`, {
    intro: `Someone asked to reset the password for your ${config.siteName} account.`,
    button: 'Choose a new password',
    url: link('/reset-password', token),
    outro: 'This link works for 1 hour. If this wasn’t you, ignore this email and your password will stay the same.',
  });
