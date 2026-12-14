/**
 * Team emails for new submissions: what each email says, that customer text can't inject HTML, and
 * that sending goes to genietnsupport@gmail.com, never throws, and never runs in tests by accident.
 */
import { NotificationService, adminAlertHtml, adminAlertText } from './NotificationService.js';
import { config } from '../../config/index.js';
import {
  buildBuybackInvoicePdfAttachment,
  customerDoorstepInvoiceEmail,
  customerEnquiryConfirmationEmail,
  customerOrderInvoiceEmail,
  customerPickupConfirmationEmail,
  doorstepCheckAlert,
  doorstepFinalizedInvoiceAdminAlert,
  newBuyOrderAlert,
  newEnquiryAlert,
  newPickupRequestAlert,
  partnerAssignmentEmail,
  partnerCredentialsEmail,
} from './adminAlerts.js';

const booking = {
  _id: '6650c0ffee0000000000abcd',
  requestNumber: 'GENIE-2026-1042',
  customerDetails: { fullName: 'Selva Ganesh', phone: '9845012345', alternatePhone: '9962011122', email: 'selva@example.com' },
  deviceDetails: { brandName: 'Apple', modelName: 'iPhone 15 Pro', storageCapacity: '256GB' },
  indicativeEstimate: { estimatedAmount: 61250 },
  declaredCondition: { summary: [{ title: 'Screen', items: ['No spot', 'Minor scratches'] }, { title: 'Accessories', items: ['Charger'] }] },
  pickupAddress: { street: 'No. 42, North Mada Street', area: 'Anna Nagar', city: 'Chennai', state: 'Tamil Nadu', pincode: '600040' },
  scheduledPickupDate: '2026-11-19',
  preferredTimeWindow: 'Morning (10:00 AM - 01:00 PM)',
  payoutDetails: { method: 'BANK_TRANSFER', accountNumber: '123456789012', ifscCode: 'HDFC0001234', bankName: 'HDFC Bank' },
  photoUrls: ['a.jpg', 'b.jpg'],
  createdAt: new Date('2026-11-16T08:20:00Z'),
};

const field = (alert: any, label: string) => alert.fields.find((f: any) => f.label === label);

