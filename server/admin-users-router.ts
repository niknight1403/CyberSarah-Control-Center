/**
 * Block 2 (Multi-Tenancy) — Rollenverwaltung im Dashboard.
 *
 * Alle Prozeduren laufen ueber adminProcedure: nur ein Konto mit
 * role === "admin" kommt hier durch (serverseitig geprueft, nicht im Client).
 * Die Regeln selbst (letzter Admin, Selbst-Degradierung, unveraenderte Rolle)
 * liegen in lib/role-management-logic.ts und werden hier nur durchgereicht.
 */

import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { adminProcedure, router } from "./_core/trpc";
import {
  RoleManagementError,
  changeUserRole,
  getRoleSummary,
  listRecentRoleChanges,
  listUsers,
} from "./role-management-service";

function alsTrpcError(error: unknown): never {
  if (error instanceof RoleManagementError) {
    const code =
      error.httpStatus === 404
        ? "NOT_FOUND"
        : error.httpStatus === 503
          ? "SERVICE_UNAVAILABLE"
          : error.httpStatus === 409
            ? "CONFLICT"
            : "BAD_REQUEST";
    throw new TRPCError({ code, message: error.message });
  }
  throw error;
}

export const adminUsersRouter = router({
  list: adminProcedure
    .input(
      z
        .object({
          search: z.string().max(120).optional(),
          page: z.number().int().min(1).max(10_000).optional(),
          pageSize: z.number().int().min(1).max(100).optional(),
        })
        .optional(),
    )
    .query(async ({ input }) => {
      try {
        return await listUsers(input ?? {});
      } catch (error) {
        return alsTrpcError(error);
      }
    }),

  summary: adminProcedure.query(async () => {
    try {
      return await getRoleSummary();
    } catch (error) {
      return alsTrpcError(error);
    }
  }),

  recentChanges: adminProcedure
    .input(z.object({ limit: z.number().int().min(1).max(100).optional() }).optional())
    .query(async ({ input }) => {
      try {
        return { items: await listRecentRoleChanges(input?.limit ?? 20) };
      } catch (error) {
        return alsTrpcError(error);
      }
    }),

  setRole: adminProcedure
    .input(
      z.object({
        userId: z.number().int().min(1),
        role: z.enum(["user", "admin"]),
        reason: z.string().max(500).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await changeUserRole({
          actorOpenId: ctx.user.openId,
          targetUserId: input.userId,
          nextRole: input.role,
          reason: input.reason,
        });
      } catch (error) {
        return alsTrpcError(error);
      }
    }),
});
