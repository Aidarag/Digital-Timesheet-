// Vercel Serverless Function: Send Timesheet PDF Email via Resend
module.exports = async function handler(req, res) {
  // CORS configuration
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') {
    res.statusCode = 200;
    return res.end();
  }

  if (req.method !== 'POST') {
    res.statusCode = 405;
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify({ success: false, error: 'Method Not Allowed' }));
  }

  try {
    // Parse body if not parsed already by serverless environment
    let body = req.body;
    if (typeof body === 'string') {
      try {
        body = JSON.parse(body);
      } catch (e) {
        res.statusCode = 400;
        res.setHeader('Content-Type', 'application/json');
        return res.end(JSON.stringify({ success: false, error: 'Invalid JSON body' }));
      }
    } else if (!body && typeof req.on === 'function') {
      // Stream buffer fallback
      const buffers = [];
      for await (const chunk of req) {
        buffers.push(chunk);
      }
      const data = Buffer.concat(buffers).toString();
      try {
        body = JSON.parse(data);
      } catch (e) {
        res.statusCode = 400;
        res.setHeader('Content-Type', 'application/json');
        return res.end(JSON.stringify({ success: false, error: 'Invalid JSON payload' }));
      }
    }

    const {
      to = 'bdavis1@livingstone.edu',
      cc,
      tutorName = 'Student Tutor',
      tutorEmail,
      tutorId = 'N/A',
      position = 'Tutor',
      dept = 'Success Center',
      periodDisplay = '',
      totalHours = 0,
      subject,
      html,
      text,
      pdfBase64,
      pdfFilename = 'Timesheet.pdf'
    } = body || {};

    if (!pdfBase64) {
      res.statusCode = 400;
      res.setHeader('Content-Type', 'application/json');
      return res.end(JSON.stringify({ success: false, error: 'Missing PDF attachment data (pdfBase64 is required).' }));
    }

    if (!tutorEmail) {
      res.statusCode = 400;
      res.setHeader('Content-Type', 'application/json');
      return res.end(JSON.stringify({ success: false, error: 'Tutor Email is required to CC the submission.' }));
    }

    // Clean base64 string if data URL prefix exists
    const cleanBase64 = pdfBase64.includes(',') ? pdfBase64.split(',')[1] : pdfBase64;

    const apiKey = process.env.RESEND_API_KEY;
    const isDemoMode = process.env.DEMO_MODE === 'true';

    // If API key is missing
    if (!apiKey) {
      if (isDemoMode) {
        // Simulated success for test environments
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json');
        return res.end(JSON.stringify({
          success: true,
          id: 'demo_' + Date.now(),
          isDemo: true,
          recipient: to,
          cc: cc || tutorEmail,
          filename: pdfFilename,
          timestamp: new Date().toISOString()
        }));
      }

      res.statusCode = 400;
      res.setHeader('Content-Type', 'application/json');
      return res.end(JSON.stringify({
        success: false,
        missingKey: true,
        error: 'RESEND_API_KEY is not configured in Vercel Environment Variables. Please add your Resend API key to send live emails.'
      }));
    }

    // Default sender
    const fromAddress = process.env.RESEND_FROM_EMAIL || 'Success Center Timesheets <onboarding@resend.dev>';
    const emailSubject = subject || `[Timesheet Submission] ${tutorName} (${tutorEmail}) - Tutor (${periodDisplay})`;

    // Default short HTML template if not provided
    const emailHtml = html || `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; color: #1e293b; line-height: 1.5; padding: 24px; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px;">
        <h2 style="color: #002060; margin-top: 0; border-bottom: 2px solid #4f46e5; padding-bottom: 12px;">Livingstone College &bull; Success Center</h2>
        <p>Hello Mr. Davis,</p>
        <p>Please find attached my official completed and signed monthly timesheet for the reporting period <strong>${periodDisplay}</strong>.</p>
        <div style="background: #f8fafc; border-left: 4px solid #4f46e5; padding: 12px 16px; margin: 16px 0; border-radius: 6px;">
          <p style="margin: 2px 0;"><strong>Tutor:</strong> ${tutorName} (ID: ${tutorId})</p>
          <p style="margin: 2px 0;"><strong>Department:</strong> ${dept} &bull; <strong>Position:</strong> ${position}</p>
          <p style="margin: 2px 0;"><strong>Reporting Period:</strong> ${periodDisplay}</p>
          <p style="margin: 4px 0 0 0;"><strong>Total Hours Logged:</strong> <span style="font-size: 16px; color: #4f46e5; font-weight: bold;">${parseFloat(totalHours).toFixed(1)} Hours</span></p>
        </div>
        <p style="font-size: 13px; color: #64748b;">The complete official timesheet document with all daily shift records, student sessions, and digital signatures is attached as a PDF: <strong>${pdfFilename}</strong>.</p>
        <p style="margin-top: 24px;">Thank you,<br><strong>${tutorName}</strong><br><span style="color: #64748b; font-size: 12px;">${tutorEmail}</span></p>
      </div>
    `;

    const emailText = text || `
Hello Mr. Davis,

Please find attached my official completed and signed timesheet for the reporting period ${periodDisplay}.

Tutor: ${tutorName} (ID: ${tutorId})
Position: ${position} | Department: ${dept}
Reporting Period: ${periodDisplay}
Total Hours Logged: ${parseFloat(totalHours).toFixed(1)} Hours

The official multi-page timesheet is attached as a PDF: ${pdfFilename}.

Thank you,
${tutorName}
${tutorEmail}
    `.trim();

    const resendPayload = {
      from: fromAddress,
      to: [to],
      cc: (cc || tutorEmail) ? [cc || tutorEmail] : [],
      reply_to: tutorEmail,
      subject: emailSubject,
      html: emailHtml,
      text: emailText,
      attachments: [
        {
          filename: pdfFilename,
          content: cleanBase64
        }
      ]
    };

    const resendRes = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(resendPayload)
    });

    const resendData = await resendRes.json();

    if (!resendRes.ok) {
      res.statusCode = resendRes.status || 400;
      res.setHeader('Content-Type', 'application/json');
      return res.end(JSON.stringify({
        success: false,
        error: resendData.message || resendData.error || 'Failed to send email via Resend API'
      }));
    }

    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify({
      success: true,
      id: resendData.id,
      recipient: to,
      cc: cc || tutorEmail,
      filename: pdfFilename,
      timestamp: new Date().toISOString()
    }));

  } catch (err) {
    console.error('Server error sending timesheet:', err);
    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify({ success: false, error: err.message || 'Internal Server Error' }));
  }
};