describe('admin alert emails', () => {
  it('pickup request: everything the team needs to call the customer and plan the pickup', () => {
    const a = newPickupRequestAlert(booking);
    expect(a.subject).toBe('New pickup request GENIE-2026-1042: Apple iPhone 15 Pro (256GB) · ₹61,250');
    expect(a.replyTo).toBe('selva@example.com');
    expect(field(a, 'Phone')).toEqual({ label: 'Phone', value: '+91 98450 12345', href: 'tel:+919845012345' });
    expect(field(a, 'Alternative phone')).toEqual({ label: 'Alternative phone', value: '+91 99620 11122', href: 'tel:+919962011122' });
    expect(field(a, 'Email').href).toBe('mailto:selva@example.com');
    expect(field(a, 'Condition').value).toBe('Screen: No spot, Minor scratches\nAccessories: Charger');
    expect(field(a, 'Pickup address').value).toBe('No. 42, North Mada Street\nAnna Nagar\nChennai, Tamil Nadu - 600040');
    expect(field(a, 'Pickup date').value).toBe('Thu, 19 Nov 2026 · Morning (10:00 AM - 01:00 PM)');
    // Full bank account numbers never go into an inbox
    expect(field(a, 'Payout').value).toBe('Bank transfer · HDFC Bank, account ending 9012 · IFSC HDFC0001234');
    expect(JSON.stringify(a)).not.toContain('123456789012');
    expect(field(a, 'Photos').value).toBe('2 uploaded');
    expect(field(a, 'Submitted on').value).toBe('16 Nov 2026, 1:50 pm');
    expect(a.link).toEqual({ label: 'Open request in admin', url: 'https://admin.genietn.in/requests/6650c0ffee0000000000abcd' });
  });

  it('pickup request from the app: no summary, UPI, model name that already has the brand', () => {
    const a = newPickupRequestAlert({
      ...booking,
      deviceDetails: { brandName: 'Realme', modelName: 'Realme 12 Pro Plus', storageCapacity: '8GB / 256GB' },
      declaredCondition: {},
      payoutDetails: { method: 'UPI', upiId: 'selva@okhdfcbank' },
      photoUrls: [],
    });
    expect(a.subject).toContain('Realme 12 Pro Plus (8GB / 256GB)');
    expect(field(a, 'Condition').value).toBeUndefined();
    expect(adminAlertText(newPickupRequestAlert({ ...booking, customerDetails: { fullName: 'A', phone: '9845012345' } }))).not.toContain('Alternative phone');
    expect(field(a, 'Payout').value).toBe('UPI · selva@okhdfcbank');
    expect(adminAlertText(a)).not.toContain('Condition:');
    expect(adminAlertText(a)).not.toContain('Photos:');
  });

  it('Buy order and enquiry emails', () => {
    const o = newBuyOrderAlert({
      orderNumber: 'GENIE-982142', invoiceNumber: 'GENIE-INV-849201', customerName: 'Priya', customerPhone: '+91 99620 67890',
      customerEmail: 'priya@example.com', shippingAddress: '15, 2nd Avenue, Chennai - 600040', addressTag: 'Work',
      productName: 'Galaxy S24 Ultra', brand: 'Samsung', storage: '256GB', color: 'Gray', grade: 'EXCELLENT', quantity: 1,
      totalAmount: 84999, paymentMethod: 'Cash on Delivery (COD)',
    });
    expect(o.subject).toBe('New Buy order GENIE-982142: Galaxy S24 Ultra · ₹84,999');
    expect(field(o, 'Phone').value).toBe('+91 99620 67890');
    expect(o.link?.url).toBe('https://admin.genietn.in/invoices');

    const e = newEnquiryAlert({ ticketNumber: 'TKT-2026-105', name: 'Selva', email: 'selva@example.com', subject: 'Pickup time', message: 'Can you come\nafter 5 pm?' });
    expect(e.subject).toBe('New enquiry TKT-2026-105: Pickup time');
    expect(e.replyTo).toBe('selva@example.com');
    expect(field(e, 'Message').value).toBe('Can you come\nafter 5 pm?');
  });

  it('customer text is shown as text, never as HTML', () => {
    const html = adminAlertHtml(newEnquiryAlert({ ticketNumber: 'T-1', name: '<script>alert(1)</script>', email: 'a@b.co', subject: 'x"><img src=x>', message: 'line 1\nline 2' }));
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('&lt;img src=x&gt;');
    expect(html).toContain('line 1<br>line 2');
    expect(html).not.toContain('Phone'); // empty rows are left out
    // Clean production Genie header logo & flat corporate palette are rendered (no AI-style gradients/animations)
    expect(html).toContain('https://genietn.in/genie_emblem.png');
    expect(html).not.toContain('linear-gradient');
    expect(html).toContain('#0F172A');
  });

  describe('Resend delivery & notification emails', () => {
    const env = process.env.NODE_ENV;
    let resendSend: jest.Mock;

    beforeEach(() => {
      resendSend = jest.fn().mockResolvedValue({ data: { id: 're_test_123' }, error: null });
      jest.spyOn(NotificationService, 'isEmailConfigured').mockReturnValue(true);
      jest.spyOn(NotificationService, 'hasAdminWebhookConfigured').mockReturnValue(false);
      jest.spyOn(NotificationService, 'isAdminSmtpConfigured').mockReturnValue(false);
      jest.spyOn(NotificationService as any, 'getResendClient').mockReturnValue({ emails: { send: resendSend } });
    });
    afterEach(() => {
      process.env.NODE_ENV = env;
      jest.restoreAllMocks();
    });

    it('never mails the real inbox from the test suite', async () => {
      expect(await NotificationService.emailAdmins(newPickupRequestAlert(booking))).toBe(false);
      expect(resendSend).not.toHaveBeenCalled();
    });

    it('uses RESEND_API_KEY placeholder detection for isEmailConfigured', () => {
      jest.restoreAllMocks();
      const origKey = config.email.resendApiKey;
      try {
        config.email.resendApiKey = '';
        expect(NotificationService.isEmailConfigured()).toBe(false);
        config.email.resendApiKey = 'dummy';
        expect(NotificationService.isEmailConfigured()).toBe(false);
        config.email.resendApiKey = 're_live_example_key';
        expect(NotificationService.isEmailConfigured()).toBe(true);
      } finally {
        config.email.resendApiKey = origKey;
      }
    });

    it('sends from Genie <noreply@genietn.in> to admin notify emails with Reply going to the customer', async () => {
      process.env.NODE_ENV = 'production';
      expect(await NotificationService.emailAdmins(newPickupRequestAlert(booking))).toBe(true);
      const mail = resendSend.mock.calls[0][0];
      expect(mail.from).toBe('"Genie" <noreply@genietn.in>');
      expect(mail.to).toEqual(['genietnsupportteam@gmail.com']);
      expect(mail.replyTo).toBe('selva@example.com');
      expect(mail.subject).toContain('GENIE-2026-1042');
      expect(mail.html).toContain('Open request in admin');
      expect(mail.text).toContain('Phone: +91 98450 12345');
    });

    it('routes emailAdmins via Apps Script webhook or Nodemailer SMTP without consuming Resend quota, while customer/OTP still use Resend', async () => {
      process.env.NODE_ENV = 'production';
      const webhookSpy = jest.spyOn(NotificationService, 'hasAdminWebhookConfigured').mockReturnValue(true);
      const origUrl = config.email.adminWebhookUrl;
      config.email.adminWebhookUrl = 'https://script.google.com/macros/s/test-deploy/exec';
      const origFetch = global.fetch;
      const fetchMock = jest.fn().mockResolvedValue({ ok: true, text: async () => JSON.stringify({ ok: true }) });
      global.fetch = fetchMock as any;

      try {
        expect(await NotificationService.emailAdmins(newPickupRequestAlert(booking))).toBe(true);
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(resendSend).not.toHaveBeenCalled();
      } finally {
        webhookSpy.mockReturnValue(false);
        config.email.adminWebhookUrl = origUrl;
        global.fetch = origFetch;
      }

      // Nodemailer SMTP route for emailAdmins when webhook is off
      const smtpSpy = jest.spyOn(NotificationService, 'isAdminSmtpConfigured').mockReturnValue(true);
      const sendMail = jest.fn().mockResolvedValue({});
      jest.spyOn(NotificationService as any, 'getMailTransporter').mockReturnValue({ sendMail });
      try {
        expect(await NotificationService.emailAdmins(newPickupRequestAlert(booking))).toBe(true);
        expect(sendMail).toHaveBeenCalledTimes(1);
        expect(resendSend).not.toHaveBeenCalled();
      } finally {
        smtpSpy.mockReturnValue(false);
      }

      // Customer emails always stay on Resend
      expect(await NotificationService.emailCustomer('selva@example.com', customerPickupConfirmationEmail(booking))).toBe(true);
      expect(resendSend).toHaveBeenCalledTimes(1);
    });

    it('emailCustomer sends confirmation/invoice to customer email and skips invalid addresses', async () => {
      process.env.NODE_ENV = 'production';
      expect(await NotificationService.emailCustomer('', customerPickupConfirmationEmail(booking))).toBe(false);
      expect(await NotificationService.emailCustomer('not-an-email', customerPickupConfirmationEmail(booking))).toBe(false);
      expect(resendSend).not.toHaveBeenCalled();

      expect(await NotificationService.emailCustomer('selva@example.com', customerPickupConfirmationEmail(booking))).toBe(true);
      const mail = resendSend.mock.calls[0][0];
      expect(mail.from).toBe('"Genie" <noreply@genietn.in>');
      expect(mail.to).toEqual(['selva@example.com']);
      expect(mail.replyTo).toBe('genietnsupportteam@gmail.com');
      expect(mail.subject).toContain('GENIE-2026-1042');
      expect(mail.html).toContain('Hi Selva Ganesh');
      expect(mail.html).toContain('https://genietn.in/genie_emblem.png');
      expect(mail.html).toContain('https://genietn.in/track?id=GENIE-2026-1042');
      expect(mail.html).not.toContain('admin.genietn.in');
      expect(mail.text).toContain('genietnsupportteam@gmail.com');

      // Defensive guarantee: even if a customer/partner mail mistakenly had an admin link, it is stripped
      const poisoned = { ...customerPickupConfirmationEmail(booking), link: { label: 'Open request in admin', url: 'https://admin.genietn.in/requests/123' } };
      await NotificationService.emailCustomer('selva@example.com', poisoned);
      const safeSent = resendSend.mock.calls[1][0];
      expect(safeSent.html).not.toContain('admin.genietn.in');
      expect(safeSent.text).not.toContain('admin.genietn.in');
    });

    it('emailPartner emails real addresses and skips blank, invalid or seeded @revoo.com placeholders', async () => {
      process.env.NODE_ENV = 'production';
      const mail = partnerAssignmentEmail(
        { fullName: 'Karthik Raja', employeeCode: 'GENIE-TN-010' },
        booking,
        { scheduledDate: new Date('2026-11-18T10:00:00Z'), timeSlot: 'Morning (10 AM - 1 PM)', notes: 'Call before arriving' }
      );
      expect(await NotificationService.emailPartner('', mail)).toBe(false);
      expect(await NotificationService.emailPartner('not-an-email', mail)).toBe(false);
      expect(await NotificationService.emailPartner('karthik.raja@revoo.com', mail)).toBe(false);
      expect(resendSend).not.toHaveBeenCalled();

      expect(await NotificationService.emailPartner('karthik@genietn.in', mail)).toBe(true);
      const sent = resendSend.mock.calls[0][0];
      expect(sent.to).toEqual(['karthik@genietn.in']);
      expect(sent.subject).toContain('GENIE-2026-1042');
      expect(sent.text).toContain('Partner check code: GENIE-2026-1042');
      expect(sent.text).toContain('Partner ID: GENIE-TN-010');
      expect(sent.html).toContain('Hi Karthik Raja');
      expect(sent.html).toContain('https://genietn.in/partner?r=GENIE-2026-1042');
      expect(sent.html).not.toContain('admin.genietn.in');
      expect(sent.text).not.toContain('admin.genietn.in');
    });

    it('Resend SDK errors and network exceptions are logged, never thrown', async () => {
      process.env.NODE_ENV = 'production';
      const log = jest.spyOn(console, 'error').mockImplementation(() => undefined);

      resendSend.mockResolvedValueOnce({ data: null, error: { message: 'Invalid domain', name: 'validation_error' } });
      await expect(
        NotificationService.emailAdmins(newEnquiryAlert({ ticketNumber: 'T', name: 'n', email: 'e@x.co', subject: 's', message: 'm' }))
      ).resolves.toBe(false);

      resendSend.mockRejectedValueOnce(new Error('Network timeout'));
      await expect(
        NotificationService.emailCustomer('selva@example.com', customerPickupConfirmationEmail(booking))
      ).resolves.toBe(false);

      expect(log).toHaveBeenCalledTimes(2);
    });

    it('sendOtp sends HTML OTP email via Resend and handles Resend delivery failure safely', async () => {
      const result = await NotificationService.sendOtp('imselva1512@gmail.com', 'EMAIL', '482913', 5);
      expect(result).toEqual({
        success: true,
        delivered: true,
        message: "We've sent a 6-digit code to imselva1512@gmail.com.",
      });
      const mail = resendSend.mock.calls[0][0];
      expect(mail.from).toBe('"Genie" <noreply@genietn.in>');
      expect(mail.to).toEqual(['imselva1512@gmail.com']);
      expect(mail.subject).toBe('482913 is your Genie sign-in code');
      expect(mail.html).toContain('SIGN-IN CODE');

      // Production / deployed failure returns delivered: false and success: false without throwing
      const origProd = config.isProduction;
      const origDeployed = config.isDeployed;
      config.isProduction = true;
      config.isDeployed = true;
      const log = jest.spyOn(console, 'error').mockImplementation(() => undefined);
      resendSend.mockResolvedValueOnce({ data: null, error: { message: 'Rate limit exceeded', name: 'rate_limit_exceeded' } });
      try {
        const failed = await NotificationService.sendOtp('imselva1512@gmail.com', 'EMAIL', '482913', 5);
        expect(failed.success).toBe(false);
        expect(failed.delivered).toBe(false);
        expect(log).toHaveBeenCalled();
      } finally {
        config.isProduction = origProd;
        config.isDeployed = origDeployed;
      }
    });

    it('partner credentials email formats both welcome PIN and PIN reset notices cleanly for Resend', async () => {
      process.env.NODE_ENV = 'production';
      const mail = partnerCredentialsEmail(
        { fullName: 'Selva Ganesh', employeeCode: 'GENIE-TN-106', phone: '9876543210' },
        '482913',
        { isReset: false }
      );
      expect(await NotificationService.emailPartner('imselva1512@gmail.com', mail)).toBe(true);
      const sent = resendSend.mock.calls[0][0];
      expect(sent.from).toBe('"Genie" <noreply@genietn.in>');
      expect(sent.to).toEqual(['imselva1512@gmail.com']);
      expect(sent.text).toContain('6-digit PIN: 482913');
    });
  });

  describe('doorstep check by a pickup partner', () => {
    const check = {
      requestNumber: 'GENIE-2026-1042',
      partnerName: 'Karthik Raja',
      partnerCode: 'GP-101',
      device: { brandName: 'Apple', modelName: 'iPhone 15 Pro', checkedStorage: '256GB' },
      quotedAmount: 41440,
      finalAmount: 10700,
      difference: -30740,
      changes: [
        { component: 'Touch glass: cracked or broken', difference: -19600 },
        { component: 'Touch glass: minor scratches', difference: 3360 },
      ],
      outcome: 'AGREED',
      imei: '352098765432109',
      createdAt: new Date('2026-11-18T11:43:00Z'),
    };

    test('a lower price says who lowered it, by how much and why', () => {
      const alert = doorstepCheckAlert(check, booking);
      expect(alert.subject).toBe('Doorstep check GENIE-2026-1042: price reduced by ₹30,740 by Karthik Raja');
      expect(alert.fields).toEqual(
        expect.arrayContaining([
          { label: 'Partner', value: 'Karthik Raja · GP-101' },
          { label: 'Quoted price', value: '₹41,440' },
          { label: 'Final price', value: '₹10,700' },
          { label: 'What changed', value: 'Touch glass: cracked or broken: −₹19,600\nTouch glass: minor scratches: +₹3,360' },
          { label: 'Result', value: 'Customer agreed to the price' },
          { label: 'Checked on', value: '18 Nov 2026, 5:13 pm' },
        ])
      );
      expect(alert.link?.url).toContain('/requests/6650c0ffee0000000000abcd');
    });

    test('a pickup that did not go ahead gives the reason', () => {
      const alert = doorstepCheckAlert({ ...check, difference: 0, finalAmount: 41440, changes: [], outcome: 'NOT_BUYABLE', notBuyableReason: 'Customer not available' }, booking);
      expect(alert.subject).toContain('price unchanged');
      expect(alert.intro).toContain('did not go ahead');
      expect(alert.fields).toEqual(expect.arrayContaining([{ label: 'Result', value: 'Device could not be bought: Customer not available' }]));
    });

    test('finalized partner sale generates invoice emails for both team and customer', () => {
      const adminInvoice = doorstepFinalizedInvoiceAdminAlert(check, booking);
      expect(adminInvoice.subject).toBe('Deal closed by partner GENIE-INV-2026-1042 (GENIE-2026-1042): Apple iPhone 15 Pro · ₹10,700');
      expect(adminInvoice.replyTo).toBe('selva@example.com');
      expect(field(adminInvoice, 'Invoice number')?.value).toBe('GENIE-INV-2026-1042');
      expect(field(adminInvoice, 'Finalized amount')?.value).toBe('₹10,700');

      const buyerInvoice = customerDoorstepInvoiceEmail(check, booking);
      expect(buyerInvoice.greeting).toBe('Hi Selva Ganesh,');
      expect(buyerInvoice.subject).toBe('Your Genie invoice GENIE-INV-2026-1042 (GENIE-2026-1042): Apple iPhone 15 Pro · ₹10,700');
      expect(field(buyerInvoice, 'Finalized payout amount')?.value).toBe('₹10,700');
      expect(field(buyerInvoice, 'Need help? Support')?.value).toBe('genietnsupportteam@gmail.com');

      const enquiryAck = customerEnquiryConfirmationEmail({
        ticketNumber: 'TKT-2026-105',
        name: 'Selva',
        subject: 'Pickup time',
        message: 'After 5 pm',
      });
      expect(enquiryAck.subject).toBe('We received your enquiry TKT-2026-105: Pickup time');

      const buyInvoice = customerOrderInvoiceEmail({
        orderNumber: 'GENIE-982142',
        invoiceNumber: 'GENIE-INV-849201',
        customerName: 'Priya',
        productName: 'Galaxy S24 Ultra',
        quantity: 1,
        unitPrice: 84999,
        totalAmount: 84999,
        paymentMethod: 'Cash on Delivery (COD)',
        shippingAddress: 'Anna Nagar, Chennai',
      });
      expect(buyInvoice.subject).toBe('Order invoice GENIE-INV-849201 (GENIE-982142): Galaxy S24 Ultra · ₹84,999');
    });

    test('partner assignment email contains booking details, partner check code, partner code and portal link', () => {
      const assignment = partnerAssignmentEmail(
        { fullName: 'Karthik Raja', employeeCode: 'GENIE-TN-010' },
        booking,
        {
          scheduledDate: '2026-11-27',
          timeSlot: 'Morning (10 AM - 1 PM)',
          notes: 'Verify charger in box',
          assignedBy: 'Ops Admin',
        }
      );
      expect(assignment.greeting).toBe('Hi Karthik Raja,');
      expect(assignment.subject).toBe('Pickup assigned GENIE-2026-1042: Apple iPhone 15 Pro (256GB) · ₹61,250');
      expect(field(assignment, 'Partner check code')?.value).toBe('GENIE-2026-1042');
      expect(field(assignment, 'Partner ID')?.value).toBe('GENIE-TN-010');
      expect(field(assignment, 'Customer name')?.value).toBe('Selva Ganesh');
      expect(field(assignment, 'Customer phone')?.value).toBe('+91 98450 12345');
      expect(field(assignment, 'Pickup address')?.value).toContain('No. 42, North Mada Street');
      expect(field(assignment, 'Admin notes')?.value).toBe('Verify charger in box');
      expect(field(assignment, 'Assigned by')?.value).toBe('Ops Admin');
      expect(assignment.link?.url).toBe('https://genietn.in/partner?r=GENIE-2026-1042');
    });

    test('partner credentials email formats both welcome PIN and PIN reset notices', () => {
      const welcome = partnerCredentialsEmail(
        { fullName: 'Karthik Raja', employeeCode: 'GENIE-TN-010', phone: '9876543210' },
        '482913',
        { isReset: false }
      );
      expect(welcome.greeting).toBe('Hi Karthik Raja,');
      expect(welcome.subject).toBe('Welcome to Genie Partner App (GENIE-TN-010)');
      expect(field(welcome, 'Partner ID')?.value).toBe('GENIE-TN-010');
      expect(field(welcome, 'Login phone')?.value).toBe('+91 98765 43210');
      expect(field(welcome, '6-digit PIN')?.value).toBe('482913');
      expect(welcome.link?.url).toBe('https://genietn.in/partner');

      const reset = partnerCredentialsEmail(
        { fullName: 'Karthik Raja', employeeCode: 'GENIE-TN-010', phone: '9876543210' },
        '917364',
        { isReset: true }
      );
      expect(reset.subject).toBe('Your Genie Partner PIN was reset (GENIE-TN-010)');
      expect(field(reset, '6-digit PIN')?.value).toBe('917364');
    });

    test('doorstep finalized admin alert includes entered condition, breakdown, photos and reductions', () => {
      const detailedCheck = {
        ...check,
        checkedCondition: {
          basicQuestions: { isPhoneWorking: true, isTouchscreenWorking: true, isDisplayOriginal: true, hasValidWarranty: false },
          screenDisplayCondition: 'NO_SPOT',
          touchGlassCondition: 'CRACKED_GLASS',
          hardwareFaults: { batteryHealthBelow83: true },
          hasOriginalCharger: true,
        },
        checkedBreakdown: [
          { component: 'Touch glass', description: 'Cracked or broken', adjustment: -19600 },
          { component: 'Battery health', description: 'Below 83%', adjustment: -2500 },
        ],
        photoUrls: ['https://cdn.genie.test/doorstep/1.jpg'],
      };
      const alert = doorstepFinalizedInvoiceAdminAlert(detailedCheck, booking);
      expect(field(alert, 'Partner entered condition')?.value).toContain('Touch glass: Cracked or broken glass');
      expect(field(alert, 'Partner entered condition')?.value).toContain('Battery health < 83%');
      expect(field(alert, 'Checked price breakdown')?.value).toContain('Touch glass (Cracked or broken): −₹19,600');
      expect(field(alert, 'Photos')?.value).toContain('https://cdn.genie.test/doorstep/1.jpg');
    });

    test('generates valid buyback invoice PDF and forwards attachments through email transport', async () => {
      const pdf = await buildBuybackInvoicePdfAttachment(booking, check);
      expect(pdf.filename).toBe('GENIE-INV-2026-1042.pdf');
      expect(pdf.contentType).toBe('application/pdf');
      expect(pdf.content.subarray(0, 5).toString('utf8')).toBe('%PDF-');
      expect(pdf.content.length).toBeGreaterThan(500);

      const env = process.env.NODE_ENV;
      process.env.NODE_ENV = 'production';
      const resendSend = jest.fn().mockResolvedValue({ data: { id: 're_pdf_123' }, error: null });
      jest.spyOn(NotificationService, 'isEmailConfigured').mockReturnValue(true);
      jest.spyOn(NotificationService as any, 'getResendClient').mockReturnValue({ emails: { send: resendSend } });

      try {
        const mail = { ...customerDoorstepInvoiceEmail(check, booking), attachments: [pdf] };
        expect(mail.intro).toContain('Thank you for selling your Apple iPhone 15 Pro');
        expect(mail.intro).toContain('attached as a PDF');
        expect(await NotificationService.emailCustomer('selva@example.com', mail)).toBe(true);
        expect(resendSend.mock.calls[0][0].from).toBe('"Genie" <noreply@genietn.in>');
        expect(resendSend.mock.calls[0][0].attachments).toEqual([
          expect.objectContaining({
            filename: 'GENIE-INV-2026-1042.pdf',
            contentType: 'application/pdf',
          }),
        ]);
      } finally {
        process.env.NODE_ENV = env;
        jest.restoreAllMocks();
      }
    });
  });
});
