import { Controller, Get, HttpCode, Param, Req } from "@nestjs/common";
import { timingSafeEqual } from "node:crypto";
import type { Request } from "express";
import { DatabaseService } from "../database/database.service.js";
import { ApiError } from "../http.js";

@Controller("api/v1/internal/doctors")
export class InternalDoctorsController {
  constructor(private readonly db: DatabaseService) {}

  @Get(":doctorId/account")
  @HttpCode(200)
  async doctorAccount(
    @Param("doctorId") doctorId: string,
    @Req() request: Request,
  ) {
    const expected = process.env.PROVIDER_INTERNAL_API_TOKEN ?? "";
    const presented = (request.header("authorization") ?? "").replace(
      /^Bearer\s+/i,
      "",
    );
    const presentedBytes = Buffer.from(presented);
    const expectedBytes = Buffer.from(expected);
    if (
      !expected ||
      presentedBytes.length !== expectedBytes.length ||
      !timingSafeEqual(presentedBytes, expectedBytes)
    ) {
      throw new ApiError(
        401,
        "UNAUTHENTICATED",
        "Internal service token required",
      );
    }
    const result = await this.db.query<{
      doctor_id: string;
      user_id: string | null;
    }>("SELECT doctor_id, user_id FROM doctors WHERE doctor_id = $1", [
      doctorId,
    ]);
    if (!result.rowCount) {
      throw new ApiError(404, "RESOURCE_NOT_FOUND", "Doctor not found");
    }
    return {
      data: {
        doctorId: result.rows[0].doctor_id,
        userId: result.rows[0].user_id,
      },
    };
  }
}
