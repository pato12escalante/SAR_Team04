import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

export const metadata = {
  title: "AGV SAR · Consola",
  description: "Consola de control del AGV Mecanum con brazo de 4 GDL: simulación 3D, cinemática, trayectorias, cámara y banco de motores.",
};

export const viewport = { themeColor: "#141518", width: "device-width", initialScale: 1 };

export default function RootLayout({ children }) {
  return (
    <html lang="es" translate="no" className={`notranslate ${geistSans.variable} ${geistMono.variable} h-full`}>
      <head><meta name="google" content="notranslate" /></head>
      <body className="h-full">{children}</body>
    </html>
  );
}
