/**
 * Initial administrator setup.
 *   ADMIN_EMAIL=… ADMIN_NAME="…" ADMIN_PASSWORD='…' node dist/cli/create-admin.js
 * Creates the organization, the provider catalogue and the first administrator. Safe to re-run: existing rows are kept. The password is read from the environment and never logged.
 */
import { PrismaClient } from '@prisma/client';
import * as argon2 from 'argon2';
import { PASSWORD_MESSAGE, PASSWORD_RULE } from '../auth/auth.dto';
import { bootstrapOrganization } from './bootstrap-data';

const STARTING_CREDITS = 1000;

async function main() {
  const email = process.env.ADMIN_EMAIL?.toLowerCase().trim();
  const password = process.env.ADMIN_PASSWORD;
  const fullName = process.env.ADMIN_NAME ?? 'System Administrator';
  if (!email || !password) throw new Error('ADMIN_EMAIL and ADMIN_PASSWORD are required');
  if (!PASSWORD_RULE.test(password)) throw new Error(PASSWORD_MESSAGE);
  const prisma = new PrismaClient();
  try {
    const { organization, company } = await bootstrapOrganization(prisma, { name: process.env.ORG_NAME ?? 'IST Group' });
    const existing = await prisma.user.findUnique({ where: { email } });
    if (existing) {
      console.info(`User ${email} already exists — nothing changed.`);
      return;
    }
    const user = await prisma.user.create({
      data: {
        organizationId: organization.id, companyId: company.id, employeeId: process.env.ADMIN_EMPLOYEE_ID ?? 'ADMIN-001', fullName, email, jobTitle: 'Administrator', isAdmin: true,
        passwordHash: await argon2.hash(password, { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 }), mustChangePassword: false,
      },
    });
    // Something to start with, so the first download works right after setup. Change it on the user account.
    const account = await prisma.creditAccount.create({ data: { organizationId: organization.id, ownerType: 'USER', ownerId: user.id, balance: STARTING_CREDITS, lowBalanceThreshold: STARTING_CREDITS / 10 } });
    await prisma.creditTransaction.create({ data: { accountId: account.id, type: 'ALLOCATION', amount: STARTING_CREDITS, balanceAfter: STARTING_CREDITS, reservedAfter: 0, description: 'Starting credits' } });
    await prisma.auditLog.create({ data: { organizationId: organization.id, companyId: null, actorEmail: 'cli', action: 'bootstrap.admin_created', targetType: 'User', targetId: user.id } });
    console.info(`Administrator ${email} created. Sign in and enable two-factor authentication.`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(`create-admin failed: ${err.message}`);
  process.exit(1);
});
