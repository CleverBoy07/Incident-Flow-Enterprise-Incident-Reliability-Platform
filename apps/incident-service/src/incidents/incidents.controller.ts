import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { IncidentsService } from './incidents.service';
import { CreateIncidentDto } from './dto/create-incident.dto';
import { UpdateIncidentStatusDto } from './dto/update-incident-status.dto';
import { AddCommentDto } from './dto/add-comment.dto';
import { ListIncidentsDto } from './dto/list-incidents.dto';
import { AssignRespondersDto } from './dto/assign-responders.dto';
import { AuthUser } from '../common/interfaces/auth-user.interface';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Role } from '../common/enums/role.enum';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';

@Controller('incidents')
@UseGuards(JwtAuthGuard, RolesGuard)
export class IncidentsController {
  constructor(private readonly incidentsService: IncidentsService) {}

  @Post()
  @Roles(Role.OWNER, Role.ADMIN, Role.RESPONDER)
  create(
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateIncidentDto,
    @Headers('x-idempotency-key') idempotencyKey?: string,
  ) {
    return this.incidentsService.createIncident(user, dto, idempotencyKey);
  }

  @Get()
  list(@CurrentUser() user: AuthUser, @Query() query: ListIncidentsDto) {
    return this.incidentsService.listIncidents(user, query);
  }

  @Get(':incidentId')
  getById(@CurrentUser() user: AuthUser, @Param('incidentId') incidentId: string) {
    return this.incidentsService.getIncidentById(user, incidentId);
  }

  @Patch(':incidentId/status')
  @Roles(Role.OWNER, Role.ADMIN, Role.RESPONDER)
  updateStatus(
    @CurrentUser() user: AuthUser,
    @Param('incidentId') incidentId: string,
    @Body() dto: UpdateIncidentStatusDto,
  ) {
    return this.incidentsService.updateIncidentStatus(user, incidentId, dto);
  }

  @Put(':incidentId/responders')
  @Roles(Role.OWNER, Role.ADMIN, Role.RESPONDER)
  assignResponders(
    @CurrentUser() user: AuthUser,
    @Param('incidentId') incidentId: string,
    @Body() dto: AssignRespondersDto,
  ) {
    return this.incidentsService.assignResponders(user, incidentId, dto);
  }

  @Post(':incidentId/comments')
  @Roles(Role.OWNER, Role.ADMIN, Role.RESPONDER, Role.VIEWER)
  addComment(
    @CurrentUser() user: AuthUser,
    @Param('incidentId') incidentId: string,
    @Body() dto: AddCommentDto,
  ) {
    return this.incidentsService.addComment(user, incidentId, dto);
  }

  @Get(':incidentId/activity')
  activity(@CurrentUser() user: AuthUser, @Param('incidentId') incidentId: string) {
    return this.incidentsService.activity(user, incidentId);
  }

  @Get(':incidentId/comments')
  @Roles(Role.OWNER, Role.ADMIN, Role.RESPONDER, Role.VIEWER)
  listComments(@CurrentUser() user: AuthUser, @Param('incidentId') incidentId: string) {
    return this.incidentsService.listComments(user, incidentId);
  }

}
