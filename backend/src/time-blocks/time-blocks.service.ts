import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { TimeBlock } from '@prisma/client';
import { businessHours } from '../agenda/business-hours';
import { can, getMembership } from '../auth/membership';
import { PrismaService } from '../prisma/prisma.service';
import { CreateTimeBlockDto } from './dto/create-time-block.dto';
import { exceedsDays, isAllDay, resolveBlockRange } from './block-range';

const MAX_DAYS = 366;

@Injectable()
export class TimeBlocksService {
  constructor(private readonly prisma: PrismaService) {}

  private serialize(
    block: TimeBlock,
    timezone: string,
    names: Map<string, string>,
  ) {
    return {
      id: block.id,
      startsAt: block.startsAt,
      endsAt: block.endsAt,
      reason: block.reason,
      // Los de antes de guardar allDay se reconocen por ir de 00:00 a 00:00
      allDay: block.allDay || isAllDay(block, timezone),
      member: block.memberId
        ? {
            id: block.memberId,
            displayName: names.get(block.memberId) ?? 'Profesional',
          }
        : null,
    };
  }

  private async memberNames(businessId: string, ids: (string | null)[]) {
    const unique = [...new Set(ids.filter((x): x is string => !!x))];
    if (!unique.length) return new Map<string, string>();
    const members = await this.prisma.member.findMany({
      where: { id: { in: unique }, businessId },
      select: { id: true, displayName: true },
    });
    return new Map(members.map((m) => [m.id, m.displayName]));
  }

  // Bloqueos vigentes o futuros (los que ya terminaron no se muestran). El
  // dueño y recepción (allBlocks) ven todos. Un profesional ve los suyos y los
  // de todo el negocio, que también cierran su agenda; los de otros
  // profesionales (y su motivo) no
  async list(userId: string) {
    const m = await getMembership(this.prisma, userId);
    const { businessId, timezone } = m;
    const blocks = await this.prisma.timeBlock.findMany({
      where: {
        businessId,
        endsAt: { gt: new Date() },
        ...(!can(m, 'allBlocks') && {
          OR: [{ memberId: m.memberId }, { memberId: null }],
        }),
      },
      orderBy: { startsAt: 'asc' },
      take: 200,
    });
    const names = await this.memberNames(
      businessId,
      blocks.map((b) => b.memberId),
    );
    return {
      timezone,
      blocks: blocks.map((b) => this.serialize(b, timezone, names)),
    };
  }

  async create(userId: string, dto: CreateTimeBlockDto) {
    const m = await getMembership(this.prisma, userId);
    const { businessId, timezone } = m;

    // Un profesional (STAFF) solo bloquea su propio horario, nunca el de otro
    // ni el de todo el negocio (el dueño y recepción, sí)
    if (!can(m, 'allBlocks') && dto.memberId !== m.memberId) {
      throw new ForbiddenException('Solo puedes bloquear tu propio horario');
    }

    // El profesional debe ser de tu negocio (404 si no)
    const names = new Map<string, string>();
    if (dto.memberId) {
      const member = await this.prisma.member.findFirst({
        where: { id: dto.memberId, businessId },
        select: { id: true, displayName: true },
      });
      if (!member) throw new NotFoundException('Profesional no encontrado');
      names.set(member.id, member.displayName);
    }

    const input = {
      timezone,
      startDate: dto.startDate,
      endDate: dto.endDate,
      allDay: dto.allDay,
      startTime: dto.startTime,
      endTime: dto.endTime,
    };
    // Un día completo cubre la jornada, como el día de la Agenda: con los
    // horarios de todo el negocio, también si es de un profesional
    const range = resolveBlockRange({
      ...input,
      hours: dto.allDay ? await businessHours(this.prisma, businessId) : [],
    });
    if (!range) {
      throw new BadRequestException('El término debe ser posterior al inicio');
    }
    if (range.endsAt.getTime() <= Date.now()) {
      throw new BadRequestException('Ese período ya pasó');
    }
    // El año se cuenta en días de calendario, sin la madrugada de la jornada
    if (exceedsDays(resolveBlockRange(input)!, timezone, MAX_DAYS)) {
      throw new BadRequestException('Un bloqueo no puede durar más de un año');
    }

    // Crear y contar en una transacción: si el conteo falla, no queda un
    // bloqueo guardado del que el panel no se enteró
    const [block, conflicts] = await this.prisma.$transaction(async (tx) => {
      const created = await tx.timeBlock.create({
        data: {
          ...range,
          allDay: dto.allDay,
          reason: dto.reason?.trim() || null,
          businessId,
          memberId: dto.memberId ?? null,
        },
      });
      // Las reservas existentes no se cancelan solas: se avisa cuántas hay
      const count = await tx.booking.count({
        where: {
          businessId,
          ...(dto.memberId && { memberId: dto.memberId }),
          status: { in: ['PENDING', 'CONFIRMED'] },
          startsAt: { lt: range.endsAt },
          endsAt: { gt: range.startsAt },
        },
      });
      return [created, count] as const;
    });

    return {
      ...this.serialize(block, timezone, names),
      conflicts,
    };
  }

  async remove(userId: string, id: string) {
    const m = await getMembership(this.prisma, userId);
    // Un profesional solo borra sus propios bloqueos; los demás, 404 (el dueño
    // y recepción borran cualquiera)
    const block = await this.prisma.timeBlock.findFirst({
      where: {
        id,
        businessId: m.businessId,
        ...(!can(m, 'allBlocks') && { memberId: m.memberId }),
      },
      select: { id: true },
    });
    if (!block) throw new NotFoundException('Bloqueo no encontrado');
    await this.prisma.timeBlock.delete({ where: { id } });
    return { id };
  }
}
