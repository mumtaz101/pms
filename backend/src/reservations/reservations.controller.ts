import { Body, Controller, Get, Param, ParseIntPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { Access, AuthUser, CurrentAccess, CurrentUser, Perm } from '../auth/auth.guard';
import { DbService } from '../db/db.service';
import { ReservationsService } from './reservations.service';

@Controller('api/p/:pid/reservations')
export class ReservationsController {
  constructor(private svc: ReservationsService, private db: DbService) {}

  @Get()
  @Perm('reservations.view')
  list(@Param('pid', ParseIntPipe) pid: number, @Query() f: any) {
    return this.svc.list(pid, f);
  }

  @Get('sources')
  @Perm('reservations.view')
  sources() { return this.svc.sources(); }

  /** Price + check without saving. reservation_id = the booking being modified (it does not block itself). */
  @Post('quote')
  @Perm('reservations.view')
  async quote(@Param('pid', ParseIntPipe) pid: number, @Body() b: any) {
    let original: { arrival: string } | undefined;
    const rid = Number(b?.reservation_id) || 0;
    if (rid) original = await this.db.one('SELECT arrival FROM reservations WHERE id = $1 AND property_id = $2', [rid, pid]);
    return this.svc.quote(this.db.pool, pid, b?.lines, rid, original);
  }

  @Post()
  @Perm('reservations.create')
  create(@Param('pid', ParseIntPipe) pid: number, @CurrentUser() u: AuthUser, @CurrentAccess() a: Access, @Body() b: any) {
    return this.svc.create(pid, u, a, b);
  }

  @Get(':id')
  @Perm('reservations.view')
  get(@Param('pid', ParseIntPipe) pid: number, @Param('id', ParseIntPipe) id: number) {
    return this.svc.get(pid, id);
  }

  @Put(':id')
  @Perm('reservations.modify')
  modify(@Param('pid', ParseIntPipe) pid: number, @Param('id', ParseIntPipe) id: number, @CurrentUser() u: AuthUser,
    @CurrentAccess() a: Access, @Body() b: any) {
    return this.svc.modify(pid, id, u, a, b);
  }

  @Post(':id/cancel')
  @Perm('reservations.cancel')
  cancel(@Param('pid', ParseIntPipe) pid: number, @Param('id', ParseIntPipe) id: number, @CurrentUser() u: AuthUser, @Body() b: any) {
    return this.svc.cancel(pid, id, u, b);
  }

  @Patch(':id/rooms/:lineId')
  @Perm('reservations.modify')
  assign(@Param('pid', ParseIntPipe) pid: number, @Param('id', ParseIntPipe) id: number,
    @Param('lineId', ParseIntPipe) lineId: number, @CurrentUser() u: AuthUser, @Body() b: any) {
    return this.svc.assignRoom(pid, id, lineId, u, b?.room_id ? Number(b.room_id) : null);
  }
}
