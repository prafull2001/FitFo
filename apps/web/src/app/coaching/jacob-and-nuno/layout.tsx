import { Archivo, Archivo_Black, Instrument_Serif, Inter } from "next/font/google";
import type { ReactNode } from "react";

const archivo = Archivo({
  subsets: ["latin"],
  weight: ["500", "600"],
  variable: "--font-jn-archivo",
  display: "swap",
});

const archivoBlack = Archivo_Black({
  subsets: ["latin"],
  weight: "400",
  variable: "--font-jn-black",
  display: "swap",
});

const instrumentSerif = Instrument_Serif({
  subsets: ["latin"],
  weight: "400",
  style: ["normal", "italic"],
  variable: "--font-jn-serif",
  display: "swap",
});

const inter = Inter({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-jn-inter",
  display: "swap",
});

export default function JacobAndNunoLayout({ children }: { children: ReactNode }) {
  return (
    <div
      className={`${archivo.variable} ${archivoBlack.variable} ${instrumentSerif.variable} ${inter.variable}`}
    >
      {children}
    </div>
  );
}
