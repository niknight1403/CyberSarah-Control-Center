/**
 * Sprint 34 — Backup-DR Router (admin-only). report: DR-Status ehrlich
 * (ready:false/not_implemented solange kein Server-Backup-Summary existiert).
 * backups: Liste der backup_*-Jobs. KEIN Restore.
 */
import { z } from "zod";
import { adminProcedure, router } from "./_core/trpc";
import { getDrReport, listBackups } from "./backup-dr-service";
export const backupDrRouter = router({
  report: adminProcedure.query(() => getDrReport()),
  backups: adminProcedure.input(z.object({ limit: z.number().int().min(1).max(200).default(50) }).optional()).query(({ input }) => listBackups(input?.limit ?? 50)),
});
