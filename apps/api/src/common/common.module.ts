import { Global, Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { loadEnv } from '../config/env';
import { AuditService } from './audit.service';
import { CryptoService } from './crypto.service';
import { JwtAuthGuard, PermissionsGuard, PrincipalService } from './guards';
import { PrismaService } from './prisma.service';
import { RedisService } from './redis.service';
import { ScopeService } from './scope.service';

@Global()
@Module({
  imports: [
    JwtModule.registerAsync({
      useFactory: () => {
        const env = loadEnv();
        return { secret: env.JWT_ACCESS_SECRET, signOptions: { algorithm: 'HS256', issuer: 'ist-creative-hub' }, verifyOptions: { algorithms: ['HS256'], issuer: 'ist-creative-hub' } };
      },
    }),
  ],
  providers: [PrismaService, CryptoService, AuditService, ScopeService, RedisService, PrincipalService, JwtAuthGuard, PermissionsGuard],
  exports: [PrismaService, CryptoService, AuditService, ScopeService, RedisService, PrincipalService, JwtAuthGuard, PermissionsGuard, JwtModule],
})
export class CommonModule {}
