import type { Metadata } from "next";

// La página es de cliente (lee la reserva guardada en el navegador): el título
// va aquí. Sin indexar: depende de lo que haya en cada navegador
export const metadata: Metadata = {
  title: "Tu pago",
  robots: { index: false },
};

export default function PaymentReturnLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
