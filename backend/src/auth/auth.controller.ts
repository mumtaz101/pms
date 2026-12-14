import { Body, Controller, Get, Post, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { DbService } from '../db/db.service';
import { AuthUser, CurrentUser, Public } from './auth.guard';
import { PERMISSIONS } from './permissions';

@Controller('api/auth')
export class AuthController {
  constructor(private db: DbService, private jwt: JwtService) {}

  @Public()
  @Post('login')
  async login(@Body() body: { email?: string; password?: string }) {
    const email = String(body?.email || '').trim().toLowerCase();
    const u = await this.db.one('SELECT * FROM users WHERE lower(email) = $1 AND active', [email]);
    if (!u || !(await bcrypt.compare(String(body?.password || ''), u.password_hash)))
      throw new UnauthorizedException('Wrong email or password');
    await this.db.q('INSERT INTO audit_log (user_id, entity, entity_id, action) VALUES ($1, $2, $1, $3)', [u.id, 'user', 'login']);
    return { token: await this.jwt.signAsync({ sub: u.id }), user: await this.profile(u) };
  }

  @Get('me')
  async me(@CurrentUser() user: AuthUser) {
    return this.profile(user);
  }

  /** User plus the properties they can open and their rights on each. */
  private async profile(u: AuthUser) {
    const properties = u.is_admin
      ? (await this.db.q('SELECT id, code, name, city, business_date FROM properties ORDER BY id'))
          .map((p) => ({ ...p, role: 'admin', permissions: Object.keys(PERMISSIONS) }))
      : await this.db.q(
          `SELECT p.id, p.code, p.name, p.city, p.business_date, up.role, up.permissions
             FROM user_properties up JOIN properties p ON p.id = up.property_id
            WHERE up.user_id = $1 ORDER BY p.id`, [u.id]);
    return { id: u.id, email: u.email, name: u.name, is_admin: u.is_admin, properties };
  }
}
