import { createHash, randomBytes } from 'node:crypto';
import { and, desc, eq, gt, inArray, isNull, or } from 'drizzle-orm';
import { z } from 'zod';
import { db, feedEvents, golfers, rosterRequests as requests } from '@/lib/db';
import { formatHandicapIndex, parseHandicapIndex } from '@/lib/utils/format';
import { createValidationError } from '@/lib/utils/error';
import { isGhinNotFoundError, normalizeGhinNumber, searchGolferByGhin } from '@/lib/api/ghin';
import { canEmailLinks, siteOrigin } from './session';
import { isEmailConfigured, sendEmail } from './mailer';
import { syncGolfer } from './syncEngine';

const email = z.string().trim().toLowerCase().max(254).email();
const name = z.string().trim().min(1, 'Enter both names.').max(64);
const handicap = z.string().trim().max(6).refine(v =>
  !v || (/^\+?\d{1,2}(\.\d)?$/.test(v) && Math.abs(parseHandicapIndex(v)) <= 54),
  'Use an index up to 54.0, such as 14.2 or +1.0, or leave it blank.');
const profile = z.object({
  firstName: name, lastName: name, club: z.string().trim().max(100).default(''),
  handicapIndex: handicap.default(''),
});
const id = z.string().min(1).max(100);
export const adminAction = z.discriminatedUnion('action', [
  profile.extend({ action: z.literal('create'), email: email.or(z.literal('')).default('') }),
  profile.extend({ action: z.literal('edit'), id }),
  z.object({ action: z.literal('remove'), id }),
  z.object({ action: z.enum(['deactivate', 'activate']), id }),
  z.object({ action: z.literal('invite'), email }),
  z.object({ action: z.enum(['resend','cancel','approve','decline']), id }),
]);
export const submission = profile.extend({
  token: z.string().regex(/^[\w-]{43}$/, 'Open the original invitation link.'),
  ghinNumber: z.string().trim().max(64).refine(v =>
    !v || /^\d{3,20}$/.test(normalizeGhinNumber(v)), 'Enter a valid GHIN number or leave it blank.'),
});
const digest = (token: string) => createHash('sha256').update(token).digest('hex');
const conflict = () => createValidationError('That email or GHIN is already in use. Check the roster and open requests.');
const stale = () => createValidationError('This request has already changed. Refresh the list.');
const mailReady = () => canEmailLinks() && isEmailConfigured();

function manualFields(input: z.infer<typeof profile>) {
  const value = parseHandicapIndex(input.handicapIndex);
  return {
    firstName: input.firstName, lastName: input.lastName,
    fullName: input.firstName + ' ' + input.lastName, club: input.club || null,
    handicapIndex: Number.isFinite(value) ? formatHandicapIndex(value) : 'NH',
    handicapIndexValue: Number.isFinite(value) ? value : 54,
  };
}

export async function listRequests() {
  const open = await db.select({
    id: requests.id, email: requests.email, state: requests.state, firstName: requests.firstName,
    lastName: requests.lastName, club: requests.club, handicapIndex: requests.handicapIndex,
    ghinNumber: requests.ghinNumber, expiresAt: requests.expiresAt, submittedAt: requests.submittedAt,
  }).from(requests).where(inArray(requests.state, ['invited','pending'])).orderBy(desc(requests.createdAt));
  const now = Date.now();
  return {
    requests: open.map(row => ({ ...row, expired: row.expiresAt.getTime() <= now })),
    mailReady: mailReady(),
  };
}

export async function submitRequest(input: z.infer<typeof submission>) {
  const [row] = await db.update(requests).set({
    firstName: input.firstName, lastName: input.lastName, club: input.club || null,
    handicapIndex: input.handicapIndex || null,
    ghinNumber: normalizeGhinNumber(input.ghinNumber) || null,
    submittedAt: new Date(), state: 'pending', tokenHash: null,
  }).where(and(eq(requests.tokenHash, digest(input.token)), eq(requests.state, 'invited'),
    gt(requests.expiresAt, new Date()))).returning({ id: requests.id });
  if (!row) throw createValidationError('This invitation expired or was already used. Ask the organizer for a new one.');
}

