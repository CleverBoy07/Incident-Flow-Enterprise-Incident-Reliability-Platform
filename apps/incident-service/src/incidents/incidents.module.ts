import { Module } from '@nestjs/common';
import { PassportModule } from '@nestjs/passport';
import { IncidentsController } from './incidents.controller';
import { IncidentsService } from './incidents.service';
import { IncidentsGateway } from './incidents.gateway';
import { JwtStrategy } from '../auth/jwt.strategy';
import { RolesGuard } from '../common/guards/roles.guard';
import { WorkerInternalController } from './worker-internal.controller';
import { ServicesController } from './services.controller';

@Module({
  imports: [PassportModule.register({ defaultStrategy: 'jwt' })],
  controllers: [IncidentsController, WorkerInternalController, ServicesController],
  providers: [IncidentsService, IncidentsGateway, JwtStrategy, RolesGuard],
})
export class IncidentsModule {}
