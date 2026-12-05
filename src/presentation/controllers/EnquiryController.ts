import { Request, Response, NextFunction } from 'express';
import { CustomerEnquiryModel } from '../../infrastructure/database/models/CustomerEnquiry.js';
import { createWithUniqueSequence } from '../../infrastructure/database/sequence.js';
import { AppError, EnquiryStatus } from '../../shared/types.js';
import { AuthenticatedAdminRequest } from '../middlewares/auth.middleware.js';
import { NotificationService } from '../../infrastructure/notifications/NotificationService.js';
import { customerEnquiryConfirmationEmail, newEnquiryAlert } from '../../infrastructure/notifications/adminAlerts.js';

export class EnquiryController {
  public static async submitEnquiry(req: Request, res: Response, next: NextFunction) {
    try {
      const { name, email, phone, subject, message } = req.body || {};
      if (
        typeof name !== 'string' || !name.trim() ||
        typeof email !== 'string' || !email.trim() ||
        typeof phone !== 'string' || !phone.trim() ||
        typeof subject !== 'string' || !subject.trim() ||
        typeof message !== 'string' || !message.trim()
      ) {
        return next(new AppError('Name, email, phone, subject, and message are required.', 400));
      }
      const cleanEmail = email.toLowerCase().trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)) {
        return next(new AppError('Please enter a valid email address.', 400));
      }

      const year = new Date().getFullYear();
      const { doc: enquiry, sequenceNumber: ticketNumber } = await createWithUniqueSequence<any>({
        model: CustomerEnquiryModel,
        field: 'ticketNumber',
        counterKey: `enquiry-ticket-${year}`,
        formatNumber: (seq) => `TKT-${year}-${seq}`,
        extractPattern: new RegExp(`^TKT-${year}-(\\d+)$`, 'i'),
        defaultFloor: 100,
        buildDoc: (generatedNumber) => ({
          ticketNumber: generatedNumber,
          name: name.trim(),
          email: cleanEmail,
          phone: phone.trim(),
          subject: subject.trim(),
          message: message.trim(),
          status: EnquiryStatus.OPEN,
        }),
      });

      // Notify admin team by email/in-app alert
      await NotificationService.notify({
        recipientType: 'ADMIN',
        destination: 'admin@revoo.com',
        channel: 'IN_APP',
        title: `Support Ticket: ${ticketNumber}`,
        body: `New enquiry from ${name}: "${subject}"`,
        metadata: { ticketNumber, enquiryId: enquiry._id },
      });
      void NotificationService.emailAdmins(newEnquiryAlert(enquiry.toObject()));
      void NotificationService.emailCustomer(cleanEmail, customerEnquiryConfirmationEmail(enquiry.toObject()));

      res.status(201).json({
        success: true,
        message: 'Your enquiry has been received. Our team will contact you shortly.',
        data: { ticketNumber, id: enquiry._id },
      });
    } catch (err) {
      next(err);
    }
  }

  public static async adminListEnquiries(req: AuthenticatedAdminRequest, res: Response, next: NextFunction) {
    try {
      const { status } = req.query;
      const filter: any = {};
      if (status) filter.status = status;

      const enquiries = await CustomerEnquiryModel.find(filter)
        .populate('respondedByAdminId', 'fullName email')
        .sort({ createdAt: -1 });

      res.status(200).json({ success: true, data: enquiries });
    } catch (err) {
      next(err);
    }
  }

  public static async adminRespondEnquiry(req: AuthenticatedAdminRequest, res: Response, next: NextFunction) {
    try {
      const { id } = req.params;
      const { adminResponse, status = EnquiryStatus.RESOLVED } = req.body;

      const enquiry = await CustomerEnquiryModel.findByIdAndUpdate(
        id,
        {
          adminResponse,
          status,
          respondedByAdminId: req.admin?.id,
          respondedAt: new Date(),
        },
        { new: true }
      );

      if (!enquiry) return next(new AppError('Enquiry not found', 404));

      res.status(200).json({ success: true, message: 'Response recorded.', data: enquiry });
    } catch (err) {
      next(err);
    }
  }
}

