import {
  Controller,
  Get,
  Post,
  Patch,
  Put,
  Delete,
  HttpCode,
  Req,
  Res,
} from "@nestjs/common";
import type { Request, Response } from "express";
import { ProviderService } from "../provider.service.js";

@Controller("api/v1/provider")
export class SchedulesController {
  constructor(private readonly provider: ProviderService) {}

  @Get("doctor-leaves")
  @HttpCode(200)
  listDoctorLeaves(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.provider.execute(
      "listDoctorLeaves",
      request,
      String(response.getHeader("X-Correlation-Id")),
    );
  }

  @Post("doctor-leaves")
  @HttpCode(201)
  createDoctorLeave(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.provider.execute(
      "createDoctorLeave",
      request,
      String(response.getHeader("X-Correlation-Id")),
    );
  }

  @Get("doctor-schedules")
  @HttpCode(200)
  listDoctorSchedules(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.provider.execute(
      "listDoctorSchedules",
      request,
      String(response.getHeader("X-Correlation-Id")),
    );
  }

  @Post("doctor-schedules")
  @HttpCode(201)
  createDoctorSchedule(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.provider.execute(
      "createDoctorSchedule",
      request,
      String(response.getHeader("X-Correlation-Id")),
    );
  }

  @Get("resources/availability")
  @HttpCode(200)
  getProviderAvailability(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.provider.execute(
      "getProviderAvailability",
      request,
      String(response.getHeader("X-Correlation-Id")),
    );
  }

  @Get("work-shifts")
  @HttpCode(200)
  listWorkShifts(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.provider.execute(
      "listWorkShifts",
      request,
      String(response.getHeader("X-Correlation-Id")),
    );
  }

  @Post("work-shifts")
  @HttpCode(201)
  createWorkShift(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.provider.execute(
      "createWorkShift",
      request,
      String(response.getHeader("X-Correlation-Id")),
    );
  }

  @Get("doctor-leaves/:doctorLeaveId")
  @HttpCode(200)
  getDoctorLeave(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.provider.execute(
      "getDoctorLeave",
      request,
      String(response.getHeader("X-Correlation-Id")),
    );
  }

  @Patch("doctor-leaves/:doctorLeaveId")
  @HttpCode(200)
  updateDoctorLeave(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.provider.execute(
      "updateDoctorLeave",
      request,
      String(response.getHeader("X-Correlation-Id")),
    );
  }

  @Post("doctor-leaves/:leaveId/decision")
  @HttpCode(200)
  decideDoctorLeave(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.provider.execute(
      "decideDoctorLeave",
      request,
      String(response.getHeader("X-Correlation-Id")),
    );
  }

  @Get("doctor-schedules/:doctorScheduleId")
  @HttpCode(200)
  getDoctorSchedule(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.provider.execute(
      "getDoctorSchedule",
      request,
      String(response.getHeader("X-Correlation-Id")),
    );
  }

  @Patch("doctor-schedules/:doctorScheduleId")
  @HttpCode(200)
  updateDoctorSchedule(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.provider.execute(
      "updateDoctorSchedule",
      request,
      String(response.getHeader("X-Correlation-Id")),
    );
  }

  @Post("doctor-schedules/:scheduleId/cancel")
  @HttpCode(200)
  cancelDoctorSchedule(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.provider.execute(
      "cancelDoctorSchedule",
      request,
      String(response.getHeader("X-Correlation-Id")),
    );
  }

  @Post("doctor-schedules/:scheduleId/publish")
  @HttpCode(200)
  publishDoctorSchedule(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.provider.execute(
      "publishDoctorSchedule",
      request,
      String(response.getHeader("X-Correlation-Id")),
    );
  }

  @Get("work-shifts/:workShiftId")
  @HttpCode(200)
  getWorkShift(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.provider.execute(
      "getWorkShift",
      request,
      String(response.getHeader("X-Correlation-Id")),
    );
  }

  @Patch("work-shifts/:workShiftId")
  @HttpCode(200)
  updateWorkShift(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.provider.execute(
      "updateWorkShift",
      request,
      String(response.getHeader("X-Correlation-Id")),
    );
  }

  @Patch("work-shifts/:workShiftId/status")
  @HttpCode(200)
  changeWorkShiftStatus(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.provider.execute(
      "changeWorkShiftStatus",
      request,
      String(response.getHeader("X-Correlation-Id")),
    );
  }
}
