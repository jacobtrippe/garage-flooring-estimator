import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { Resend } from 'resend';
import { requireAuth } from "@/lib/requireAuth";

const resend = process.env.RESEND_API_KEY ? new Resend(process.env.RESEND_API_KEY) : null;

function toE164(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  return digits.length === 10 ? `+1${digits}` : `+${digits}`;
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const authError = await requireAuth();
  if (authError) return authError;
  try {
    const { id } = await params;

    // Parse optional body for delivery method override
    let deliveryMethod = 'email';
    let phone = '';
    try {
      const text = await request.text();
      if (text) {
        const body = JSON.parse(text);
        deliveryMethod = body.deliveryMethod || 'email';
        phone = body.phone || '';
      }
    } catch {
      // No body — default to email
    }

    const estimate = await prisma.estimate.findUnique({
      where: { id },
      include: { customer: true, items: { select: { price: true } } },
    });

    if (!estimate) {
      return NextResponse.json({ error: 'Estimate not found' }, { status: 404 });
    }

    if (!estimate.customer) {
      return NextResponse.json({ error: 'No customer found' }, { status: 400 });
    }

    const emailTotal = estimate.items.reduce((sum, i) => sum + i.price, 0);

    // ── SMS delivery ───────────────────────────────────────────────────────
    if (deliveryMethod === 'sms') {
      const accountSid = process.env.TWILIO_ACCOUNT_SID;
      const authToken = process.env.TWILIO_AUTH_TOKEN;
      const fromNumber = process.env.TWILIO_PHONE_NUMBER;

      if (!phone) {
        return NextResponse.json({ error: 'Phone number required for SMS delivery' }, { status: 400 });
      }

      if (!accountSid || !authToken || !fromNumber) {
        return NextResponse.json({ error: 'SMS service not configured' }, { status: 500 });
      }

      const firstName = estimate.customer.name.split(' ')[0];
      const toPhone = toE164(phone);
      const smsBody = `Hi ${firstName}, your estimate from Platinum Installs is ready. Total: $${emailTotal.toFixed(2)}. Give us a call at (214) 813-7474 with any questions.`;

      const twilioRes = await fetch(
        `https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Messages.json`,
        {
          method: 'POST',
          headers: {
            Authorization: `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString('base64')}`,
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: new URLSearchParams({ From: fromNumber, To: toPhone, Body: smsBody }).toString(),
        }
      );

      if (!twilioRes.ok) {
        const err = await twilioRes.text();
        console.error('Twilio SMS error:', err);
        return NextResponse.json({ error: 'Failed to send SMS', details: err }, { status: 500 });
      }

      return NextResponse.json({ success: true, message: 'SMS sent successfully' });
    }

    // ── Email delivery (default) ───────────────────────────────────────────
    if (!estimate.estimatePdfUrl && !estimate.agreementPdfUrl && !estimate.pdfUrl) {
      return NextResponse.json({ error: 'PDF not ready' }, { status: 400 });
    }

    if (!resend) {
      return NextResponse.json(
        { error: 'Email service not configured. Please set RESEND_API_KEY.' },
        { status: 500 }
      );
    }

    const attachments: Array<{ filename: string; content: Buffer }> = [];

    if (estimate.estimatePdfUrl) {
      try {
        const estimateRes = await fetch(estimate.estimatePdfUrl);
        if (estimateRes.ok) {
          attachments.push({
            filename: `Estimate-${estimate.id.slice(-8)}.pdf`,
            content: Buffer.from(await estimateRes.arrayBuffer()),
          });
        }
      } catch (err) {
        console.error('Failed to fetch estimate PDF:', err);
      }
    }

    if (estimate.agreementPdfUrl) {
      try {
        const agreementRes = await fetch(estimate.agreementPdfUrl);
        if (agreementRes.ok) {
          attachments.push({
            filename: `ServiceAgreement-${estimate.id.slice(-8)}.pdf`,
            content: Buffer.from(await agreementRes.arrayBuffer()),
          });
        }
      } catch (err) {
        console.error('Failed to fetch agreement PDF:', err);
      }
    }

    if (attachments.length === 0 && estimate.pdfUrl) {
      try {
        const fallbackRes = await fetch(estimate.pdfUrl);
        if (fallbackRes.ok) {
          attachments.push({
            filename: `Estimate-${estimate.id.slice(-8)}.pdf`,
            content: Buffer.from(await fallbackRes.arrayBuffer()),
          });
        }
      } catch (err) {
        console.error('Failed to fetch fallback PDF:', err);
      }
    }

    if (attachments.length === 0) {
      return NextResponse.json({ error: 'No PDFs available to send' }, { status: 400 });
    }

    const { error: emailError } = await resend.emails.send({
      from: 'Platinum Installs <noreply@platinuminstallstx.com>',
      replyTo: 'jtplatinstalls@gmail.com',
      to: estimate.customer.email,
      subject: estimate.quoteType === 'commercial'
        ? `Your Commercial Coating Proposal #${estimate.id.slice(-8).toUpperCase()}`
        : `Your Estimate & Service Agreement #${estimate.id.slice(-8).toUpperCase()}`,
      html: `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
          <h2>Hi ${estimate.customer.name},</h2>
          <p>${estimate.quoteType === 'commercial'
            ? 'Please find your commercial concrete coating proposal attached.'
            : 'Your estimate and service agreement are ready! Both documents are attached to this email.'
          }</p>
          <div style="background-color: #f5f5f5; padding: 20px; border-radius: 8px; margin: 20px 0;">
            <p style="margin: 0; font-size: 14px; color: #666;">Total Amount</p>
            <p style="margin: 10px 0 0 0; font-size: 32px; font-weight: bold; color: #2f2f30;">$${emailTotal.toFixed(2)}</p>
          </div>
          <div style="margin: 20px 0; padding: 15px; background-color: #e8f4f8; border-left: 4px solid #0066cc; border-radius: 4px;">
            <p style="margin: 0; font-size: 14px; color: #003366; font-weight: bold;">Documents included:</p>
            <ul style="margin: 8px 0 0 20px; color: #003366; font-size: 14px;">
              <li>Estimate</li>
              <li>Service Agreement</li>
            </ul>
          </div>
          <p style="margin-top: 20px; font-size: 14px; color: #666;">Please review both documents and contact us if you have any questions.</p>
          <p style="margin-top: 30px; font-size: 14px; color: #666;">Thank you for choosing Platinum Installs!</p>
        </div>
      `,
      attachments,
    });

    if (emailError) {
      console.error('Email send error:', emailError);
      return NextResponse.json({ error: 'Failed to send email', details: emailError }, { status: 500 });
    }

    return NextResponse.json({ success: true, message: 'Email sent successfully' });
  } catch (error) {
    console.error('Send email error:', error);
    return NextResponse.json({ error: 'Failed to send email' }, { status: 500 });
  }
}
