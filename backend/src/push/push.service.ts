import {
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as Sentry from '@sentry/nestjs';
import * as webpush from 'web-push';
import { getMembership } from '../auth/membership';
import { PrismaService } from '../prisma/prisma.service';
import type { PushSubscriptionDto } from './dto/push-subscription.dto';
import type { PushMessage } from './push-message';

// Lo que dura la sesión del panel: una suscripción que el panel no renovó en
// ese tiempo es de un equipo donde ya no hay sesión, y deja de recibir avisos
export const PUSH_SUBSCRIPTION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
// Si el teléfono está apagado, el servicio de push guarda el aviso un día
const PUSH_TTL_SECONDS = 24 * 60 * 60;

type Transport = typeof webpush.sendNotification;

// Avisos push del panel (reservas nuevas). Necesita VAPID_PUBLIC_KEY y
// VAPID_PRIVATE_KEY (se generan una vez con `npx web-push generate-vapid-keys`);
// sin ellas no se activan ni se envían, como el correo sin RESEND_API_KEY. Como
// los correos, enviar nunca lanza: un aviso que falla no rompe la reserva
@Injectable()
export class PushService {
  private readonly logger = new Logger(PushService.name);
  private readonly vapid: (webpush.VapidKeys & { subject: string }) | null;
  // Reemplazable en las pruebas, que no llaman a un servicio de push real
  transport: Transport = webpush.sendNotification;

  constructor(
    private readonly prisma: PrismaService,
    config: ConfigService,
  ) {
    const publicKey = config.get<string>('VAPID_PUBLIC_KEY');
    const privateKey = config.get<string>('VAPID_PRIVATE_KEY');
    this.vapid =
      publicKey && privateKey
        ? {
            publicKey,
            privateKey,
            subject:
              config.get<string>('VAPID_SUBJECT') ??
              'mailto:contacto@reservahoy.cl',
          }
        : null;
  }

  // La clave pública con la que el navegador se suscribe (no es secreta)
  publicKey(): { publicKey: string | null } {
    return { publicKey: this.vapid?.publicKey ?? null };
  }

  // Activa los avisos en un equipo (al tocar "Activar" en Ajustes). El
  // endpoint identifica al equipo: si otra cuenta los había activado ahí, pasa
  // a esta
  async subscribe(userId: string, dto: PushSubscriptionDto) {
    if (!this.vapid) {
      throw new ServiceUnavailableException(
        'Los avisos en el teléfono no están disponibles por ahora',
      );
    }
    const { memberId } = await getMembership(this.prisma, userId);
    const data = {
      p256dh: dto.p256dh,
      auth: dto.auth,
      browser: dto.browser ?? null,
      lastSeenAt: new Date(),
      memberId,
    };
    await this.prisma.pushSubscription.upsert({
      where: { endpoint: dto.endpoint },
      create: { endpoint: dto.endpoint, ...data },
      update: data,
    });
    return { ok: true };
  }

  // El panel, al abrirse en un equipo con los avisos activos, renueva su
  // suscripción para que no venza. Solo si es de este miembro: si el backend
  // ya la borró (le quitaron el acceso, restableció la contraseña, venció) o
  // la activó otra cuenta en ese equipo, responde active: false y el panel la
  // quita del navegador, en vez de mostrar activos unos avisos que no llegan
  async renew(userId: string, endpoint: string) {
    const { memberId } = await getMembership(this.prisma, userId);
    const { count } = await this.prisma.pushSubscription.updateMany({
      where: {
        endpoint,
        memberId,
        lastSeenAt: { gte: new Date(Date.now() - PUSH_SUBSCRIPTION_TTL_MS) },
      },
      data: { lastSeenAt: new Date() },
    });
    return { active: count > 0 };
  }

  // Solo la del propio miembro: el endpoint de otro no se puede borrar
  async unsubscribe(userId: string, endpoint: string) {
    const { memberId } = await getMembership(this.prisma, userId);
    await this.prisma.pushSubscription.deleteMany({
      where: { endpoint, memberId },
    });
    return { ok: true };
  }

  // Envía el mismo aviso a todos los equipos de esos miembros
  async notify(memberIds: string[], message: PushMessage): Promise<void> {
    if (!this.vapid || memberIds.length === 0) return;
    try {
      await this.prisma.pushSubscription.deleteMany({
        where: {
          memberId: { in: memberIds },
          lastSeenAt: { lt: new Date(Date.now() - PUSH_SUBSCRIPTION_TTL_MS) },
        },
      });
      const subscriptions = await this.prisma.pushSubscription.findMany({
        where: { memberId: { in: memberIds } },
        select: { id: true, endpoint: true, p256dh: true, auth: true },
      });
      const payload = JSON.stringify(message);
      await Promise.all(subscriptions.map((s) => this.deliver(s, payload)));
    } catch (e) {
      Sentry.captureException(e);
      this.logger.error('Error enviando avisos push', e as Error);
    }
  }

  private async deliver(
    s: { id: string; endpoint: string; p256dh: string; auth: string },
    payload: string,
  ) {
    try {
      await this.transport(
        { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        payload,
        {
          vapidDetails: this.vapid!,
          TTL: PUSH_TTL_SECONDS,
          urgency: 'high',
          timeout: 10_000,
        },
      );
    } catch (e) {
      const status = (e as { statusCode?: number }).statusCode;
      // El equipo desactivó los avisos o desinstaló la app: ya no existe
      if (status === 404 || status === 410) {
        await this.prisma.pushSubscription.deleteMany({ where: { id: s.id } });
        return;
      }
      // El error de web-push trae el endpoint (identifica al equipo): a Sentry
      // va solo el código y el servicio
      const host = new URL(s.endpoint).hostname;
      Sentry.captureException(
        new Error(
          `Aviso push no enviado (${status ?? 'sin respuesta'}, ${host})`,
        ),
      );
      this.logger.warn(
        `Aviso push no enviado (${status ?? 'sin respuesta'}, ${host})`,
      );
    }
  }
}
