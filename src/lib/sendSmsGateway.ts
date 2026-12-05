import nodemailer from 'nodemailer';

const GATEWAYS = [
  'tmomail.net',
  'txt.att.net',
  'vtext.com',
  'sms.cricketwireless.net',
  'sms.myboostmobile.com',
];

export async function sendSmsGateway(phone: string, message: string): Promise<void> {
  const user = process.env.GMAIL_USER;
  const pass = process.env.GMAIL_APP_PASSWORD;

  if (!user || !pass) {
    throw new Error('GMAIL_USER or GMAIL_APP_PASSWORD not configured');
  }

  const digits = phone.replace(/\D/g, '');
  if (digits.length < 10) {
    throw new Error('Invalid phone number');
  }

  const transporter = nodemailer.createTransport({
    service: 'gmail',
    auth: { user, pass },
  });

  await Promise.allSettled(
    GATEWAYS.map(gateway =>
      transporter.sendMail({
        from: user,
        to: `${digits}@${gateway}`,
        subject: '',
        text: message,
      })
    )
  );
}
