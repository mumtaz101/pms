import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { DbService } from './db/db.service';
import { AuthGuard } from './auth/auth.guard';
import { AuthController } from './auth/auth.controller';
import { SetupController } from './setup/setup.controller';
import { AvailabilityController } from './availability/availability.controller';
import { ReservationsController } from './reservations/reservations.controller';
import { ReservationsService } from './reservations/reservations.service';
import { HealthController } from './health.controller';

const secret = process.env.JWT_SECRET || 'dev-only-change-me';
if (secret === 'dev-only-change-me' && process.env.NODE_ENV === 'production')
  console.warn('WARNING: set JWT_SECRET in production');

@Module({
  imports: [JwtModule.register({ secret, signOptions: { expiresIn: '12h' } })],
  controllers: [HealthController, AuthController, SetupController, AvailabilityController, ReservationsController],
  providers: [DbService, ReservationsService, { provide: APP_GUARD, useClass: AuthGuard }],
})
export class AppModule {}
