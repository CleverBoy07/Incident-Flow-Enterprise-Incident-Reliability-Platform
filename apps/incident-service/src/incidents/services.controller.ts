import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import { AuthUser } from '../common/interfaces/auth-user.interface';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Role } from '../common/enums/role.enum';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { CreateServiceDto } from './dto/create-service.dto';
import { IncidentsService } from './incidents.service';

@Controller('services')
@UseGuards(JwtAuthGuard, RolesGuard)
export class ServicesController {
  constructor(private readonly incidentsService: IncidentsService) {}

  @Get()
  list(@CurrentUser() user: AuthUser) {
    return this.incidentsService.listServices(user);
  }

  @Post()
  @Roles(Role.OWNER, Role.ADMIN)
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateServiceDto) {
    return this.incidentsService.createService(user, dto);
  }
}
