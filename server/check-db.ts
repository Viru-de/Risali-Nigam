import 'dotenv/config';
import { db, initDatabase, testDatabaseConnection } from './db.ts';

async function main(): Promise<void> {
  await initDatabase();
  const check = await testDatabaseConnection();
  if (!check.ok) {
    console.error(`[db:check] FAILED (${check.dialect})`);
    process.exit(1);
  }

  const candidateCount = await db.queryOne<{ total: number }>(
    'SELECT COUNT(*) AS total FROM candidates'
  );
  const claimCount = await db.queryOne<{ total: number }>(
    'SELECT COUNT(*) AS total FROM coupon_claims'
  );

  console.log(
    `[db:check] OK — dialect=${check.dialect}, latency=${check.latencyMs}ms, candidates=${Number(
      candidateCount?.total || 0
    )}, coupon_claims=${Number(claimCount?.total || 0)}`
  );
  process.exit(0);
}

main().catch((err) => {
  console.error('[db:check] Error:', err instanceof Error ? err.message : err);
  process.exit(1);
});
