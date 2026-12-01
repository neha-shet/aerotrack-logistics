import { closeDbPool } from './pool.ts';
import { AuditService } from '../services/audit.service.ts';

const retentionDays = Number(process.env.AUDIT_RETENTION_DAYS || '90');

AuditService.pruneOlderThan(retentionDays)
  .then((deleted) => {
    console.log(JSON.stringify({ retentionDays, deletedRows: deleted }));
  })
  .catch((err) => {
    console.error('Audit log prune failed:', err);
    process.exitCode = 1;
  })
  .finally(() => closeDbPool());
