import { PrismaClient } from '@prisma/client';
import { PLAN_CATALOG, planUpsertData } from '../src/modules/billing/plans.catalog';

// Seeds the plan catalog. Safe to run repeatedly: every plan is upserted by key.
async function main(): Promise<void> {
  const prisma = new PrismaClient();
  try {
    for (const plan of PLAN_CATALOG) {
      const data = planUpsertData(plan);
      await prisma.plan.upsert({
        where: { key: plan.key },
        create: { key: plan.key, ...data },
        update: data,
      });
      process.stdout.write(`Seeded plan ${plan.key}\n`);
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`Seed failed: ${(error as Error).message}\n`);
  process.exit(1);
});
