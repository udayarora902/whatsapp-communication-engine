import { execFileSync } from 'node:child_process';

// Read only snapshot of what the day left behind, printed after the summary table. It runs in a
// read only transaction through psql and is informational: it never decides PASS or FAIL.
const QUERY = `
SELECT 'contacts' AS what, count(*)::text AS n FROM contacts WHERE "organizationId" = $ORG
UNION ALL SELECT 'conversations', count(*)::text FROM conversations WHERE "organizationId" = $ORG
UNION ALL SELECT 'messages ' || lower(direction::text), count(*)::text FROM messages WHERE "organizationId" = $ORG GROUP BY direction
UNION ALL SELECT 'campaigns ' || lower(status::text), count(*)::text FROM campaigns WHERE "organizationId" = $ORG GROUP BY status
UNION ALL SELECT 'workflow executions ' || lower(status::text), count(*)::text FROM workflow_executions WHERE "organizationId" = $ORG GROUP BY status
UNION ALL SELECT 'ai runs ' || lower(status::text), count(*)::text FROM ai_runs WHERE "organizationId" = $ORG GROUP BY status
UNION ALL SELECT 'tracked link clicks', count(*)::text FROM link_clicks WHERE "organizationId" = $ORG
UNION ALL SELECT 'audit log entries', count(*)::text FROM audit_logs WHERE "organizationId" = $ORG
UNION ALL SELECT 'organizations in database', count(*)::text FROM organizations`;

export async function databaseSummary(state) {
  const url = process.env.REHEARSAL_DATABASE_URL;
  if (!url || !state.orgId || !/^[0-9a-f-]{36}$/.test(state.orgId)) {
    return;
  }
  const sql = QUERY.replaceAll('$ORG', `'${state.orgId}'::uuid`);
  try {
    const out = execFileSync('psql', [url.replace(/\?schema=public$/, ''), '-X', '-q', '-A', '-F', '\t', '-t', '-c', sql], {
      env: { ...process.env, PGOPTIONS: '-c default_transaction_read_only=on' },
      encoding: 'utf8',
      timeout: 15_000,
    });
    console.log('\nDatabase snapshot for the rehearsal organization (read only)');
    for (const line of out.trim().split('\n')) {
      const [what, n] = line.split('\t');
      console.log(`  ${what.padEnd(34)} ${n}`);
    }
  } catch (error) {
    console.log(`\nDatabase snapshot skipped: ${error.message.split('\n')[0]}`);
  }
}
