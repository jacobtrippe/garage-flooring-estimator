const GATEWAYS = [
  'tmomail.net',
  'txt.att.net',
  'vtext.com',
  'sms.cricketwireless.net',
  'sms.myboostmobile.com',
];

async function getGmailAccessToken(): Promise<string> {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: process.env.GMAIL_CLIENT_ID!,
      client_secret: process.env.GMAIL_CLIENT_SECRET!,
      refresh_token: process.env.GMAIL_REFRESH_TOKEN!,
      grant_type: 'refresh_token',
    }),
  });
  const data = await res.json();
  if (!data.access_token) throw new Error('Failed to get Gmail access token: ' + JSON.stringify(data));
  return data.access_token;
}

const SUPPRESS_HEADERS = [
  'Return-Path: <>',
  'Auto-Submitted: auto-generated',
  'Precedence: bulk',
  'X-Auto-Response-Suppress: OOF, DR, NDR, RN, NRN',
];

function makeRawEmail(from: string, to: string, text: string, pdfBuffer?: Buffer, pdfFilename?: string): string {
  let raw: string;

  if (pdfBuffer && pdfFilename) {
    const boundary = 'boundary' + Math.random().toString(36).substring(2, 10);
    const pdfBase64 = pdfBuffer.toString('base64');
    raw = [
      `From: ${from}`,
      `To: ${to}`,
      'Subject: ',
      ...SUPPRESS_HEADERS,
      'MIME-Version: 1.0',
      `Content-Type: multipart/mixed; boundary="${boundary}"`,
      '',
      `--${boundary}`,
      'Content-Type: text/plain; charset=utf-8',
      '',
      text,
      '',
      `--${boundary}`,
      `Content-Type: application/pdf; name="${pdfFilename}"`,
      'Content-Transfer-Encoding: base64',
      `Content-Disposition: attachment; filename="${pdfFilename}"`,
      '',
      pdfBase64,
      '',
      `--${boundary}--`,
    ].join('\r\n');
  } else {
    raw = [`From: ${from}`, `To: ${to}`, 'Subject: ', ...SUPPRESS_HEADERS, 'Content-Type: text/plain', '', text].join('\r\n');
  }

  return Buffer.from(raw).toString('base64url');
}

async function sendViaGmailApi(accessToken: string, to: string, from: string, text: string, pdfBuffer?: Buffer, pdfFilename?: string): Promise<void> {
  const raw = makeRawEmail(from, to, text, pdfBuffer, pdfFilename);
  await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ raw }),
  });
}

export async function sendSmsGateway(phone: string, message: string, pdfBuffer?: Buffer, pdfFilename?: string): Promise<void> {
  const clientId = process.env.GMAIL_CLIENT_ID;
  const clientSecret = process.env.GMAIL_CLIENT_SECRET;
  const refreshToken = process.env.GMAIL_REFRESH_TOKEN;
  const fromEmail = process.env.GMAIL_USER || 'jtplatinstalls@gmail.com';

  if (!clientId || !clientSecret || !refreshToken) {
    throw new Error('Gmail OAuth credentials not configured');
  }

  const digits = phone.replace(/\D/g, '');
  if (digits.length < 10) throw new Error('Invalid phone number');

  // MMS size limit ~500KB — fall back to text-only if PDF is too large
  const pdf = pdfBuffer && pdfBuffer.length <= 500 * 1024 ? pdfBuffer : undefined;
  const filename = pdf ? pdfFilename : undefined;

  const accessToken = await getGmailAccessToken();

  await Promise.allSettled(
    GATEWAYS.map(gateway =>
      sendViaGmailApi(accessToken, `${digits}@${gateway}`, fromEmail, message, pdf, filename)
    )
  );
}
