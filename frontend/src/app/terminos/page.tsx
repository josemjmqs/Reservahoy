import Link from 'next/link';
import { LegalPage } from '@/components/LegalPage';
import { CONTACT_EMAIL, OPERATOR_NAME } from '@/lib/contact';
import { formatPrice } from '@/lib/payments';
import {
  EXTRA_AGENDA_PRICE,
  FUTURE_MONTHLY_PRICE,
  INCLUDED_AGENDAS,
  TRIAL_WEEKS,
} from '@/lib/pricing';

export const metadata = { title: 'Términos de uso' };

export default function TermsPage() {
  return (
    <LegalPage title="Términos de uso" updated="20 de diciembre de 2026">
      <p>
        Reservahoy es operado por {OPERATOR_NAME}, persona natural (en estos
        términos, &quot;Reservahoy&quot;). Al usar Reservahoy aceptas estos
        términos. Si no estás de acuerdo, no uses el servicio.
      </p>

      <h2>El servicio</h2>
      <p>
        Reservahoy ofrece herramientas para que negocios publiquen su
        disponibilidad y reciban reservas online. El servicio se entrega
        &quot;tal cual&quot;, sin garantía de disponibilidad continua.
      </p>

      <h2 id="precio">Precio</h2>
      <p>
        El precio de Reservahoy es de{' '}
        {formatPrice(FUTURE_MONTHLY_PRICE)} al mes por negocio, con IVA
        incluido, con hasta {INCLUDED_AGENDAS} agendas, y{' '}
        {formatPrice(EXTRA_AGENDA_PRICE)} al mes más, con IVA incluido, por cada
        agenda adicional. Una agenda es cada profesional, cancha u otro recurso
        activo que recibe reservas en tu página; las personas que solo
        administran el negocio o atienden la recepción no cuentan. Al crear un
        negocio tienes {TRIAL_WEEKS} semanas de prueba sin cobro; después se
        cobra el precio mensual. A los negocios creados hasta el 15 de diciembre
        de 2026 no se les cobrará nada hasta que se lo anunciemos por correo con
        al menos 30 días de anticipación.
      </p>

      <h2>Cuentas de negocio</h2>
      <ul>
        <li>Debes entregar información verdadera y mantener segura tu contraseña.</li>
        <li>Eres responsable de la actividad de tu cuenta y de tu equipo.</li>
        <li>
          Si subes la foto de un profesional, debes contar con su permiso: se
          muestra en tu página pública. Puedes quitarla cuando quieras desde
          Equipo.
        </li>
        <li>
          Eres responsable del trato de los datos de tus clientes y de informarles
          cómo los usas.
        </li>
      </ul>

      <h2>Datos de tus clientes: Reservahoy como encargado</h2>
      <p>
        Al crear una cuenta de negocio, encargas a Reservahoy el tratamiento de
        los datos personales de tus clientes y de tu equipo para prestarte el
        servicio. Respecto de esos datos, tu negocio es el responsable y
        Reservahoy, el encargado. Este encargo se rige por lo siguiente:
      </p>
      <ul>
        <li>
          <strong>Objeto y finalidad:</strong> recibir, guardar y mostrar
          reservas, enviar los correos del servicio (confirmaciones, avisos,
          cancelaciones, &quot;servicio listo&quot;) y los avisos en el
          teléfono que activen tú o tu equipo, cobrar las reservas en tu
          cuenta de Mercado Pago si la conectas, y mantener la plataforma
          segura. Reservahoy trata los datos solo para eso y según tus
          instrucciones, que son las que das al usar el panel. No los usa para
          fines propios, no los vende ni los comparte con terceros fuera de lo
          que se indica aquí.
        </li>
        <li>
          <strong>Datos y personas:</strong> nombre, correo, teléfono, notas y
          reservas de tus clientes (con los productos que suman a ellas, su
          cantidad y su precio), sus pedidos de productos, las fotos que adjuntes al avisar que un
          servicio está listo, el pago de cada reserva si cobras al reservar
          (monto, estado, devoluciones y la política de devolución que aceptó
          el cliente), y los datos de los miembros de tu equipo (con su foto,
          si la subes).
        </li>
        <li>
          <strong>Duración:</strong> mientras tu cuenta esté activa. Al cerrarla,
          Reservahoy borra esos datos dentro de 30 días, y desaparecen de los
          respaldos cifrados en 30 días más. Antes de cerrarla puedes
          descargar una copia de tus clientes y reservas desde tu panel
          (Ajustes, &quot;Descargar mis datos&quot;), en planillas que se abren
          con Excel o Google Sheets; si nos la pides, te la entregamos en un
          formato de uso común.
        </li>
        <li>
          <strong>Confidencialidad y seguridad:</strong> solo acceden a los datos
          quienes lo necesitan para operar el servicio, con deber de reserva.
          Se aplican medidas como conexiones cifradas, contraseñas guardadas con
          cifrado irreversible, respaldos cifrados y separación entre negocios.
        </li>
        <li>
          <strong>Proveedores (subencargados):</strong> autorizas a Reservahoy
          a usar los proveedores listados en la{' '}
          <Link href="/privacidad">política de privacidad</Link>, que pueden
          operar fuera de Chile. Si se suma un proveedor que reciba datos de tus
          clientes, te avisaremos por correo antes, y podrás cerrar tu cuenta si
          no estás de acuerdo.
        </li>
        <li>
          <strong>Derechos de tus clientes:</strong> si un cliente te pide
          suprimir sus datos, puedes borrarlos desde tu panel (Ajustes,
          &quot;Datos de un cliente&quot;): su nombre, correo y teléfono y las
          notas de sus reservas; las reservas y los pagos se conservan sin esos
          datos. Si un cliente nos pide a nosotros acceder, rectificar o
          suprimir sus datos, te lo haremos llegar y te ayudaremos a responder.
        </li>
        <li>
          <strong>Incidentes:</strong> si ocurre un incidente de seguridad que
          afecte datos de tus clientes, te avisaremos sin demora indebida con la
          información que tengamos, para que puedas cumplir tus obligaciones.
        </li>
        <li>
          <strong>Tus obligaciones:</strong> informar a tus clientes cómo usas
          sus datos (la página de reservas enlaza a la política de privacidad),
          usarlos solo para fines legítimos y no pedir ni anotar datos
          sensibles, como datos de salud, salvo que sean necesarios para la
          atención.
        </li>
      </ul>

      <h2>Reservas y pedidos</h2>
      <p>
        Las reservas y los pedidos son un acuerdo entre el cliente y el
        negocio. Reservahoy no garantiza que el servicio se preste. Cada negocio define sus propias
        políticas de atención y cancelación. El cliente puede cancelar su
        reserva con su enlace hasta el plazo que fija el negocio (si no fija
        otro, hasta 2 horas antes de la hora); después, para cancelarla habla
        con el negocio. Los productos que un cliente suma
        a su reserva o pide para retirar los entrega el negocio, que responde
        por ellos y por su precio. Un pedido se paga en el local al retirarlo,
        salvo que el negocio cobre al pedir (ver{" "}
        <a href="#pagos">Pagos al reservar y al pedir</a>);
        el cliente puede cancelarlo con su enlace mientras el negocio no lo
        tenga listo.
      </p>

      <h2 id="pagos">Pagos al reservar y al pedir</h2>
      <p>
        Un negocio puede conectar su propia cuenta de Mercado Pago para que sus
        clientes paguen un abono o el total al reservar, calculado sobre los
        servicios y los productos de la reserva. Ese negocio cobra el mismo
        porcentaje al pedir productos para retirar, calculado sobre el pedido. En
        ese caso:
      </p>
      <ul>
        <li>
          El negocio es el vendedor. El cliente paga en la página de Mercado
          Pago y el dinero llega directo a la cuenta del negocio. Reservahoy no
          recibe, retiene ni transfiere ese dinero, no es parte de la
          compraventa y no cobra comisión por los pagos.
        </li>
        <li>
          El negocio define su política de devolución, que el cliente ve antes
          de pagar, y se encarga desde su cuenta de Mercado Pago de las
          devoluciones, los contracargos y las boletas o facturas. Cancelar una
          reserva o un pedido pagados no devuelve el pago: si corresponde, lo
          devuelve el negocio.
        </li>
        <li>
          El pago se rige además por los términos que el negocio y el cliente
          aceptan con Mercado Pago. Sus comisiones las paga el negocio.
        </li>
        <li>
          Para cobrar, Reservahoy guarda cifrado el acceso que Mercado Pago
          entrega al conectar la cuenta y lo usa solo para crear el cobro de
          cada reserva o pedido, revisar si se pagó o se devolvió y cancelar los que no
          se pagaron. El negocio puede desconectar su cuenta cuando quiera,
          desde Ajustes o desde Mercado Pago.
        </li>
        <li>
          Si Mercado Pago no responde al reservar o al pedir, la reserva o el
          pedido no se crean. Si un pago llega cuando la hora ya no está
          disponible, avisamos al cliente y al negocio, y el negocio le devuelve
          el pago o le da otra hora. Si el cliente cancela un pedido
          antes de pagarlo y el pago llega igual, avisamos al cliente y al
          negocio, y el negocio le devuelve el pago.
        </li>
      </ul>

      <h2>Uso aceptable</h2>
      <p>
        No está permitido usar el servicio para enviar correo no solicitado,
        suplantar a otras personas, intentar vulnerar la plataforma o afectar su
        funcionamiento.
      </p>

      <h2>Limitación de responsabilidad</h2>
      <p>
        En la medida permitida por la ley, Reservahoy no responde por pérdidas
        derivadas de interrupciones del servicio, reservas no atendidas o errores
        de terceros.
      </p>

      <h2>Terminación</h2>
      <p>
        Puedes dejar de usar el servicio cuando quieras y pedir que se cierre tu
        cuenta escribiendo a{' '}
        <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>; los datos se
        borran en los plazos indicados arriba. Podemos suspender cuentas que
        incumplan estos términos.
      </p>

      <h2>Ley aplicable</h2>
      <p>Estos términos se rigen por las leyes de la República de Chile.</p>

      <h2>Contacto</h2>
      <p>
        Para consultas: <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>.
      </p>
    </LegalPage>
  );
}