async function invite(req: Request, target: { email: string } | { id: string }) {
  if (!mailReady()) throw createValidationError('Configure the email service and site URL before inviting golfers.');
  const token = randomBytes(32).toString('base64url');
  const link = siteOrigin(req) + '/join#' + token;
  const values = { tokenHash: digest(token), expiresAt: new Date(Date.now() + 7 * 86400000) };
  // Keep the previous link usable if the mail provider rejects a resend.
  await db.transaction(async tx => {
    const [row] = 'email' in target
      ? await tx.insert(requests).values({ ...values, email: target.email }).onConflictDoNothing().returning()
      : await tx.update(requests).set(values).where(and(eq(requests.id, target.id),
          eq(requests.state, 'invited'))).returning();
    if (!row) throw conflict();
    const existing = await tx.select({ id: golfers.id }).from(golfers)
      .where(or(eq(golfers.email, row.email), eq(golfers.pendingEmail, row.email))).limit(1);
    if (existing.length) throw conflict();
    const sent = await sendEmail({
      to: row.email, subject: 'Join the BDT Golf Network roster',
      text: ['You’ve been invited to the BDT Golf Network.', '',
        'Complete your player profile using this private link. A GHIN number is optional.',
        link, '', 'The link works once and expires in seven days. An admin will review your request before your profile goes public.',
        'If you weren’t expecting this invitation, you can ignore it.'].join('\n'),
    }).catch(() => false);
    if (!sent) throw createValidationError('The mail service did not accept this invitation. Try again.');
  });
  return 'Invitation sent. The link expires in seven days.';
}

export async function manageRoster(req: Request, input: z.infer<typeof adminAction>) {
  if (input.action === 'invite' || input.action === 'resend') return invite(req, input);
  if (input.action === 'deactivate' || input.action === 'activate') {
    const active = input.action === 'activate';
    const [changed] = await db
      .update(golfers)
      .set({ active })
      .where(eq(golfers.id, input.id))
      .returning({ fullName: golfers.fullName });
    if (!changed) throw stale();
    return active
      ? changed.fullName + ' reactivated on the roster.'
      : changed.fullName + ' deactivated and excluded from the draft.';
  }
  if (input.action === 'edit' || input.action === 'remove') {
    const where = and(eq(golfers.id, input.id), isNull(golfers.ghinNumber));
    const [changed] = input.action === 'edit'
      ? await db.update(golfers).set(manualFields(input)).where(where).returning()
      : await db.delete(golfers).where(where).returning();
    if (!changed) throw stale();
    return input.action === 'edit' ? 'Manual profile updated.' : 'Manual golfer removed.';
  }
  if (input.action === 'cancel' || input.action === 'decline') {
    const cancel = input.action === 'cancel';
    const [changed] = await db.update(requests).set({
      state: cancel ? 'cancelled' : 'declined', reviewedAt: new Date(), tokenHash: null,
    }).where(and(eq(requests.id, input.id), eq(requests.state, cancel ? 'invited' : 'pending'))).returning();
    if (!changed) throw stale();
    return cancel ? 'Invitation cancelled.' : 'Request declined.';
  }

  const [pending] = input.action === 'approve'
    ? await db.select().from(requests).where(and(eq(requests.id, input.id), eq(requests.state, 'pending')))
    : [];
  if (input.action !== 'create' && !pending) throw stale();
  const address = input.action === 'create' ? input.email || null : pending.email;
  let details = null;
  let ignoredGhin: string | null = null;
  if (pending?.ghinNumber) {
    try {
      details = await searchGolferByGhin(pending.ghinNumber);
    } catch (err) {
      if (!isGhinNotFoundError(err)) throw err;
      ignoredGhin = pending.ghinNumber;
    }
  }
  const fields = details ? {
    firstName: details.firstName, lastName: details.lastName, fullName: details.fullName,
    ghinNumber: details.ghinNumber, club: details.club ?? null, handicapIndex: details.handicapIndex,
    handicapIndexValue: details.handicapIndexValue,
  } : manualFields(input.action === 'create' ? input : profile.parse({
    firstName: pending.firstName, lastName: pending.lastName,
    club: pending.club ?? '', handicapIndex: pending.handicapIndex ?? '',
  }));
  await db.transaction(async tx => {
    if (pending) {
      const [claimed] = await tx.update(requests).set({ state: 'approved', reviewedAt: new Date() })
        .where(and(eq(requests.id, pending.id), eq(requests.state, 'pending'))).returning();
      if (!claimed) throw stale();
    }
    if (address) {
      const existing = await tx.select({ id: golfers.id }).from(golfers)
        .where(eq(golfers.pendingEmail, address)).limit(1);
      const open = await tx.select({ id: requests.id }).from(requests)
        .where(and(eq(requests.email, address), inArray(requests.state, ['invited','pending']))).limit(1);
      if (existing.length || open.length) throw conflict();
    }
    const [golfer] = await tx.insert(golfers).values({
      ...fields, email: address, emailApproved: Boolean(address),
    }).onConflictDoNothing().returning();
    if (!golfer) throw conflict();
    await tx.insert(feedEvents).values({
      type: 'MILESTONE', golferId: golfer.id, importance: 'HIGH',
      headline: golfer.fullName + ' joins the BDT Golf Network roster',
    });
  });
  if (details) {
    try { await syncGolfer(details.ghinNumber); }
    catch { return 'Approved. The initial GHIN sync needs a retry from the roster.'; }
  }
  if (ignoredGhin) {
    return fields.fullName + ' joined the roster as a manual golfer (GHIN ' + ignoredGhin + ' was not found and was ignored).';
  }
  return fields.fullName + ' joined the roster.';
}
