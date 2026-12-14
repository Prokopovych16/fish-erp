import { SetMetadata } from '@nestjs/common';
import { UserRole } from '@prisma/client';

export const Roles = (...roles: UserRole[]) => SetMetadata('roles', roles);

// Усі ролі, крім робітника (бухгалтерія, склади, довідники, звіти)
export const OFFICE_ROLES: UserRole[] = [UserRole.ADMIN, UserRole.ACCOUNTANT, UserRole.INSPECTOR];
// Усі ролі (явно — щоб перекрити обмеження на рівні контролера)
export const ALL_ROLES: UserRole[] = [UserRole.ADMIN, UserRole.ACCOUNTANT, UserRole.INSPECTOR, UserRole.WORKER];
// Ролі, яким доступна виключно Форма 1 (інспектор і бухгалтер) — примусово на сервері
export const FORM1_ONLY_ROLES: UserRole[] = [UserRole.INSPECTOR, UserRole.ACCOUNTANT];
export const isForm1OnlyRole = (role?: string | null) => FORM1_ONLY_ROLES.includes(role as UserRole);
// Офісні ролі без бухгалтера: бухгалтеру доступні лише сторінки «Дашборд» і «Бухгалтерія»
export const NO_ACCOUNTANT_ROLES: UserRole[] = [UserRole.ADMIN, UserRole.INSPECTOR];
