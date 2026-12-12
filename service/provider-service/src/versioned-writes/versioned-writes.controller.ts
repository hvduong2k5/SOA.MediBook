import {Controller, Patch, Post, HttpCode, Req, Res} from '@nestjs/common';
import type {Request,Response} from 'express';
import {ProviderService} from '../provider.service.js';

@Controller('api/v2/provider')
export class VersionedWritesController {
  constructor(private readonly provider:ProviderService) {}

  @Patch("hospitals/:hospitalId")
  @HttpCode(200)
  updateHospitalV2(@Req() request:Request,@Res({passthrough:true}) response:Response) {
    return this.provider.execute("updateHospitalV2",request,String(response.getHeader('X-Correlation-Id')));
  }

  @Patch("hospitals/:hospitalId/status")
  @HttpCode(200)
  changeHospitalStatusV2(@Req() request:Request,@Res({passthrough:true}) response:Response) {
    return this.provider.execute("changeHospitalStatusV2",request,String(response.getHeader('X-Correlation-Id')));
  }

  @Patch("branches/:branchId")
  @HttpCode(200)
  updateBranchV2(@Req() request:Request,@Res({passthrough:true}) response:Response) {
    return this.provider.execute("updateBranchV2",request,String(response.getHeader('X-Correlation-Id')));
  }

  @Patch("branches/:branchId/status")
  @HttpCode(200)
  changeBranchStatusV2(@Req() request:Request,@Res({passthrough:true}) response:Response) {
    return this.provider.execute("changeBranchStatusV2",request,String(response.getHeader('X-Correlation-Id')));
  }

  @Patch("specialties/:specialtyId")
  @HttpCode(200)
  updateSpecialtyV2(@Req() request:Request,@Res({passthrough:true}) response:Response) {
    return this.provider.execute("updateSpecialtyV2",request,String(response.getHeader('X-Correlation-Id')));
  }

  @Patch("specialties/:specialtyId/status")
  @HttpCode(200)
  changeSpecialtyStatusV2(@Req() request:Request,@Res({passthrough:true}) response:Response) {
    return this.provider.execute("changeSpecialtyStatusV2",request,String(response.getHeader('X-Correlation-Id')));
  }

  @Patch("rooms/:roomId")
  @HttpCode(200)
  updateRoomV2(@Req() request:Request,@Res({passthrough:true}) response:Response) {
    return this.provider.execute("updateRoomV2",request,String(response.getHeader('X-Correlation-Id')));
  }

  @Patch("rooms/:roomId/status")
  @HttpCode(200)
  changeRoomStatusV2(@Req() request:Request,@Res({passthrough:true}) response:Response) {
    return this.provider.execute("changeRoomStatusV2",request,String(response.getHeader('X-Correlation-Id')));
  }

  @Patch("doctor-schedules/:doctorScheduleId")
  @HttpCode(200)
  updateDoctorScheduleV2(@Req() request:Request,@Res({passthrough:true}) response:Response) {
    return this.provider.execute("updateDoctorScheduleV2",request,String(response.getHeader('X-Correlation-Id')));
  }

  @Post("doctor-schedules/:scheduleId/publish")
  @HttpCode(200)
  publishDoctorScheduleV2(@Req() request:Request,@Res({passthrough:true}) response:Response) {
    return this.provider.execute("publishDoctorScheduleV2",request,String(response.getHeader('X-Correlation-Id')));
  }

  @Post("doctor-schedules/:scheduleId/cancel")
  @HttpCode(200)
  cancelDoctorScheduleV2(@Req() request:Request,@Res({passthrough:true}) response:Response) {
    return this.provider.execute("cancelDoctorScheduleV2",request,String(response.getHeader('X-Correlation-Id')));
  }
}
