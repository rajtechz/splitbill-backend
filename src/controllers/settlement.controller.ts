import { Response } from 'express';
import { AuthenticatedRequest, Settlement } from '../types/index.js';
import { store } from '../data/store.js';
import { sendSuccess, sendError } from '../utils/response.js';
import { recalculateBalances } from '../services/balance.service.js';
import { notificationProvider, storageProvider } from '../services/providers/index.js';

const resolveRegisteredUserId = (rawId: string, fallbackName?: string): string => {
  if (!rawId) return rawId;
  if (store.findUserById(rawId)) return rawId;

  const friend = store.getFriends().find(f => f.id === rawId || f.userId === rawId);
  if (friend) {
    const matched =
      (friend.email ? store.findUserByEmail(friend.email) : undefined) ||
      (friend.phoneNumber ? store.findUserByPhone(friend.phoneNumber) : undefined);
    if (matched) return matched.id;
  }

  if (fallbackName) {
    const cleanName = fallbackName.trim().toLowerCase();
    const byName = store.getUsers().find(u => u.name.trim().toLowerCase() === cleanName);
    if (byName) return byName.id;
  }

  return rawId;
};

export const getSettlements = async (req: AuthenticatedRequest, res: Response) => {
  const currentUserId = req.user?.id || 'usr_me';
  const currentUser = store.findUserById(currentUserId);
  const { groupId } = req.query;
  const allSettlements = store.getSettlements(groupId as string | undefined);

  const userSettlements = allSettlements.filter(s => {
    if (s.payerId === currentUserId || s.receiverId === currentUserId) return true;
    const resolvedPayer = resolveRegisteredUserId(s.payerId, s.payerName);
    const resolvedReceiver = resolveRegisteredUserId(s.receiverId, s.receiverName);
    if (resolvedPayer === currentUserId || resolvedReceiver === currentUserId) return true;
    if (currentUser?.name) {
      const myName = currentUser.name.trim().toLowerCase();
      if (
        s.payerName?.trim().toLowerCase() === myName ||
        s.receiverName?.trim().toLowerCase() === myName
      ) {
        return true;
      }
    }
    return false;
  });

  return sendSuccess(res, userSettlements);
};

export const recordSettlement = async (req: AuthenticatedRequest, res: Response) => {
  const currentUserId = req.user?.id || 'usr_me';
  const data = req.body;

  if (!data.payerId || !data.receiverId || !data.amount) {
    return sendError(res, 'Payer, receiver, and amount are required', 400, 'VALIDATION_ERROR');
  }

  const hasProof =
    (typeof data.receiptBase64 === 'string' && data.receiptBase64.trim().length > 0) ||
    (typeof data.receiptUri === 'string' && data.receiptUri.trim().length > 0);

  if (!hasProof) {
    return sendError(
      res,
      'Payment proof (screenshot, photo, PDF, or document) is mandatory to clear any debt',
      400,
      'PAYMENT_PROOF_REQUIRED'
    );
  }

  let storedReceiptUri: string | undefined = data.receiptUri;
  if (typeof data.receiptBase64 === 'string' && data.receiptBase64.trim().length > 0) {
    storedReceiptUri = await storageProvider.uploadBase64(
      data.receiptBase64,
      `settlement_proof_${currentUserId}`,
      {
        mimeType: data.receiptMimeType,
        fileName: data.receiptFileName,
      }
    );
  }

  const group = data.groupId ? store.findGroupById(data.groupId) : undefined;
  const resolvedPayerId = resolveRegisteredUserId(data.payerId, data.payerName);
  const resolvedReceiverId = resolveRegisteredUserId(data.receiverId, data.receiverName);

  const newSettlement: Settlement = {
    id: `set_${Date.now()}`,
    groupId: data.groupId || null,
    groupName: data.groupName || group?.name,
    payerId: resolvedPayerId,
    payerName: data.payerName,
    receiverId: resolvedReceiverId,
    receiverName: data.receiverName,
    amount: Number(data.amount),
    currency: data.currency || group?.currency || req.user?.defaultCurrency || 'INR',
    date: data.date || new Date().toISOString(),
    paymentMethod: data.paymentMethod || 'UPI',
    status: data.status || 'CONFIRMED',
    referenceNumber: data.referenceNumber,
    notes: data.notes,
    receiptUri: storedReceiptUri,
    receiptFileName: data.receiptFileName,
    receiptMimeType: data.receiptMimeType,
    createdAt: new Date().toISOString(),
  };

  store.createSettlement(newSettlement);
  recalculateBalances(currentUserId);

  // Send push notification ONLY to payment receiver (never to the payer themselves)
  const isPayerTheReceiver =
    newSettlement.receiverId === currentUserId ||
    (req.user?.name && newSettlement.receiverName.toLowerCase().trim() === req.user.name.toLowerCase().trim());

  if (!isPayerTheReceiver) {
    notificationProvider.sendPush({
      userId: newSettlement.receiverId,
      type: 'payment_received',
      title: 'Payment Received!',
      body: `${newSettlement.payerName} paid you ${newSettlement.currency} ${newSettlement.amount.toLocaleString()} via ${newSettlement.paymentMethod}`,
      actionData: { settlementId: newSettlement.id, groupId: newSettlement.groupId || '' },
    });
  }

  // Log activity
  store.createActivity({
    id: `act_${Date.now()}`,
    type: 'settlement_recorded',
    actorId: currentUserId,
    actorName: req.user?.name || 'Alex Johnson',
    title: 'Payment recorded',
    description: `${newSettlement.payerName} paid ${newSettlement.receiverName} ${newSettlement.currency} ${newSettlement.amount}`,
    timestamp: new Date().toISOString(),
    amount: newSettlement.amount,
    currency: newSettlement.currency,
    groupId: newSettlement.groupId || undefined,
  });

  return sendSuccess(res, newSettlement, 'Settlement recorded successfully', 201);
};

export const confirmSettlement = async (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  const updated = store.updateSettlementStatus(id, 'CONFIRMED');

  if (!updated) {
    return sendError(res, `Settlement ${id} not found`, 404, 'SETTLEMENT_NOT_FOUND');
  }

  recalculateBalances(req.user?.id || 'usr_me');

  // Log activity
  store.createActivity({
    id: `act_${Date.now()}`,
    type: 'settlement_confirmed',
    actorId: req.user?.id || 'usr_me',
    actorName: req.user?.name || 'Alex Johnson',
    title: 'Payment confirmed',
    description: `${updated.payerName} paid ${updated.receiverName} ${updated.currency} ${updated.amount}`,
    timestamp: new Date().toISOString(),
    amount: updated.amount,
    currency: updated.currency,
    groupId: updated.groupId || undefined,
  });

  return sendSuccess(res, updated, 'Settlement confirmed successfully');
};

export const rejectSettlement = async (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  const updated = store.updateSettlementStatus(id, 'REJECTED');

  if (!updated) {
    return sendError(res, `Settlement ${id} not found`, 404, 'SETTLEMENT_NOT_FOUND');
  }

  recalculateBalances(req.user?.id || 'usr_me');

  return sendSuccess(res, updated, 'Settlement rejected');
};

