import {
  Injectable,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { UserRole } from '@prisma/client';

// @Roles на методі перекриває @Roles на контролері; якщо немає ніде — доступ для будь-якого
// залогіненого користувача. Раніше читався лише метод, і @Roles(ADMIN) на рівні класу ігнорувався.
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const roles = this.reflector.getAllAndOverride<UserRole[]>('roles', [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!roles) return true;

    const { user } = context.switchToHttp().getRequest();
    if (!user || !roles.includes(user.role)) throw new ForbiddenException('Недостатньо прав');

    return true;
  }
}
