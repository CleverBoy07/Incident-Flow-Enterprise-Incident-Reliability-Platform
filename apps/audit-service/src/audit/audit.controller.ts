import { Controller, Get, Query } from '@nestjs/common';
import { AuditService } from './audit.service';
import { ListAuditDto } from './dto/list-audit.dto';

@Controller('audit')
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  @Get()
  list(@Query() query: ListAuditDto) {
    return this.audit.list(query);
  }
}