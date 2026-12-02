import {
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Validate,
} from 'class-validator';
import type { ValidatorConstraintInterface } from 'class-validator';
import { ValidatorConstraint } from 'class-validator';
import { isPushEndpoint } from '../push-endpoint';

@ValidatorConstraint({ name: 'pushEndpoint' })
class PushEndpointRule implements ValidatorConstraintInterface {
  validate(value: unknown) {
    return typeof value === 'string' && isPushEndpoint(value);
  }
  defaultMessage() {
    return 'Este navegador entregó una dirección de avisos que no reconocemos';
  }
}

// Claves en base64url, como las entrega PushSubscription.toJSON()
const BASE64URL = /^[A-Za-z0-9_-]+={0,2}$/;

// Para quitar o renovar un equipo: basta su endpoint
export class PushEndpointDto {
  @IsString()
  @MaxLength(1000)
  endpoint: string;
}

export class PushSubscriptionDto {
  @IsString()
  @MaxLength(1000)
  @Validate(PushEndpointRule)
  endpoint: string;

  @IsString()
  @MaxLength(200)
  @Matches(BASE64URL)
  p256dh: string;

  @IsString()
  @MaxLength(100)
  @Matches(BASE64URL)
  auth: string;

  // browserLabel del panel: solo nombre y versión ("iOS 18", "Chrome 141")
  @IsOptional()
  @IsString()
  @MaxLength(40)
  browser?: string;
}
