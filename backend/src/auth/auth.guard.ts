import {
  CanActivate, ExecutionContext, ForbiddenException, Injectable, SetMetadata, UnauthorizedException,
  createParamDecorator,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { DbService } from '../db/db.service';
import { PERMISSIONS, Permission } from './permissions';

export const IS_PUBLIC = 'isPublic';
export const PERM = 'perm';
/** Route needs no login. */
export const Public = () => SetMetadata(IS_PUBLIC, true);
/** Route needs this right on the property in the :pid path param. */
export const Perm = (p: Permission) => SetMetadata(PERM, p);

export interface AuthUser { id: number; email: string; name: string; is_admin: boolean }
export interface Access { propertyId: number; role: string; permissions: string[] }

export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthUser =>
  ctx.switchToHttp().getRequest().user);
export const CurrentAccess = createParamDecorator((_: unknown, ctx: ExecutionContext): Access =>
  ctx.switchToHttp().getRequest().access);

/**
 * Global guard: checks the JWT, then (for routes under /api/p/:pid/...) checks that
 * the user has access to that property and holds the right named by @Perm.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private reflector: Reflector, private jwt: JwtService, private db: DbService) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;
    const req = ctx.switchToHttp().getRequest();
    const h: string = req.headers.authorization || '';
    const token = h.startsWith('Bearer ') ? h.slice(7) : '';
    let sub: number;
    try { sub = (await this.jwt.verifyAsync(token)).sub; } catch { throw new UnauthorizedException('Please sign in'); }
    const user = await this.db.one<AuthUser>(
      'SELECT id, email, name, is_admin FROM users WHERE id = $1 AND active', [sub]);
    if (!user) throw new UnauthorizedException('User not active');
    req.user = user;

    const pid = req.params?.pid;
    if (pid !== undefined) {
      const propertyId = Number(pid);
      if (!Number.isInteger(propertyId)) throw new ForbiddenException('Bad property');
      let access: Access | undefined;
      if (user.is_admin) {
        const p = await this.db.one('SELECT id FROM properties WHERE id = $1', [propertyId]);
        if (p) access = { propertyId, role: 'admin', permissions: Object.keys(PERMISSIONS) };
      } else {
        const r = await this.db.one<{ role: string; permissions: string[] }>(
          'SELECT role, permissions FROM user_properties WHERE user_id = $1 AND property_id = $2', [user.id, propertyId]);
        if (r) access = { propertyId, ...r };
      }
      if (!access) throw new ForbiddenException('No access to this property');
      req.access = access;
      const need = this.reflector.getAllAndOverride<Permission>(PERM, targets);
      if (need && !access.permissions.includes(need)) throw new ForbiddenException(`No access: ${PERMISSIONS[need]}`);
    }
    return true;
  }
}
